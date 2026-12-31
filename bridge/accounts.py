"""Multiple Claude logins as CLAUDE_CONFIG_DIR profiles.

Slot 1 is the ambient ~/.claude login and is never redirected. Slots 2+ live in
ROOT/<slot>/ as *thin overlays*: .credentials.json is a real file (that account's
tokens; on a Mac its own Keychain item instead -- bridge/credentials.py reads
both) and everything else is a symlink back to ~/.claude, so transcripts,
skills, plugins and settings stay shared. Sharing projects/ is what lets any
account --resume any session, and is why the bridge's six ~/.claude readers
(transcript_jsonl, machine, skills, agents, native, models) need no changes.

Two files can't be symlinked because they mix account state with user state, so
their user half is synced key-by-key on every ensure_profile (and env_for runs
it per spawn): user-scoped MCP server definitions (~/.claude.json `mcpServers`,
ambient wins per name) and MCP OAuth tokens (.credentials.json `mcpOAuth`,
fresher expiresAt wins, since a slot may hold the live refresh token). One-way,
ambient -> slot: manage user-scoped MCP servers in the main login. A claude
child rewriting these files mid-session can drop a just-synced key until the
next spawn re-merges it.

Every Claude turn stays a `claude` subprocess spawned by runner.py -- this is
per-profile rotation, not a token-pooling proxy.
"""

import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor

from bridge import credentials, reports, usage

ROOT = os.path.expanduser(os.environ.get("ACCOUNTS_DIR", "~/.mystical/accounts"))
CLAUDE_HOME = os.path.expanduser("~/.claude")
# Identity (oauthAccount.emailAddress) lives OUTSIDE ~/.claude for the ambient
# login; CLAUDE_CONFIG_DIR relocates it *into* the profile dir for the others.
IDENTITY = os.path.expanduser("~/.claude.json")
DEFAULT_SLOT = 1

# Symlinked into every profile: state that is the *machine's*, not the account's.
# projects/ is the load-bearing one (shared transcripts → any account can
# --resume any session, and the bridge's transcript readers keep working).
# Deliberately NOT shared: .credentials.json and .claude.json, which are exactly
# what makes a slot a distinct login.
SHARED = ("projects", "skills", "plugins", "hooks", "sessions", "output-styles",
          "settings.json", "settings.local.json", "CLAUDE.md")
CREDENTIALS = ".credentials.json"

_lock = threading.Lock()


class NoLogin(Exception):
    """No ambient ~/.claude login to snapshot into a slot."""


class LoginFailed(Exception):
    """A browser sign-in into a slot did not produce credentials."""


def profile_dir(slot: int) -> str:
    return os.path.join(ROOT, str(slot))


def env_for(slot: "int | None") -> dict:
    """Env overrides pointing `claude` at this account's profile. The default
    slot returns {} -- it uses the ambient ~/.claude. A non-default slot is
    repaired and re-synced first, so every spawn sees current user MCP state."""
    if not slot or int(slot) == DEFAULT_SLOT:
        return {}
    ensure_profile(int(slot))
    return {"CLAUDE_CONFIG_DIR": profile_dir(int(slot))}


def credentials_path(slot: "int | None") -> str:
    """Where this slot's OAuth tokens live (read through bridge.credentials:
    on a Mac the path names a Keychain item rather than a file)."""
    home = CLAUDE_HOME if (not slot or int(slot) == DEFAULT_SLOT) \
        else profile_dir(int(slot))
    return os.path.join(home, CREDENTIALS)


def _wipe(slot: int) -> None:
    """Drop a slot's profile dir and its tokens wherever the platform keeps
    them: a removed account's refresh token must not outlive the account.
    Never slot 1 -- its tokens are the user's own ~/.claude login."""
    if int(slot) == DEFAULT_SLOT:
        return
    credentials.forget(credentials_path(slot))
    shutil.rmtree(profile_dir(slot), ignore_errors=True)


