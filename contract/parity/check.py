"""Holds parity.json, the one list of what each surface can do, against the source.

    python3 -B contract/parity/check.py [a checkout, default this one]            check
    python3 -B contract/parity/check.py [a checkout] --gaps [word ...]            what a phone lacks
    python3 -B contract/parity/check.py [a checkout] --routes                     what was found, and whose it is

It fails on a desktop route, run event or card kind that no capability names, on one that is
named and gone, on an entry that is missing, double or says too little, and on a phone slice that
the app uses while its entries still say it doesn't. README.md has what it can't see.

It only reads files: nothing of the bridge is imported or run, no Git, no network.

What it finds is a floor. Routes are comparisons of `path` with a string, and `op` or `action` below
them, in the desktop's server and the modules it hands a path to. A new way to write a route is
missed, so `at_least` in parity.json stops a change of style from emptying the list unnoticed.
"""

import ast
import glob
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
DOMAINS = {"CORE": 18, "SEC": 9, "SES": 24, "AGT": 15, "TOOL": 13, "FLOW": 13, "BUT": 13, "AUTO": 13, "GIT": 7, "PROJ": 11,
           "VIS": 11, "TEAM": 9, "NODE": 12, "DASH": 16, "DESK": 14, "TGM": 10, "REL": 17}    # the study's 225; more may follow
SURFACES = ("dashboard", "miniapp", "bot", "phone")
STATES = ("works", "reduced", "missing", "na")
LEVELS = ("source", "check", "emulator", "device")
FIELDS = {"id", "name", "phase", *SURFACES, "iphone", "needs", "proof", "source", "test", "routes", "events", "cards"}
NEEDS = ("app", "desktop", "native")
TAILS = {"what", "after"}                      # the rest of a path, cut off by the server
OPS = TAILS | {"op", "action", "act", "a"}     # and a word in the body
SENDS = {"add", "_add", "emit", "_journal"}


def read(root, rel):
    with open(os.path.join(root, rel), encoding="utf-8") as f:
        return f.read()


def strings(node):
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return [node.value]
    if isinstance(node, (ast.Tuple, ast.List, ast.Set)):
        return [s for e in node.elts for s in strings(e)]
    return []


def name(node):
    return getattr(node, "id", "") or getattr(node, "attr", "")


# ---- routes

def patterns(test):
    """The paths an `if` lets in: "x" for path == "x", "x*" for a prefix, "x*y" for both ends."""
    if isinstance(test, ast.BoolOp):
        parts = [patterns(v) for v in test.values]
        if isinstance(test.op, ast.Or):
            return {p for ps in parts for p in ps}
        heads = {p[:-1] for ps in parts for p in ps if p.endswith("*") and p != "*"}
        tails = {p[1:] for ps in parts for p in ps if p.startswith("*") and p != "*"}
        return {h + "*" + t for h in heads for t in tails} or {p for ps in parts for p in ps if not p.startswith("*")}
    if isinstance(test, ast.Compare) and name(test.left) == "path" and isinstance(test.ops[0], (ast.Eq, ast.In, ast.NotIn)):
        return set(strings(test.comparators[0]))
    if isinstance(test, ast.Call) and isinstance(test.func, ast.Attribute) and name(test.func.value) == "path" and test.args:
        if test.func.attr == "startswith":
            return {s + "*" for s in strings(test.args[0])}
        if test.func.attr == "endswith":
            return {"*" + s for s in strings(test.args[0])}
    return set()


class Source:
    def __init__(self, root):
        self.root, self.trees = root, {}

    def functions(self, rel):
        if rel not in self.trees:
            full = os.path.join(self.root, rel)
            tree = ast.parse(read(self.root, rel)) if os.path.isfile(full) else ast.Module([], [])
            self.trees[rel] = {n.name: n for n in ast.walk(tree) if isinstance(n, ast.FunctionDef)}
        return self.trees[rel]

    def called(self, node, rel, taking):
        """The bridge's own functions that `node` hands one of the names in `taking`: (file, function)."""
        for n in ast.walk(node):
            if isinstance(n, ast.Call) and any(name(x) in taking for a in n.args for x in (a.values if isinstance(a, ast.BoolOp) else [a])):
                home = name(n.func.value) if isinstance(n.func, ast.Attribute) else ""
                there = rel if home in ("", "self") else f"bridge/{home}.py"
                if name(n.func) in self.functions(there):
                    yield there, self.functions(there)[name(n.func)]


