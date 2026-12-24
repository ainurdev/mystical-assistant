"""Taking the secrets out of a shell command before a model reads it (bridge/cmdexplain.py).

Why not the regexes alone (team.redact, and the rules in cmdexplain): they end a value at the
first space, so `APP_PASSWORD="first second"` kept `second"`. A shell value ends where the
shell says it does, so this reads the text the way a shell does: quotes, escapes, `$(…)`,
backticks, here-documents, and scripts inside `bash -c '…'` or `ssh host '…'`. Each word is
kept as the characters the program would get, with where each came from in the text, so a
secret is found in what the program gets and taken out of what is sent.

Two ways out, never a third: the whole value goes, or Withheld is raised and the caller
sends nothing. Withheld is for a command that puts a secret where no name points at it (piped
into `docker login --password-stdin`, `sudo -S`, `chpasswd`, an SQL statement, `expect`) and
for one this can't read with confidence (an open quote, an array, something nested too deep)
that also mentions anything secret-like.

It takes out too much rather than too little: a value whose end is in doubt goes to the end
of its word or line. shortcut: it still goes by names and known tools. A secret given to an
unknown tool as a bare word (`deploy hunter2`) is not recognised, and nothing here says otherwise.

Stdlib only. Nothing here runs, expands or writes anything.
"""

import os
import re

HIDDEN = "[redacted]"
_DEEP = 5

_NAME = (r"[\w.-]*(?:pass(?:word|wd|phrase|code)?|_pwd|token|secret|api[_-]?key|access[_-]?key|private[_-]?key|"
         r"signing[_-]?key|encryption[_-]?key|account[_-]?key|credential|bearer|auth(?!or(?!i[sz])))[\w.-]{0,200}")
NAME = _NAME
# A name that says where the secret is, not what: `--password-file x`, `TOKEN_PATH=x`, `--cookie-jar x`.
WHERE = re.compile(r"(?i)(?:file|path|stdin|[_-]fd|dir|jar)[\"']?$")
_FLAG = re.compile(rf"(?i)--?{_NAME}")
_SET = re.compile(rf"(?i)-{{0,2}}(?://[\w./-]*:)?{_NAME}(?:\[[^\]]*\])?\+?=")
_BARE = re.compile(rf"(?i)(?://[\w./-]*:)?{_NAME}")
_SINK = re.compile(rf"(?i)(?<![\w.-])((?:{_NAME}|[\w.-]*cookie[\w.-]*|x-[\w-]*key)(?:\\?[\"'])?)(\s*(?::=|=>|[=:])[^\S\n]*)")
_DEFAULT = re.compile(rf"(?i)\$\{{{_NAME}:?[-+?]")
_REF = re.compile(r"(?i)(?:(?:bearer|basic|token) +)?(\$)(?:\w+|\{\w+\})")
_LOGIN = re.compile(r"://(?=[^/@\s:]*:(?!\d{1,5}(?:[/?#\s]|$)))")
_ENDS = re.compile(r"\s|[,}\]);&|]|\\n|$")

_SHELLS = {"sh", "bash", "zsh", "dash", "ksh", "ash", "fish", "su", "runuser", "flock", "script", "watch"}
_REMOTE = {"ssh", "eval", "mosh"}
# The tools whose short option is a password: name -> (its letters, only when attached, a word that must be there)
_SHORT = {**dict.fromkeys(("mysql", "mariadb", "mysqldump", "mysqladmin", "mysqlimport", "mysqlsh", "mariadb-dump", "7z", "7za", "7zz", "rar", "unrar"),
                          ("p", True, "")),
          **dict.fromkeys(("docker", "podman", "nerdctl", "buildah", "skopeo", "helm", "az", "oc", "crane", "oras"), ("p", False, "login")),
          **dict.fromkeys(("sshpass", "mongo", "mongosh", "mongodump", "mongorestore", "mongoexport", "mongoimport", "cqlsh"), ("p", False, "")),
          **dict.fromkeys(("zip", "unzip", "sqlcmd", "bcp", "ipmitool", "mosquitto_pub", "mosquitto_sub"), ("P", False, "")),
          **dict.fromkeys(("ldapsearch", "ldapadd", "ldapmodify", "ldapdelete", "ldappasswd", "ldapwhoami"), ("w", False, "")),
          **dict.fromkeys(("snmpget", "snmpwalk", "snmpset", "snmpbulkwalk"), ("AX", False, "")),
          **dict.fromkeys(("http", "https", "xh", "xhs", "redis-cli", "valkey-cli"), ("a", False, ""))}