def ensure_profile(slot: int) -> str:
    """Create (or repair) slot's overlay and return its profile dir. Idempotent:
    missing links are re-made, user MCP state is re-synced, and the slot's
    claudeAiOauth login is never touched."""
    p = profile_dir(int(slot))
    os.makedirs(p, mode=0o700, exist_ok=True)
    for name in SHARED:
        target = os.path.join(CLAUDE_HOME, name)
        if not os.path.exists(target):
            continue                     # optional entry (e.g. settings.local.json)
        link = os.path.join(p, name)
        if os.path.islink(link):
            if os.path.realpath(link) == os.path.realpath(target):
                continue
            os.remove(link)              # repointed CLAUDE_HOME
        elif os.path.lexists(link):
            continue                     # a real file/dir here: leave it alone
        os.symlink(target, link)
    _sync_user_mcp(p)
    return p


def _read_json(path: str) -> dict:
    try:
        with open(path) as f:
            data = json.load(f)
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def _write_json(path: str, data: dict) -> None:
    """Atomic replace: a claude child reading these files mid-write would treat
    a truncated JSON as corrupt config and reset it."""
    tmp = f"{path}.{os.getpid()}.tmp"
    with open(tmp, "w") as f:
        json.dump(data, f, indent=2)
    os.chmod(tmp, 0o600)
    os.replace(tmp, path)


def _expires(entry) -> float:
    try:
        return float(entry.get("expiresAt") or 0)
    except (TypeError, ValueError, AttributeError):
        return 0.0


def _sync_user_mcp(p: str) -> None:
    """Pull user-scoped MCP state from the ambient login into this profile.
    Best-effort: an unreadable ambient file just means nothing to sync."""
    servers = _read_json(IDENTITY).get("mcpServers")
    if isinstance(servers, dict) and servers:
        cfg_path = os.path.join(p, ".claude.json")
        cfg = _read_json(cfg_path)
        merged = {**(cfg.get("mcpServers") or {}), **servers}
        if merged != cfg.get("mcpServers"):
            cfg["mcpServers"] = merged
            _write_json(cfg_path, cfg)
    tokens = credentials.load(os.path.join(CLAUDE_HOME, CREDENTIALS)).get("mcpOAuth")
    if not (isinstance(tokens, dict) and tokens):
        return

    def with_ambient_tokens(creds: dict) -> "dict | None":
        cur = creds.get("mcpOAuth") or {}
        merged = dict(cur)
        for name, tok in tokens.items():
            if name not in cur or _expires(tok) > _expires(cur[name]):
                merged[name] = tok
        return None if merged == cur else {**creds, "mcpOAuth": merged}

    # No credentials means a sign-in is (or may be) in flight: writing some
    # here would read as that login succeeding (see submit_login_code), so
    # update() never creates them. It also holds the CLI's lock, so a claude
    # refreshing this slot's token mid-merge can't have its new one undone.
    try:
        credentials.update(os.path.join(p, CREDENTIALS), with_ambient_tokens)
    except credentials.Busy:
        pass                     # that claude is writing them now; the next spawn syncs


# --- registry (ROOT/accounts.json) ------------------------------------------
# Slot 1 is implicit: it *is* ~/.claude, so it needs no entry and is listed
# whenever an ambient login exists. Only added slots are persisted, plus slot 1's
# Auto-switch switch and place in the order under "1" once either has been set
# (set_auto_switch, set_order): every reader of slot rows skips that key.

def _registry_path() -> str:
    return os.path.join(ROOT, "accounts.json")


def _load() -> dict:
    try:
        with open(_registry_path()) as f:
            data = json.load(f)
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def _save(reg: dict) -> None:
    os.makedirs(ROOT, mode=0o700, exist_ok=True)
    try:
        with open(_registry_path(), "w") as f:
            json.dump(reg, f, indent=2)
    except OSError as e:
        print(f"[accounts] persist failed: {e}", file=sys.stderr)


def _email_at(path: str) -> "str | None":
    try:
        with open(path) as f:
            return (json.load(f).get("oauthAccount") or {}).get("emailAddress")
    except (OSError, ValueError):
        return None


def _plan_of(creds: dict) -> "str | None":
    """'MAX 20x' / 'TEAM 5x' / 'PRO' from a login's own subscription fields;
    None when there is no type to read (pending or pre-plan login)."""
    oauth = creds.get("claudeAiOauth") or {}
    sub = oauth.get("subscriptionType")
    if not sub:
        return None
    m = re.search(r"(\d+x)$", str(oauth.get("rateLimitTier") or ""))
    return f"{sub.upper()} {m.group(1)}" if m else str(sub).upper()