def ops(src, body, rel, method, deep=2):
    """What is asked for by name below one route: `op == "x"`, `acts = {"x": …}`, also in the
    functions it hands the body or the path to."""
    out, names, todo = set(), OPS if method == "POST" else TAILS, [body]
    while todo:
        n = todo.pop()
        if isinstance(n, ast.BoolOp) and any(isinstance(v, ast.Compare) and name(v.left) == "method" and strings(v.comparators[0]) != [method] for v in n.values):
            continue                            # `method == "POST" and after == "x"` below a GET
        if isinstance(n, ast.Compare) and name(n.left) in names and isinstance(n.ops[0], (ast.Eq, ast.In)):
            out |= set(strings(n.comparators[0]))
        if method == "POST" and isinstance(n, ast.Assign) and name(n.targets[0]) == "acts" and isinstance(n.value, ast.Dict):
            out |= {s for k in n.value.keys for s in strings(k)}
        todo += ast.iter_child_nodes(n)
    if deep:
        for there, f in src.called(body, rel, {"body", "path"}):
            out |= ops(src, f, there, method, deep - 1)
    return out


def routes(root):
    """Every route of the desktop's own server and of the table both web apps share, as "GET git",
    "POST sessions/*/goal", or "POST nodes#pair" for what one route does by name."""
    src, found, handed = Source(root), set(), set()
    dash, multi = "bridge/dashboard/server.py", "bridge/multi_api.py"
    todo = [(dash, f, "/local/") for f in src.functions(dash).values()] + [(multi, f, "") for f in src.functions(multi).values()]
    for rel, fn in [(r, f) for f in src.functions(multi).values() for r, f in src.called(f, multi, {"path"}) if r != multi]:
        todo.append((rel, fn, ""))
    for rel, fn, prefix in todo:
        method = "GET" if "get" in fn.name.lower() else "POST" if re.search("post|api", fn.name.lower()) or rel != dash else ""
        if not method:
            continue
        for n in ast.walk(fn):
            if not isinstance(n, ast.If):
                continue
            got = {p[len(prefix):] for p in patterns(n.test) if p.startswith(prefix)} - {"", "*"}
            below = ast.Module(n.body, [])
            for p in (p for p in got if not p.startswith("*")):
                found.add(f"{method} {p}")
                if p.endswith("/*") and p[:-2] in got:
                    continue                   # `path == "x" or path.startswith("x/")`: the names go with x
                if rel != dash and p.endswith("*") and (to := [r for r, _ in src.called(below, rel, {"path"})]):
                    handed.add(f"{method} {p}")
                    if p != "butler/*" and any(r != rel for r in to):
                        continue               # its paths are read in the module that gets them
                found |= {f"{method} {p}#{o}" for o in ops(src, below, rel, method) if o}
    # A prefix that only hands on says nothing beside the paths found below it.
    return {r for r in found if not (r in handed and any(o != r and o.startswith(r[:-1]) for o in found))}


# ---- events and cards

def events(root):
    """The types a turn can send: literals handed to a job in bridge/, and all the dashboard draws."""
    out = set()
    for full in glob.glob(os.path.join(root, "bridge", "*.py")):
        for n in ast.walk(ast.parse(read(root, os.path.relpath(full, root)))):
            if isinstance(n, ast.Call) and name(n.func) in SENDS:
                for d in (a for a in n.args if isinstance(a, ast.Dict)):
                    out |= {s for k, v in zip(d.keys, d.values) if k is not None and strings(k) == ["type"] for s in strings(v)}
    web = "bridge/dashboard/web/src/"
    api = read(root, web + "api.ts")
    union = re.search(r"export type RunEvent =(.*?);\s*\nexport ", api, re.S)
    text = union[1] if union else ""
    files = re.findall(r"^\s*\| import\(\"\./([\w/]+)\"\)", text, re.M)
    files += [m[1] for n in re.findall(r"^\s*\| (\w+)$", text, re.M) if (m := re.search(rf"import [^;]*\b{n}\b[^;]*? from \"\./([\w/]+)\"", api))]
    out |= set(re.findall(r"\btype: \"(\w+)\"", text))
    return out | {t for f in files for t in re.findall(r"^(?:(?:export )?type \w+ = \{|) *type: \"(\w+)\";", read(root, web + f + ".ts"), re.M)}