_PERCENT = {"smbclient", "rpcclient", "net", "smbmap"}         # -U user%password
_CURL_ARG = set("AbcCdDeEFHhKmoPQrtTuUwxXyYz")                # curl's short options that take a value

# A secret with no name beside it.
_BLIND = re.compile(
    r"(?i)\b(?:ch|ht|smb|vnc|ldap)passwd\b|\bpasswd\s+--stdin\b|\bopenssl\s+passwd\b|\bcreate\s+secret\b"
    r"|\bsecrets?\s+(?:set|put|add|create|versions\s+add)\b|\bput-(?:secret-value|parameter)\b|\bsecretsmanager\b"
    r"|\bvault\s+(?:kv\s+(?:put|patch)|write|login)\b|\bexpect\b|\bspawn\b|\bsqlplus\b"
    r"|\bidentified\s+(?:by|with)\b|\b(?:with|encrypted|set)\s+password\b|(?<![-\w.])password\s+[\"'\\]"
    r"|\bmysqladmin\b[\s\S]*?\spassword\b|\b(?:add_user|change_password)\b|\bnet\s+user\b")
# A secret read from what is piped in, and something in the text that could be saying it.
_PIPED = re.compile(
    r"--password-stdin\b|--with-token\b|--(?:pass(?:word|phrase|code)?|key)-fd\b|--stdin\b|-pass(?:in|out)?\s+(?:stdin|fd:)"
    r"|\bsudo\b[^\n;|&]*?\s-[A-Za-z]*S\b|\bcryptsetup\b|\bssh-add\s+-(?=\s|$)|\bkinit\b|--key-file[= ]-(?=\s|$)")
_SAYS = re.compile(r"\b(?:echo|printf|print|yes|perl|python[\d.]*|ruby|node|php|awk|sed|tr|rev)\b|<<")
# Enough to not send a command that can't be read.
_HINT = re.compile(rf"(?i){_NAME}|cookie|passw|\bcred|login|://[^/\s]*[:@]|\b(?:curl|wget|{'|'.join(map(re.escape, _SHORT))})\b")


class Withheld(Exception):
    """This command mustn't be sent. The words are for the card; they never quote it."""


class _Unsure(Exception):
    """The text can't be read the way a shell would."""


class _Word:
    """One word as the program gets it (`v`), where each character is in the text (`at`), and
    which ones a shell takes as they are (`lit`)."""
    __slots__ = ("v", "at", "lit", "seg", "doc")

    def __init__(self, seg, doc=False):
        self.v, self.at, self.lit, self.seg, self.doc = "", [], set(), seg, doc