def _registered_slot_for(email: "str | None", reg: dict) -> "int | None":
    """The slot (2+) already holding this login, if any. A slot's live
    .claude.json outranks the registry email, same as list_accounts()."""
    if not email:
        return None
    for key, e in reg.items():
        if not str(key).isdigit() or int(key) == DEFAULT_SLOT:
            continue
        slot = int(key)
        live = _email_at(os.path.join(profile_dir(slot), ".claude.json"))
        if (live or e.get("email")) == email:
            return slot
    return None


def identity(slot: "int | None") -> dict:
    """Who that login is now, by its own files: no token is read. None is the ambient one."""
    slot = slot or DEFAULT_SLOT
    with _lock:
        e = _load().get(str(slot))
    if slot == DEFAULT_SLOT:
        return {"slot": slot, "email": _email_at(IDENTITY), "usable": True}
    return {"slot": slot, "email": e and (_email_at(os.path.join(profile_dir(slot), ".claude.json")) or e.get("email")),
            "usable": bool(e) and not e.get("disabled")}


def list_accounts() -> list:
    """Every known slot, lowest first. Slot 1 is the ambient login."""
    with _lock:
        reg = _load()
    out = []
    ambient = credentials.read(credentials_path(DEFAULT_SLOT))
    if ambient:
        slot1 = reg.get(str(DEFAULT_SLOT)) or {}
        out.append({"slot": DEFAULT_SLOT, "email": _email_at(IDENTITY),
                    "alias": None, "disabled": False, "default": True,
                    "auto_switch": bool(slot1.get("auto_switch", True)), "order": slot1.get("order"),
                    "plan": _plan_of(credentials.parse(ambient))})
    for key, e in reg.items():
        if not str(key).isdigit() or int(key) == DEFAULT_SLOT:
            continue
        slot = int(key)
        # A profile's own .claude.json self-corrects after a re-login; the
        # registry's email is the fallback for a slot never used yet.
        live = _email_at(os.path.join(profile_dir(slot), ".claude.json"))
        out.append({"slot": slot, "email": live or e.get("email"),
                    "alias": e.get("alias"), "disabled": bool(e.get("disabled")),
                    "default": False, "auto_switch": bool(e.get("auto_switch", True)),
                    "order": e.get("order"),
                    "plan": _plan_of(credentials.load(credentials_path(slot)))})
    # Each login's place in the Auto-switch order, 0 first. One never placed
    # (set_order) comes after every placed one, by slot: a new login joins the bottom.
    for i, a in enumerate(sorted(out, key=lambda a: (a["order"] is None, a["order"] or 0, a["slot"]))):
        a["order"] = i
    return sorted(out, key=lambda a: a["slot"])


def add(slot: "int | None" = None, alias: "str | None" = None) -> int:
    """Snapshot the current ~/.claude login into a slot and build its overlay.
    The user logs in with `claude /login` first; we only copy what the CLI stored."""
    tokens = credentials.read(credentials_path(DEFAULT_SLOT))
    if not tokens:
        raise NoLogin("no Claude login on this machine — run `claude /login` first")
    email = _email_at(IDENTITY)
    with _lock:
        reg = _load()
        # Ambient == slot 1 by definition right now; the designed flow re-logs
        # ~/.claude as another account after the snapshot. Only slots 2+ can
        # already hold this login.
        dup = _registered_slot_for(email, reg)
        if dup is not None:
            raise ValueError(f"{email} is already saved as account {dup}. "
                             "Log in as the account you want to add first.")
        if slot is None:
            slot = next(n for n in range(DEFAULT_SLOT + 1, 100)
                        if str(n) not in reg)
        slot = int(slot)
        if slot == DEFAULT_SLOT:
            raise ValueError("slot 1 is the ambient ~/.claude login")
        ensure_profile(slot)
        credentials.write(credentials_path(slot), tokens)
        reg[str(slot)] = {"email": email, "alias": alias, "disabled": False}
        _save(reg)
    _default_profile(slot)
    return slot