def cards(root):
    """The kinds of card a job can hold open."""
    out = set()
    for full in glob.glob(os.path.join(root, "bridge", "*.py")):
        for n in ast.walk(ast.parse(read(root, os.path.relpath(full, root)))):
            if isinstance(n, ast.Dict):
                has = {strings(k)[0]: v for k, v in zip(n.keys, n.values) if k is not None and strings(k)}
                if "kind" in has and "request_id" in has:
                    out |= set(strings(has["kind"]))
            if isinstance(n, ast.Call) and name(n.func) == "_show_card" and len(n.args) > 2 and isinstance(n.args[2], ast.Dict):
                out |= {s for k, v in zip(n.args[2].keys, n.args[2].values) if k is not None and strings(k) == ["kind"] for s in strings(v)}
            if isinstance(n, ast.Call) and name(n.func) == "card_of_kind" and len(n.args) > 2:
                out |= set(strings(n.args[2]))
    return out


# ---- the phone's side

def stored(e, events):
    """Whether this is an event as a chat keeps it (StoredEvent in shared/node/wire.ts), of a kind the desktop sends."""
    return (isinstance(e, dict) and isinstance(e.get("type"), str) and e["type"] in events and type(e.get("seq")) is int
            and bool(e.get("turn_id")) and isinstance(e["turn_id"], str) and type(e.get("at")) in (int, float))


def recorded(root, book, events):
    """What contract/ holds for the client, out of routes.json and every answers.json: what the
    desktop answered at all, and what it answered with a yes. A 404 may be a route made up
    to be one, and a 403 comes before the desktop has looked whether there is such a route.
    A file is {"answers": […]} or the list itself. One that asked a single route over and over may leave
    the path out of its rows: parity.json names that route under `one_route`. An entry with a name
    and a body alone was seen on the desktop, not asked of it; so was one event that a chat
    kept, when words such as "a chat from its end" stand for its path and it has no status. Then: what can't be read, and how many were seen."""
    out, yes, bad, one, seen = set(), set(), [], book.get("one_route", {}), 0
    for full in glob.glob(os.path.join(root, "contract", "**", "*.json"), recursive=True):
        base = os.path.basename(full)
        if base not in ("routes.json", "answers.json"):
            continue
        rel, key = os.path.relpath(full, root), "routes" if base == "routes.json" else "answers"
        try:
            got = json.loads(read(root, rel))
        except ValueError as e:
            bad.append(f"{rel}: not JSON ({e})")
            continue
        got = got.get(key) if isinstance(got, dict) else got if key == "answers" else None
        if not isinstance(got, list) or not got:
            bad.append(f"{rel}: no list of {key} in it")
            continue
        for n, r in enumerate(got):
            if isinstance(r, dict) and set(r) == {"name", "body"} and rel not in one:
                seen += 1
                continue
            if isinstance(r, dict) and "path" not in r and rel in one:
                method, path = one[rel].split(" ", 1)
                r = {**r, "method": method, "path": path}
            if not isinstance(r, dict) or not isinstance(r.get("path"), str):
                bad.append(f"{rel}: entry {n} names no path. If all of the file asks one route, name it under `one_route` in parity.json")
                continue
            words = re.fullmatch(r"[^/?#\s]+( [^/?#\s]+)+", r["path"])
            if key == "answers" and words and set(r) == {"name", "level", "method", "path", "body"} and r["method"] == "GET" and stored(r["body"], events):
                seen += 1
                continue
            if key == "answers" and not isinstance(r.get("status"), int) and r["path"]:
                bad.append(f"{rel}: entry {n} has no status" + (", and what it holds is no event that a chat kept" if words else ""))
                continue
            path = r["path"].split("/node/api/")[-1].split("?")[0]
            if not path:
                continue                       # an answer of the client's own, that asked nothing
            ask, status = f"{r.get('method', 'GET')} {re.sub(r'{[a-z]+}', '*', path)}", r.get("status")
            if status not in (403, 404):
                out.add(ask)
            if status is not None and status < 300:
                yes.add(ask)
    return out, yes, bad, seen


def same(route, asked):
    """Whether a request that contract/ holds is this route."""
    m, p = route.split("#")[0].split(" ", 1)
    am, ap = asked.split(" ", 1)
    return m == am and (p == ap or re.fullmatch(re.escape(p).replace(r"\*", ".+"), ap) is not None)