class _Lex:
    """Words of a shell text. `at` is where each of its characters is in the command."""

    def __init__(self, s, at, deep=0):
        if deep > _DEEP:
            raise _Unsure
        self.s, self.at, self.deep = s, at, deep
        self.words, self.segs = [], 0
        self.run(0, "")

    def seg(self):
        self.segs += 1
        return self.segs

    def run(self, i, close) -> int:
        """Commands from i to `close` (or the end): where they end."""
        s, n, seg, depth, docs = self.s, len(self.s), self.seg(), 0, []
        self.deep += 1
        if self.deep > _DEEP + 3:
            raise _Unsure
        while i < n:
            c = s[i]
            if c == close and not depth:
                if docs:
                    raise _Unsure
                self.deep -= 1
                return i + 1
            if c == "\n":
                i, docs, seg = self.bodies(i + 1, docs), [], self.seg()
            elif c in " \t\r":
                i += 1
            elif s.startswith("\\\n", i):
                i += 2
            elif c == "#":
                j = s.find("\n", i)
                i = self.raw(i, n if j < 0 else j, seg)
            elif c in ";|&":
                if not (c == "&" and (s[i - 1:i] in ("<", ">") or s[i + 1:i + 2] == ">")):    # 2>&1, &>log
                    seg = self.seg()
                i += 1
            elif s.startswith("<<<", i):
                i += 3
            elif s.startswith("<<", i):
                dash = s[i + 2:i + 3] == "-"
                i += 3 if dash else 2
                while s[i:i + 1] in (" ", "\t"):
                    i += 1
                end = _Word(seg)
                i = self.word(i, end)
                if not end.v:
                    raise _Unsure
                docs.append((end.v, dash, seg))
            elif c in "<>":
                i = self.run(i + 2, ")") if s[i + 1:i + 2] == "(" else i + 1
            elif c in "()":
                depth += 1 if c == "(" else -1 if depth else 0
                seg = self.seg()
                i += 1
            else:
                w = _Word(seg)
                i = self.word(i, w)
                self.words.append(w)
        if close or docs:
            raise _Unsure
        self.deep -= 1
        return i

    def raw(self, i, j, seg) -> int:
        w = _Word(seg, doc=True)
        w.v, w.at, w.lit = self.s[i:j], self.at[i:j], set(range(j - i))
        self.words.append(w)
        return j

    def bodies(self, i, docs) -> int:
        """The here-documents that start on this line."""
        for end, dash, seg in docs:
            j = i
            while True:
                if j >= len(self.s):
                    raise _Unsure
                k = self.s.find("\n", j)
                k = len(self.s) if k < 0 else k
                line = self.s[j:k]
                if (line.lstrip("\t") if dash else line) == end:
                    break
                j = k + 1
            self.raw(i, j, seg)
            i = min(k + 1, len(self.s))
        return i

    def put(self, w, i, j, lit=False):
        for k in range(i, j):
            if lit:
                w.lit.add(len(w.v))
            w.v += self.s[k]
            w.at.append(self.at[k])

    def word(self, i, w) -> int:
        s, n = self.s, len(self.s)
        while i < n and s[i] not in " \t\r\n;|&<>()":
            c = s[i]
            if c == "\\":
                if i + 1 >= n:
                    raise _Unsure
                if s[i + 1] != "\n":
                    self.put(w, i + 1, i + 2, True)
                i += 2
            elif c == "'":
                j = s.find("'", i + 1)
                if j < 0:
                    raise _Unsure
                self.put(w, i + 1, j, True)
                i = j + 1
            elif c == '"':
                i = self.double(i + 1, w)
            elif c == "$":
                i = self.dollar(i, w, False)
            elif c == "`":
                i = self.ticks(i, w)
            else:
                self.put(w, i, i + 1)
                i += 1
        if s[i:i + 1] == "(" and w.v.endswith("="):       # an array
            raise _Unsure
        return i

    def double(self, i, w) -> int:
        s, n = self.s, len(self.s)
        while i < n:
            c = s[i]
            if c == '"':
                return i + 1
            if c == "\\" and s[i + 1:i + 2] in ('"', "\\", "$", "`"):
                self.put(w, i + 1, i + 2, True)
                i += 2
            elif s.startswith("\\\n", i):
                i += 2
            elif c == "$":
                i = self.dollar(i, w, True)
            elif c == "`":
                i = self.ticks(i, w)
            else:
                self.put(w, i, i + 1)
                i += 1
        raise _Unsure

    def dollar(self, i, w, quoted) -> int:
        s, nxt = self.s, self.s[i + 1:i + 2]
        if nxt == "'" and not quoted:
            i += 2
            while s[i:i + 1] != "'":
                if i >= len(s):
                    raise _Unsure
                step = 1
                if s[i] == "\\" and s[i + 1:i + 2] in ("'", '"', "\\"):
                    i += 1
                elif s[i] == "\\":
                    step = 2
                self.put(w, i, i + step, True)
                i += step
            return i + 1
        if nxt == '"' and not quoted:
            return i + 1
        if nxt == "(":
            sums = re.compile(r"\$\(\([^()'\"`]*\)\)").match(s, i)
            j = sums.end() if sums else self.run(i + 2, ")")
        elif nxt == "{":
            j = self.brace(i + 2, quoted)
        else:
            j = i + 1
        self.put(w, i, j)
        return j

    def brace(self, i, quoted) -> int:
        s, skip = self.s, _Word(0)
        while i < len(s):
            c = s[i]
            if c == "}":
                return i + 1
            if c == "\\":
                i += 2
            elif c == "'" and not quoted:
                i = s.find("'", i + 1) + 1
                if not i:
                    raise _Unsure
            elif c == '"':
                i = self.double(i + 1, skip)
            elif c == "$":
                i = self.dollar(i, skip, quoted)
            elif c == "`":
                i = self.ticks(i, skip)
            else:
                i += 1
        raise _Unsure

    def ticks(self, i, w) -> int:
        s, j, text, at = self.s, i + 1, "", []
        while s[j:j + 1] != "`":
            if j >= len(s):
                raise _Unsure
            if s[j] == "\\" and s[j + 1:j + 2] in ("`", "\\", "$"):
                j += 1
            text += s[j]
            at.append(self.at[j])
            j += 1
        for x in _Lex(text, at, self.deep).words:
            x.seg += 1_000_000 * (len(self.words) + 1)       # its commands are its own
            self.words.append(x)
        self.put(w, i, j + 1)
        return j + 1