def _default_profile(slot: int) -> None:
    """A new login gets a profile that runs on it, as profiles.seed_defaults
    gives the logins there at first boot. Outside _lock: it lists accounts."""
    from bridge import profiles                 # lazy: profiles imports this module
    profiles.add_default(slot)


# --- browser sign-in: add a *different* account without a terminal -----------
# add() can only copy the login that is already in ~/.claude, so a second
# account meant logging out, logging in as the other one, pressing ADD, then
# logging back. `claude auth login` reads CLAUDE_CONFIG_DIR like everything else
# does: aimed at an empty slot it prints an OAuth URL on stdout and waits for
# the code on stdin, and the credentials it writes land in the slot. The ambient
# login is never touched, so the two halves of this (begin_login → the user
# signs in in a browser → submit_login_code) are a complete add-an-account flow.
#
# After a good code the CLI writes the account's identity, then its tokens, then
# keeps going: it fetches the org role into that identity, checks the login
# against policy, and flushes telemetry before it exits. So the sign-in is over
# when the process exits, not when the tokens first show up. Killing it at that
# point cut the rest off midway, with the CLI possibly inside one of its own
# config writes.

_LOGIN_ARGS = ("auth", "login", "--claudeai")
_OSC8 = re.compile(rb"\x1b]8;;(https://[^\x1b\x07]+)")   # terminal hyperlink target
_ANSI = re.compile(r"\x1b\[[0-?]*[ -/]*[@-~]|\x1b][^\x1b\x07]*(?:\x1b\\|\x07)?")
_PROMPT = re.compile(r".*Paste code here[^>]*>\s*")      # the one prompt this flow hits
# What the CLI says to a pasted line that isn't CODE#STATE. It then waits for
# another line rather than exiting, so the same sign-in can take a second paste.
_PARTIAL = b"Invalid code"
_WRAP_UP = 20            # seconds the CLI gets to finish once its tokens are stored
_pending: dict = {}                                      # slot -> _Login


def _creds_mark(path: str) -> str:
    """Fingerprint of a login's credentials — "" when there are none.
    What "this sign-in wrote credentials" is measured against: a re-auth
    overwrites credentials that already exist, so existence proves nothing, and
    mtime is too coarse to trust (two writes can share one clock tick). The
    token itself is never kept — a fresh sign-in always changes the hash."""
    data = credentials.read(path)
    return hashlib.sha256(data).hexdigest() if data else ""


class _Login:
    """One in-flight `claude auth login`, with its output drained off-thread so
    the half-line 'Paste code here >' prompt can't deadlock the pipe."""

    def __init__(self, slot: int, proc, alias: "str | None",
                 relogin: bool = False):
        self.slot, self.proc, self.alias = slot, proc, alias
        self.relogin = relogin
        self.creds_at = _creds_mark(credentials_path(slot))
        self.buf = bytearray()
        threading.Thread(target=self._pump, daemon=True).start()

    def stored(self) -> bool:
        """Whether this sign-in has written its tokens yet."""
        mark = _creds_mark(credentials_path(self.slot))
        return bool(mark) and mark != self.creds_at

    def _pump(self) -> None:
        fd = self.proc.stdout.fileno()
        while True:
            try:
                chunk = os.read(fd, 4096)
            except OSError:
                break
            if not chunk:
                break
            self.buf += chunk

    def url(self) -> "str | None":
        """The sign-in link, once the CLI has printed it."""
        m = _OSC8.search(bytes(self.buf))
        if m:
            return m.group(1).decode()
        # No hyperlink escapes: the CLI prints the URL as its own link text, so
        # the plain form arrives doubled and has to be cut back to one.
        text = _ANSI.sub("", bytes(self.buf).decode("utf-8", "replace"))
        m2 = re.search(r"https://\S+", text)
        if not m2:
            return None
        url = m2.group(0)
        half = url.find("https://", len("https://"))
        return url[:half] if half > 0 else url

    def wait_url(self, timeout: float) -> "str | None":
        deadline = time.time() + timeout
        while time.time() < deadline:
            url = self.url()
            if url:
                return url
            if self.proc.poll() is not None:
                return self.url()
            time.sleep(0.1)
        return self.url()

    def tail(self) -> str:
        """Last thing the CLI said, for an error message. Its code prompt ends
        without a newline, so a failure arrives glued to it: drop the prompt and
        keep the part worth showing."""
        text = _ANSI.sub("", bytes(self.buf).decode("utf-8", "replace"))
        lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
        return _PROMPT.sub("", lines[-1]).strip() if lines else ""

    def close(self) -> None:
        for stream in (self.proc.stdin, self.proc.stdout):
            try:
                stream.close()
            except OSError:
                pass
        if self.proc.poll() is None:
            self.proc.kill()