def wired(root, screens):
    """Whether a part of the app outside `screens` imports it. Being in the tree isn't being used."""
    own = os.path.join(root, screens)
    for full in glob.glob(os.path.join(root, "mobile", "src", "**", "*.ts*"), recursive=True):
        if full.startswith(own + os.sep) or ".check." in full or not os.path.isdir(own):
            continue
        for rel in re.findall(r"^(?:import|export)\b[^;]*?from \"(\.[^\"]+)\"", read(root, os.path.relpath(full, root)), re.M):
            to = os.path.normpath(os.path.join(os.path.dirname(full), rel))
            if to == own or to.startswith(own + os.sep):
                return True
    return False


# ---- the check

def split(said):
    state, _, why = said.partition(": ")
    return state, why


def on(book, row, system):
    """What a person has on "android" or "iphone": (state, reason, how it was shown). A system the app
    was never built for has nothing yet, whatever the shared code can do."""
    state, why = split(row.get(system) or row["phone"])
    level = row.get("proof", {}).get("level", "source")
    at = book["systems"][system]
    if state in ("works", "reduced") and not at["built"]:
        return "missing", f"{at['why']} In the shared code: {state}.", "source"
    return state, why, LEVELS[min(LEVELS.index(level), LEVELS.index(at["shown"]))]


def problems(root, book):
    bad, rows, app = [], book["capabilities"], os.path.isdir(os.path.join(root, "mobile"))
    ids = [r.get("id", "?") for r in rows]
    bad += [f"{i}: listed twice" for i in sorted({i for i in ids if ids.count(i) > 1})]
    bad += [f"{d}-{n:02}: no entry" for d, most in DOMAINS.items() for n in range(1, most + 1) if f"{d}-{n:02}" not in ids]
    bad += [f"{i}: not an ID of a known group" for i in ids if not re.fullmatch(r"(%s)-\d{2,3}" % "|".join(DOMAINS), i)]
    owner = {}
    for r in rows:
        i = r.get("id", "?")
        if lacks := [k for k in ("name", "phase", *SURFACES, "source") if not r.get(k)]:
            bad.append(f"{i}: no {', '.join(lacks)}")
            continue
        bad += [f"{i}: unknown field {k}" for k in sorted(set(r) - FIELDS)]
        for s in (*SURFACES, *(["iphone"] if "iphone" in r else [])):
            state, why = split(r[s])
            if state not in STATES:
                bad.append(f"{i}: {s} is {state!r}, not one of {', '.join(STATES)}")
            elif not why and (state in ("reduced", "na") or state == "missing" and s in ("phone", "iphone")):
                bad.append(f"{i}: {s} is {state} without a reason")
        state, need, proof = split(r["phone"])[0], r.get("needs", ""), r.get("proof", {})
        slice_ = need[6:] if need.startswith("slice:") else ""
        if state in ("missing", "reduced") and not (need in NEEDS or slice_ in book["slices"]):
            bad.append(f"{i}: the phone lacks something, and `needs` says {need or 'nothing'}, not a slice or one of {', '.join(NEEDS)}")
        if state in ("works", "na") and need:
            bad.append(f"{i}: `needs` on something the phone doesn't lack")
        if state in ("works", "reduced"):
            if proof.get("level") not in LEVELS or not proof.get("at"):
                bad.append(f"{i}: the phone has it, but `proof` has no level or place")
            elif app:
                files = [proof["at"], *([proof["check"].split(" :: ")[0]] if proof.get("check") else [])]
                bad += [f"{i}: {f} isn't there" for f in files if not os.path.exists(os.path.join(root, f))]
                f, _, title = proof.get("check", "").partition(" :: ")
                if title and os.path.exists(os.path.join(root, f)) and title not in read(root, f):
                    bad.append(f"{i}: {f} has no {title!r}")
            if proof.get("level") in ("check", "emulator") and not proof.get("check"):
                bad.append(f"{i}: shown by a {proof['level']}, but which one isn't named")
            if proof.get("level") == "device" and not any(s["shown"] == "device" for s in book["systems"].values()):
                bad.append(f"{i}: shown on a device, and no system says it ran on one")
        elif proof:
            bad.append(f"{i}: `proof` for something the phone doesn't have")
        if slice_ in book["slices"] and state in ("missing", "reduced") and wired(root, book["slices"][slice_]["screens"]):
            bad.append(f"{i}: the app uses {book['slices'][slice_]['screens']} now. Say what the phone has, or what else it needs")
        bad += [f"{i}: {f} isn't there" for f in [*r["source"], *([r["test"]] if r.get("test") else [])] if not os.path.exists(os.path.join(root, f))]
        for kind in ("routes", "events", "cards"):
            for x in r.get(kind, []):
                if (kind, x) in owner:
                    bad.append(f"{kind[:-1]} {x}: under {owner[kind, x]} and {i}")
                owner[kind, x] = i

    there = {"routes": routes(root), "events": events(root) - set(book["not_sent"]), "cards": cards(root)}
    for kind, least in book["at_least"].items():
        if len(there[kind]) < least:
            bad.append(f"only {len(there[kind])} {kind} found, {least} expected: the source is written another way now, so mend this check first")
    for kind, got in there.items():
        named = {x for k, x in owner if k == kind}
        later = set(book.get("coming", {}).get(kind, []))
        bad += [f"{kind[:-1]} {x}: on the desktop, under no capability" for x in sorted(got - named)]
        bad += [f"{kind[:-1]} {x}: under {owner[kind, x]}, and not on the desktop" for x in sorted(named - got - later)]

    held, yes, unread, seen = recorded(root, book, there["events"])
    bad += unread
    bad += [f"contract/ asks {a}, which the desktop doesn't have" for a in sorted(held) if not any(same(r, a) for r in there["routes"])]
    known = re.search(r"const KNOWN = new Set\(\[(.*?)\]\)", read(root, "shared/node/wire.ts"), re.S)
    typed = set(re.findall(r"\"(\w+)\"", known[1])) if known else set()
    if not typed:
        bad.append("shared/node/wire.ts: no list of known events found, so mend this check first")
    bad += [f"event {e}: known to the phone, and the desktop doesn't send it" for e in sorted(typed - there["events"])]
    return bad, there, typed, yes, seen