class _Find:
    """Where the secrets are: `spans` of the command's text."""

    def __init__(self, text):
        self.spans = []
        self.script(text, list(range(len(text))), 0)

    def script(self, s, at, deep):
        segs = {}
        for w in _Lex(s, at, deep).words:
            segs.setdefault(w.seg, []).append(w)
        for ws in segs.values():
            self.command(ws, deep)

    def hide(self, w, i=0, j=None):
        """These characters of a word, unless they only name a variable."""
        j = len(w.v) if j is None else j
        while i < j and w.v[i].isspace():
            i += 1
        said = w.v[i:j]
        ref = _REF.fullmatch(said)
        if not said or said in ("-", "***", HIDDEN) or ref and i + ref.start(1) not in w.lit:
            return
        self.spans.append((w.at[i], w.at[j - 1] + 1))

    def command(self, ws, deep):
        names = [os.path.basename(w.v).lower() if not w.doc and len(w.v) < 200 else "" for w in ws]
        for k, w in enumerate(ws):
            nxt = next((x for x in ws[k + 1:] if not x.doc), None)
            before = set(names[:k])
            if w.doc:
                self.text(w)
                self.inner(w, deep, sure=bool(set(names) & (_SHELLS | _REMOTE)) and not w.v.startswith("#"))
                continue
            script = before & _REMOTE or (before & _SHELLS and k and re.fullmatch(r"-[A-Za-z]*c|--command", ws[k - 1].v))
            if script and re.search(r"\s", w.v):
                self.inner(w, deep, sure=True)
                continue
            if _FLAG.fullmatch(w.v):
                if nxt and not WHERE.search(w.v):
                    self.hide(nxt)
                continue
            if _BARE.fullmatch(w.v) and before & {"config", "set", "setx"}:
                for x in ws[k + 1:]:
                    self.hide(x)
                break
            m = _SET.match(w.v)
            if m:
                if not WHERE.search(w.v[:m.end() - 1]):
                    self.hide(w, m.end())
                continue
            if w.v.startswith("pass:"):
                self.hide(w, 5)
                continue
            self.text(w)
            if re.search(r"\s", w.v):
                self.inner(w, deep, sure=False)
            self.user(w, nxt, "curl" in before)
        for k, name in enumerate(names):
            rest = [w for w in ws[k + 1:] if not w.doc]
            if name == "curl":
                self.curl(rest)
            elif name in _PERCENT:
                self.short(rest, "U", False, lambda v, i: v.find("%", i) + 1)
            elif name in _SHORT:
                letters, attached, needs = _SHORT[name]
                if not needs or needs in names:
                    self.short(rest, letters, attached)

    def inner(self, w, deep, sure):
        """A word that is, or may be, a script of its own."""
        n = len(self.spans)
        try:
            self.script(w.v, w.at, deep + 1)
        except _Unsure:
            if sure:
                raise
            del self.spans[n:]          # prose, not a script: text() has read it

    def user(self, w, nxt, curl):
        """--user me:secret, in any tool. 1000:1000 is a user and a group, except to curl."""
        flag, eq, v = w.v.partition("=")
        if flag not in ("-u", "--user", "--proxy-user"):
            return
        x, i = (w, len(flag) + 1) if eq else (nxt, 0)
        if x and ":" in x.v[i:] and (curl or not re.fullmatch(r"\d+:\d+", x.v[i:])):
            self.hide(x, i)

    def short(self, ws, letters, attached, start=None):
        for k, w in enumerate(ws):
            if w.v[:1] != "-" or w.v[:2] == "--" or len(w.v) < 2:
                continue
            x, i = None, 0
            if w.v[1] in letters and len(w.v) > 2:
                x, i = w, 2
            elif not attached and w.v[-1] in letters and w.v[1:].isalpha() and k + 1 < len(ws):
                x = ws[k + 1]
            if x and (start is None or start(x.v, i)):
                self.hide(x, start(x.v, i) if start else i)

    def curl(self, ws):
        k = 0
        while k < len(ws):
            v, x, i, opt = ws[k].v, None, 0, ""
            if v[:2] == "--":
                opt, eq, _ = v.partition("=")
                opt = {"--cookie": "b", "--user": "u", "--proxy-user": "U", "--cert": "E", "--proxy-cert": "E"}.get(opt, "")
                if opt:
                    x, i = (ws[k], v.index("=") + 1) if eq else (ws[k + 1] if k + 1 < len(ws) else None, 0)
                    k += not eq
            elif v[:1] == "-":
                for j, c in enumerate(v[1:], 1):
                    if c in _CURL_ARG:
                        opt = c
                        x, i = (ws[k], j + 1) if j + 1 < len(v) else (ws[k + 1] if k + 1 < len(ws) else None, 0)
                        k += j + 1 >= len(v)
                        break
            k += 1
            if x is None:
                continue
            if opt == "b" and "=" in x.v[i:]:            # without one it is a file's name
                self.hide(x, i)
            elif opt in ("u", "U") and ":" in x.v[i:]:
                self.hide(x, i)
            elif opt == "E" and ":" in x.v[i:]:
                self.hide(x, x.v.index(":", i) + 1)

    def text(self, w):
        """What names a secret somewhere inside a word or a document."""
        v, i = w.v, 0
        while True:
            m = _SINK.search(v, i)
            if not m:
                break
            i = m.end()
            if WHERE.search(m.group(1)) or v.startswith("//", i):
                continue
            if ":" in m.group(2) and not w.doc and not v[:m.start()].strip():      # a header: all of it
                self.hide(w, i)
                break
            quote = v[i:i + 1]
            if quote in ("'", '"'):
                j = i + 1
                while j < len(v) and v[j] != quote:
                    j += 2 if v[j] == "\\" else 1
                if j < len(v) and _ENDS.match(v, j + 1):
                    self.hide(w, i + 1, j)
                    i = j + 1
                    continue
                self.hide(w, i)
                break
            if v.startswith("\\", i):
                self.hide(w, i)
                break
            j = self.line(v, m.start(), i)
            if "=" in m.group(2) and not w.doc and "&" in v[i:j]:
                j = v.index("&", i)
            self.hide(w, i, j)
            i = max(i, j)
        for m in _DEFAULT.finditer(v):
            self.hide(w, m.end(), len(v) - v.endswith("}"))
        for m in _LOGIN.finditer(v):
            stop = v.find("://", m.end())
            j = v.rfind("@", m.end(), len(v) if stop < 0 else stop)
            if j > 0:
                self.hide(w, m.end(), j)

    @staticmethod
    def line(v, name, i) -> int:
        """Where a value that runs to the line's end stops: lines set in deeper than its name go with it."""
        first = v.rfind("\n", 0, name) + 1
        own = len(v[first:]) - len(v[first:].lstrip(" \t"))
        j = v.find("\n", i)
        while 0 <= j < len(v):
            more = v[j + 1:]
            text = more.lstrip(" \t")
            if v[j - 1] != "\\" and (not text or text[0] != "\n" and len(more) - len(text) <= own):
                return j
            j = v.find("\n", j + 1)
        return len(v)


def redact(text: str) -> "tuple[str, int]":
    """`text` with the values of its secrets out, and how many went. Withheld when it mustn't be sent."""
    if _BLIND.search(text) or _PIPED.search(text) and _SAYS.search(text):
        raise Withheld("It handles passwords or secrets, so it wasn't sent to a model.")
    try:
        spans = sorted(_Find(text).spans)
    except (_Unsure, RecursionError):
        if _HINT.search(text):
            raise Withheld("It may hold a password or key that can't be taken out for certain, "
                           "so it wasn't sent to a model.") from None
        return text, 0
    out, last, n = [], 0, 0
    for a, b in spans:
        if a >= last:
            out += [text[last:a], HIDDEN]
            n += 1
        last = max(last, b)
    return "".join(out) + text[last:], n