def _free_slot(reg: dict) -> int:
    return next(n for n in range(DEFAULT_SLOT + 1, 100)
                if str(n) not in reg and n not in _pending)


def begin_login(alias: "str | None" = None, timeout: float = 30,
                slot: "int | None" = None) -> dict:
    """Start a sign-in; returns {slot, url} for the user to open. With no slot
    it lands in the next free one — adding an account. With a slot it signs that
    account back in *in place*, which is the answer to an expired OAuth session:
    the same login has to come back, and a free slot would only get it rejected
    as a duplicate. Only one sign-in is ever in flight, so an abandoned one
    can't pile up child processes."""
    from bridge import runner                   # lazy: runner imports the world
    for pending in list(_pending):
        cancel_login(pending)
    relogin = slot is not None
    if relogin:
        slot = int(slot)
    else:
        with _lock:
            slot = _free_slot(_load())
        # An unregistered slot dir is spoil from an earlier attempt: wipe it, or
        # its stale credentials would read as this sign-in succeeding.
        _wipe(slot)
    env = {**os.environ, "BROWSER": "true"}     # the browser is the user's, not ours
    if slot == DEFAULT_SLOT:
        env.pop("CLAUDE_CONFIG_DIR", None)      # slot 1 *is* the ambient ~/.claude
    else:
        ensure_profile(slot)
        env["CLAUDE_CONFIG_DIR"] = profile_dir(slot)
    proc = subprocess.Popen(
        [runner.claude_bin(), *_LOGIN_ARGS], env=env,
        stdin=subprocess.PIPE, stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT, bufsize=0)
    login = _Login(slot, proc, alias, relogin)
    _pending[slot] = login
    url = login.wait_url(timeout)
    if not url:
        detail = login.tail()
        cancel_login(slot)
        raise LoginFailed(detail or "`claude auth login` printed no sign-in link")
    return {"slot": slot, "url": url}