def main(argv):
    flags = [a for a in argv if a.startswith("--")]
    rest = [a for a in argv if not a.startswith("--")]
    root = os.path.abspath(rest.pop(0)) if rest and os.path.isdir(rest[0]) else os.path.dirname(os.path.dirname(HERE))
    with open(os.path.join(HERE, "parity.json"), encoding="utf-8") as f:
        book = json.load(f)
    rows = book["capabilities"]
    if "--routes" in flags:
        whose = {x: r["id"] for r in rows for x in r.get("routes", [])}
        print("\n".join(f"{whose.get(x, '-'):8} {x}" for x in sorted(routes(root))))
        return 0
    if "--gaps" in flags:
        for r in rows:
            state, why, _ = on(book, r, "android")
            line = f"{r['id']:8} {state:8} phase {r['phase']}  {r.get('needs', ''):18} {r['name']}. {why}"
            if state in ("missing", "reduced") and all(w.lower() in line.lower() for w in rest):
                print(line)
        return 0
    bad, there, typed, yes, seen = problems(root, book)
    print(f"{len(rows)} capabilities, {len(there['routes'])} routes, {len(there['events'])} events, {len(there['cards'])} card kinds in {root}")
    if not bad:
        for s in ("dashboard", "miniapp", "bot", "android", "iphone"):
            got = [(on(book, r, s) if s in book["systems"] else split(r[s])) for r in rows]
            print(f"  {s:9} " + ", ".join(f"{sum(g[0] == st for g in got)} {st}" for st in STATES)
                  + (f"; shown by: " + ", ".join(f"{sum(g[0] in STATES[:2] and g[2] == lv for g in got)} {lv}" for lv in LEVELS) if s in book["systems"] else ""))
        rows_of = os.path.join(root, "shared/eventRows/read.ts")
        drawn = set(re.findall(r"\w+", read(root, "shared/eventRows/read.ts"))) if os.path.isfile(rows_of) else set()
        print(f"  only its name on the phone: {', '.join(sorted(there['events'] - typed - drawn)) or 'no event'}")
        have = {r for r in there["routes"] if any(same(r, a) for a in yes)}
        if came := set(book.get("coming", {}).get("routes", [])) & there["routes"]:
            print(f"  here now, so take them out of `coming`: {', '.join(sorted(came))}")
        print(f"  {len(have)} of the routes have a recorded yes in contract/, beside {seen} things seen there that no route was asked for")
        bare = [r["id"] for r in rows if split(r["phone"])[0] in ("works", "reduced") and r.get("routes") and not have & set(r["routes"])]
        print(f"  on the phone, with no recorded yes for a route of their own: {', '.join(bare) or 'none'}")
        if not os.path.isdir(os.path.join(root, "mobile")):
            print("  NOT CHECKED: no mobile/ in this tree, so nothing that is said of the app was looked at")
    for b in bad:
        print("FAIL " + b)
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