def submit_login_code(slot: int, code: str, timeout: float = 90) -> dict:
    """Hand the pasted code to the waiting sign-in and register the slot once
    the CLI has finished with it: exited 0 with its tokens stored. A paste the
    CLI turns down for its shape leaves the sign-in running for another try;
    anything else that fails ends it."""
    slot = int(slot)
    login = _pending.get(slot)
    if login is None:
        raise LoginFailed("that sign-in is no longer running — start it again")
    # A code has no whitespace in it; a paste from a phone can (a wrapped line,
    # a stray space), and a line break would reach the CLI as two half-codes.
    code = "".join((code or "").split())
    if not code:
        raise ValueError("paste the code from the sign-in page")
    said = len(login.buf)                 # only what the CLI says from here on
    try:
        login.proc.stdin.write(code.encode() + b"\n")
        login.proc.stdin.flush()
    except OSError:
        cancel_login(slot)
        raise LoginFailed("the sign-in exited before the code arrived")
    deadline = time.time() + timeout
    stored = False
    while login.proc.poll() is None and time.time() < deadline:
        if _PARTIAL in login.buf[said:]:
            raise LoginFailed("That isn't the whole code. Copy all of it (it has a "
                              "# in the middle) and paste it again.")
        if not stored and login.stored():
            stored = True                 # what's left is the CLI's own wrap-up
            deadline = min(deadline, time.time() + _WRAP_UP)
        time.sleep(0.25)
    stored = stored or login.stored()
    status = login.proc.poll()
    if status is None and not stored:
        cancel_login(slot)
        raise LoginFailed("sign-in timed out — the code may have expired")
    if status not in (None, 0) or not stored:
        detail = login.tail()
        cancel_login(slot)
        if status == 0:
            raise LoginFailed("the sign-in finished without storing a login — "
                              "start it again")
        raise LoginFailed(detail or "sign-in failed — check the code and retry")
    # Exited 0, or stored and still busy at the deadline: the tokens are in, so
    # the account is too, and close() ends a wrap-up that hung.
    _pending.pop(slot, None)
    login.close()
    # The CLI writes the identity before the tokens, so after a clean exit the
    # email is already there. The grace covers a wrap-up cut short at the
    # deadline, and a CLI that orders them the other way: dedup and the account
    # list run on the email, so give it a moment to land.
    email = None
    ident = (IDENTITY if slot == DEFAULT_SLOT
             else os.path.join(profile_dir(slot), ".claude.json"))
    grace = time.time() + 5
    while time.time() < grace:
        email = _email_at(ident)
        if email:
            break
        time.sleep(0.25)
    if login.relogin:
        # Signing an existing account back in: no dedup (coming back as the same
        # email is the entire point) and no new row — just keep the registry
        # honest if they signed in as somebody else.
        with _lock:
            reg = _load()
            if email and str(slot) in reg:
                reg[str(slot)]["email"] = email
                _save(reg)
        if slot != DEFAULT_SLOT:
            ensure_profile(slot)
        _resume_dead_turn(slot)
        return {"slot": slot, "email": email, "relogin": True}
    with _lock:
        reg = _load()
    taken = _registered_slot_for(email, reg)
    if taken is None and email and email == _email_at(IDENTITY):
        taken = DEFAULT_SLOT
    if taken is not None:
        _wipe(slot)
        raise LoginFailed(f"{email} is already account {taken}. Sign in as a "
                          "different account to add one.")
    with _lock:
        reg = _load()
        reg[str(slot)] = {"email": email, "alias": login.alias, "disabled": False}
        _save(reg)
    ensure_profile(slot)     # now that a login exists, its mcpOAuth sync applies
    _default_profile(slot)
    return {"slot": slot, "email": email}


def cancel_login(slot: int) -> None:
    """Abandon a sign-in and leave no half-made profile behind."""
    slot = int(slot)
    login = _pending.pop(slot, None)
    if login:
        login.close()
        if login.relogin:
            return               # re-auth: that profile was already the user's
    with _lock:
        registered = str(slot) in _load()
    if not registered:
        _wipe(slot)


def _resume_dead_turn(slot: int) -> None:
    """A turn may have stopped on this account's expired login (runner.py keeps
    it). Signing back in is the go-ahead to pick that work back up."""
    try:
        from bridge import runner               # lazy: runner imports the world
        runner.resume_after_login(slot)
    except Exception as e:  # noqa: BLE001
        print(f"[accounts] resume after sign-in failed: {e}", file=sys.stderr)


def pending_login() -> "dict | None":
    """The sign-in waiting for a code, if any — so a reloaded dashboard can pick
    the flow back up instead of stranding the process."""
    for slot, login in _pending.items():
        return {"slot": slot, "url": login.url()}
    return None


def remove(slot: int) -> None:
    slot = int(slot)
    if slot == DEFAULT_SLOT:
        raise ValueError("slot 1 is the ambient ~/.claude login")
    cancel_login(slot)
    with _lock:
        reg = _load()
        reg.pop(str(slot), None)
        _save(reg)
    _wipe(slot)
    from bridge import council                  # lazy: council imports this module
    council.forget(f"claude:{slot}")            # the next login in this slot starts off the council


def _set_disabled(slot: int, value: bool) -> None:
    slot = int(slot)
    if slot == DEFAULT_SLOT:
        raise ValueError("slot 1 is the ambient ~/.claude login")
    with _lock:
        reg = _load()
        if str(slot) not in reg:
            raise ValueError(f"no account in slot {slot}")
        reg[str(slot)]["disabled"] = value
        _save(reg)


def disable(slot: int) -> None:
    """Hold a slot out of automatic rotation without forgetting its login."""
    _set_disabled(slot, True)


def enable(slot: int) -> None:
    _set_disabled(slot, False)


def set_auto_switch(slot: int, on: bool) -> None:
    """Keep an account in Auto-switch (the on-limit move that doesn't ask you)
    or out of it; out, it is only offered to you. Unlike disable(), slot 1 can
    have it too, under a registry key of its own."""
    slot = int(slot)
    with _lock:
        reg = _load()
        if slot != DEFAULT_SLOT and str(slot) not in reg:
            raise ValueError(f"no account in slot {slot}")
        reg.setdefault(str(slot), {})["auto_switch"] = bool(on)
        _save(reg)


def set_order(slots: list) -> None:
    """The Auto-switch order, first choice first: a limit moves the session to
    the first login down it with room. The dashboard sends the whole list."""
    with _lock:
        reg = _load()
        for i, slot in enumerate(int(s) for s in slots):
            if slot != DEFAULT_SLOT and str(slot) not in reg:
                raise ValueError(f"no account in slot {slot}")   # before _save: nothing half-written
            reg.setdefault(str(slot), {})["order"] = i
        _save(reg)


# --- pick(): which account takes the work ------------------------------------
# EXHAUSTED matches limits._reset_epoch's threshold: at >=99% the window is over
# and resuming there can only fail again.

EXHAUSTED = 99


def _tighter(meter: dict) -> "dict | None":
    """Whichever window is closer to its limit -- the one that decides whether
    this account can take a turn, and whose reset is the one that frees it.
    None when there is no readable meter -- no evidence of headroom is not
    headroom."""
    if not meter or not meter.get("available"):
        return None
    buckets = [b for b in (meter.get("five_hour"), meter.get("seven_day"))
               if isinstance(b, dict) and b.get("percent") is not None]
    return max(buckets, key=lambda b: b["percent"]) if buckets else None


def _used(meter: dict) -> "int | None":
    """Percent consumed of whichever window is closer to its limit."""
    b = _tighter(meter)
    return None if b is None else b["percent"]


def _model_used(meter: dict, model: str) -> int:
    """Percent consumed of `model`'s own weekly cap (a limit scoped to it by
    display name, "Fable"); 0 when the meter shows no cap of its own for it."""
    return max([lim.get("percent") or 0 for lim in (meter or {}).get("limits") or []
                if (((lim.get("scope") or {}).get("model") or {}).get("display_name") or "")
                .lower().startswith(model)], default=0)


_model_out: dict = {}   # (slot, model) -> epoch: a turn there died on that model's own cap


def note_model_out(slot: "int | None", model: str, until: "float | None" = None) -> None:
    """A turn on this login died on `model`'s own cap ("You've hit your Fable
    limit"). pick(model=) skips the login until `until`, the reset the refusal
    named, and for at least a meter cycle: the meter's model caps refresh only on
    a full read, so it can show room there for usage.CACHE_TTL after the refusal."""
    _model_out[(slot or DEFAULT_SLOT, model)] = max(until or 0.0, time.time() + usage.CACHE_TTL)


def usage_for(slot: int) -> dict:
    return usage.get_usage(credentials_path(slot))


def note_rate_limit(slot: "int | None", info: dict) -> None:
    """A running turn's rate_limit_event, filed under the login it ran on."""
    usage.note_event(credentials_path(slot), info)


def headroom(slot: int) -> "int | None":
    """Percent of this account's tighter window still unspent; None when the
    meter is unreadable."""
    used = _used(usage_for(slot))
    return None if used is None else max(0, 100 - used)


def resets_at(slot: int) -> "str | None":
    """When the number headroom() reports goes back up: the tighter window's
    own reset, because an account pinned at 0% by its weekly cap is not free
    again when the 5-hour one rolls. None when the meter is unreadable."""
    return (_tighter(usage_for(slot)) or {}).get("resets_at")


def meter(slot: int, max_age: float = usage.CACHE_TTL) -> dict:
    """Everything an account row says about this login's quota. Both windows,
    not just the tighter one: the weekly cap is usually what's binding, but its
    reset is days out, and "when do I get going again" is the 5-hour one.
    `limits` carries a model's own weekly cap, so the MODEL menu can show it for
    whichever login runs the session, not only the ambient one.
    `logged_in` False separates a dead login (re-login) from a meter the usage
    endpoint just wouldn't serve (wait): no token to renew, or a turn already
    died on this login (runner._auth_dead, cleared by the sign-in)."""
    from bridge import runner                   # lazy: runner imports the world
    if max_age < usage.CACHE_TTL:
        usage.get_usage(credentials_path(slot), max_age)   # read it now; usage_for gets this one
    m = usage.shown(credentials_path(slot))             # an expired or last-run reading, read behind
    if m is None:
        m, left, resets = usage_for(slot), headroom(slot), resets_at(slot)
    else:
        used = _used(m)
        left, resets = None if used is None else max(0, 100 - used), (_tighter(m) or {}).get("resets_at")
    return {"left": left, "resets_at": resets,
            "five_hour": m.get("five_hour"), "seven_day": m.get("seven_day"),
            "limits": m.get("limits") or [], "extra": m.get("extra"),
            # how fresh the reading is: when it was read, whether a running turn
            # is reporting it, and that turn's last word (allowed_warning, ...)
            "read_at": m.get("read_at"), "live": bool(m.get("live")), "status": m.get("status"),
            "runs_out_at": usage.pace(credentials_path(slot)),
            "logged_in": usage.has_token(credentials_path(slot))
                         and int(slot) not in runner._auth_dead}


def with_meters(max_age: float = usage.CACHE_TTL) -> list:
    """Every login with its meter(). The Accounts panel lists these, and both
    composers read from them the in-use login's usage and how much each
    profile's login has left. Both servers call this one function so they
    return the same rows. max_age=0 reads every login now (Check now).
    Side by side: a cold meter is a `claude -p` each (5.2 s for three in a row
    on a fresh bridge, which the dashboard's boot waited on)."""
    accts = list_accounts()
    if not accts:
        return []

    def row(a: dict) -> tuple:   # with what its thread waited on the CLI (usage.get_usage's outside())
        return {**a, **meter(a["slot"], max_age)}, reports.take_outside()

    with ThreadPoolExecutor(max_workers=len(accts)) as pool:
        rows = list(pool.map(row, accts))
    # This thread waited as long as the longest read. The rest of a row is the bridge's own
    # work and stays in the request's time: on a Mac, a `security` read of the Keychain each.
    reports.waited(max(secs for _, secs in rows))
    return [r for r, _ in rows]


def pick(exclude=(), auto_switch: bool = False,
         model: "str | None" = None, sure: bool = False) -> "int | None":
    """The slot that should take over, or None when nothing has headroom: the
    first login down the Auto-switch order (set_order) with room. The order is
    the user's to set, so a login further down with more left still waits.

    auto_switch picks only among accounts still in Auto-switch: the ones a
    limit may move work onto without asking you. Without it they still come
    first, and the ones kept out follow in their own order.

    model ("fable") also skips an account whose own cap for that model is
    spent, though its shared windows have room: the turn would die there too.
    So does a turn that just died there on it (note_model_out), whatever the
    meter says, or reads at all.

    An account whose meter won't read is a last resort rather than a skip: the
    usage endpoint 429s readily (the Claude CLI polls it too, and reading two
    accounts back-to-back is enough to trip it), and treating "can't tell" as
    "no headroom" used to hide a perfectly healthy login — leaving the session
    parked for a reset it didn't need. Trying it and failing beats waiting.
    Not with sure, for a chat that already waits safely: a login that turns it
    away, or is signed out, leaves it worse off (limits._fire).
    """
    skip = {int(s) for s in exclude}
    unknown = []
    for a in sorted(list_accounts(), key=lambda a: (not a["auto_switch"], a["order"])):
        if a["slot"] in skip or a["disabled"] or (auto_switch and not a["auto_switch"]):
            continue
        if model and _model_out.get((a["slot"], model), 0) > time.time():
            continue
        meter = usage_for(a["slot"])
        used = _used(meter)
        if used is None or sure and not usage.fresh(credentials_path(a["slot"])):
            unknown.append(a["slot"])
        elif used < EXHAUSTED and not (model and _model_used(meter, model) >= EXHAUSTED):
            return a["slot"]
    return unknown[0] if unknown and not sure else None
