"""Tail-slice an assembled transcript ({session, turns, events, next_cursor})
down to the last N event-bearing turns, so a 2608-event session doesn't ship
whole on first open. Applied AFTER assembly, which keeps one implementation for
both sources: a native JSONL is parsed whole, and for a stored chat the events are
stubs (store.transcript_index) whose payloads are read for the kept ones alone.

A long Butler chat broke two more assumptions: 1,300 turns of which 1,220 are its own
check-ins. Three turns were three check-ins that said nothing, so the chat opened on
an empty page (reach, quiet_turns), and every read shipped every turn's prompt, 5 MB
of them (lean_rows). Those two are for a client that asks with `lean`; for any other
the shape is what it was.

The turns list and next_cursor pass through tail_slice untouched: the dashboard's TURNS tab needs them all, while
next_cursor must keep meaning "the live head" so forward polling is unaffected.
summarize() gives each turn the outline that tab draws before its events are
cut, so a turn behind the tail still says what it answered and asked.
first_line() is the one line of an answer that outline shows, and so do the
bell's done line and Rivendell's pings. Stdlib only."""
import hashlib
import json
import re
import threading

from bridge import butler_quiet


def tail_slice(data: dict, tail: int, before: int | None = None) -> dict:
    """Adds has_older / oldest_seq / tail_from; slices only `events`.

    tail:   keep the last N turns that have events (a prompt-only turn costs
            nothing to ship, so it doesn't spend the budget).
    before: consider only events with seq < before — the "load older" page.

    A Butler's card can join a turn long after it, with a seq from after the turns that
    followed (bridge/butler_activity.py), so it goes with its turn, whatever its seq.
    """
    events = data.get("events") or []
    order = {t["id"]: i for i, t in enumerate(data.get("turns") or [])}
    cards = [e for e in events if e.get("type") == "butler_activity"]
    if cards:
        events = [e for e in events if e.get("type") != "butler_activity"]
        shown = min((order.get(e["turn_id"], -1) for e in events if before is not None and e["seq"] >= before),
                    default=len(order))
    considered = [e for e in events if before is None or e["seq"] < before]
    bearing: list = []                     # turn ids with events, transcript order
    seen: set = set()
    for e in considered:
        tid = e.get("turn_id")
        if tid not in seen:
            seen.add(tid)
            bearing.append(tid)
    bearing.sort(key=lambda tid: order.get(tid, -1))
    keep = set(bearing[-tail:]) if tail > 0 else set()
    kept = [e for e in considered if e.get("turn_id") in keep]
    has_older = len(kept) < len(considered)
    first = kept[0] if kept else None
    if cards:
        oldest = min((order.get(tid, -1) for tid in keep), default=-1) if has_older else -1
        mine = [e for e in cards if oldest <= order.get(e["turn_id"], -1) < shown]
        kept = sorted([*kept, *mine], key=lambda e: e["seq"])
    out = dict(data)
    out["events"] = kept
    out["has_older"] = has_older
    out["oldest_seq"] = first["seq"] if first else None
    out["tail_from"] = first["turn_id"] if (first and has_older) else None
    return out


REACH_MAX = 30          # turns that show, in one page going back to a place


def reach(data: dict, tail: int, before: "int | None", upto: "str | None", read) -> "tuple[int, list]":
    """(the `tail` for tail_slice, the ids of the quiet turns it takes in): enough turns that
    `tail` of them show. `upto`: and back to this turn, REACH_MAX at most, so going back to a
    place far up is a page or two and not one read per three turns. Reads the words of the
    check-ins it passes and of no other turn (butler_quiet.says_nothing)."""
    turns = data.get("turns") or []
    order = {t["id"]: i for i, t in enumerate(turns)}
    of: dict = {}
    bearing = set()
    for e in data.get("events") or []:
        of.setdefault(e["turn_id"], []).append(e)
        if e["type"] != "butler_activity" and (before is None or e["seq"] < before):
            bearing.add(e["turn_id"])
    goal = order.get(upto, len(turns))
    shown, quiet, n = 0, [], 0
    for tid in sorted(bearing, key=lambda t: order.get(t, -1), reverse=True):
        if shown >= tail and (order.get(tid, -1) < goal or shown >= REACH_MAX):
            break
        n += 1
        i = order.get(tid, -1)
        if i >= 0 and butler_quiet.says_nothing(turns[i], of[tid], read):
            quiet.append(tid)
        else:
            shown += 1
    return n, quiet


LEAN_BLOCK = 100


def lean_rows(turns: list, rev: "str | None") -> "tuple[list, str]":
    """(the rows a client doesn't have as they are now, the rev that names them all). A rev is
    "<seq of the last turn>.<a digest per LEAN_BLOCK rows>", so it needs no memory here: a poll
    where nothing moved sends no rows, and a turn that ended sends its own block."""
    had = (rev or "").partition(".")[2]
    out, digests = [], []
    for i in range(0, len(turns), LEAN_BLOCK):
        block = turns[i:i + LEAN_BLOCK]
        bare = [{k: v for k, v in t.items() if k not in ("prompt", "prompt_cut")} for t in block]
        digests.append(hashlib.blake2b(json.dumps(bare).encode(), digest_size=6).hexdigest())
        if had[i // LEAN_BLOCK * 12:][:12] != digests[-1]:
            out += block
    return out, f"{turns[-1]['seq'] if turns else -1}.{''.join(digests)}"


def rev_seq(rev: "str | None") -> int:
    """The last turn a client with this rev holds; -1 for none, or a rev that isn't one."""
    head = (rev or "").partition(".")[0]
    return int(head) if head.isdecimal() else -1


_OUTLINED = ("text", "result", "question", "question_answered", "steer", "tool")   # what summarize reads the payload of
_sums: dict = {}                        # chat -> {turn id: (what it was made from, its sum)}
_sums_lock = threading.Lock()
SUMS_KEEP = 16


def outline(session_id: str, data: dict, read) -> dict:
    """summarize() for stubs (store.transcript_index), reading only the turns that changed since
    the chat's last outline. A turn's outline is made from its events and whether it is a
    check-in; events are only ever added, so their seqs say whether it still holds."""
    turns, of = data.get("turns") or [], {}
    for e in data.get("events") or []:
        of.setdefault(e["turn_id"], []).append(e)
    quiet = butler_quiet.follow_ids({"sent_by": None, "prompt": "", **t} for t in turns)
    keys = {t["id"]: (t["id"] in quiet, tuple(e["seq"] for e in of.get(t["id"], ()))) for t in turns}
    with _sums_lock:
        had = _sums.get(session_id) or {}
    stale = [e for tid, k in keys.items() if (had.get(tid) or (None,))[0] != k for e in of.get(tid, ())]
    whole = read([e["seq"] for e in stale if e["type"] in _OUTLINED])
    fresh = summarize({"turns": turns, "events": [whole.get(e["seq"], e) for e in stale]})["turns"]
    now = {t["id"]: had[t["id"]] if (had.get(t["id"]) or (None,))[0] == keys[t["id"]] else (keys[t["id"]], t["sum"])
           for t in fresh}
    with _sums_lock:
        _sums.pop(session_id, None)
        _sums[session_id] = now
        while len(_sums) > SUMS_KEEP:
            _sums.pop(next(iter(_sums)))
    return {**data, "turns": [{**t, "sum": now[t["id"]][1]} for t in turns]}


ANSWER_MAX = 240

_MARKER = re.compile(r">\s*\[!(?:note|tip|important|warning|caution)\]", re.I)


def first_line(text: str) -> str:
    """An answer's first line that says something, for the places that show one
    line of it. A callout box it opens with (`> [!IMPORTANT]`: what only you can
    do) isn't the answer, so the line under the box is; a reply that is only the
    box gives its first item."""
    lines = (text or "").strip().splitlines()
    if lines and _MARKER.fullmatch(lines[0].strip()):
        end = next((i for i, ln in enumerate(lines) if not ln.lstrip().startswith(">")), len(lines))
        lines = lines[end:] + [re.sub(r"^>\s*(?:[-*+]\s+)?", "", ln.strip()) for ln in lines[1:end]]
    return next((ln.strip() for ln in lines if ln.strip()), "")


def todo(text: str) -> str:
    """The to-do box an answer opens with (`> [!IMPORTANT]`) as one line: its first item and
    how many more, or "" without one. first_line skips the box; a ticket's finished turn
    shows it instead (runner.notify_turn_done), since nobody reads a ticket session."""
    lines = (text or "").strip().splitlines()
    if not lines or not re.fullmatch(r">\s*\[!important\]", lines[0].strip(), re.I):
        return ""
    box = [ln.strip() for ln in lines[1:]]
    box = box[:next((i for i, ln in enumerate(box) if not ln.startswith(">")), len(box))]
    items = [m[1] for ln in box if (m := re.match(r">\s*[-*+]\s+(.+)", ln))] \
        or [x for x in (re.sub(r"^>\s*", "", ln) for ln in box) if x][:1]
    return (items[0] + (f" (+{len(items) - 1} more)" if len(items) > 1 else "")) if items else ""


def summarize(data: dict) -> dict:
    """Gives every turn a `sum`: the outline the TURNS tab draws for it whether or
    not its events are on the client — the first line of its last result that
    said something, its tool count, its asks (with the label you picked or the
    note you wrote) and steers in order, and when its last event landed (a killed
    turn has no elapsed of its own). Run on the assembled transcript before
    tail_slice drops the older events, so it costs one pass over what is already
    in memory. A steer is named by its index among its turn's events, which is
    how the client anchors it (lib/checkpoints steerKey) — counted, as RunStream
    counts them, without AskUserQuestion's own tool row. A turn with no result
    (a native session's: transcript_jsonl emits prose only) answers with its
    last prose.

    Turns are copied, not mutated; events pass through as they are."""
    turns = [dict(t) for t in data.get("turns") or []]
    sums = {t["id"]: {"answer": "", "tools": 0, "marks": [], "ended": None} for t in turns}
    index: dict = {}                    # turn id -> events of it seen so far
    quiet = butler_quiet.follow_ids({"sent_by": None, "prompt": "", **t} for t in turns)
    asks: dict = {}                     # request id -> its question mark
    prose: dict = {}                    # turn id -> first line of its last text
    for e in data.get("events") or []:
        tid = e.get("turn_id")
        s = sums.get(tid)
        if s is None:
            continue
        kind = e.get("type")
        if kind == "tool" and e.get("name") == "AskUserQuestion":
            continue                    # the question card draws it; RunStream drops the row
        i = index.get(tid, 0)
        index[tid] = i + 1
        if e.get("at") is not None and kind != "butler_activity":    # one can join a turn that is over
            s["ended"] = e["at"]
        if kind == "tool":
            s["tools"] += 1
        elif kind in ("result", "text"):
            said = str(e.get(kind) or "")
            line = first_line(butler_quiet.strip(said) if tid in quiet else said)
            if line and kind == "result":
                s["answer"] = line[:ANSWER_MAX]
            elif line:
                prose[tid] = line[:ANSWER_MAX]
        elif kind == "question":
            q = (e.get("questions") or [{}])[0]
            mark = {"kind": "question", "id": e.get("request_id"),
                    "label": q.get("header") or (q.get("question") or "")[:80] or "question",
                    "pick": None, "note": None}
            asks[e.get("request_id")] = mark
            s["marks"].append(mark)
        elif kind == "question_answered":
            mark = asks.get(e.get("request_id"))
            first = (e.get("answers") or [{}])[0]
            if mark is not None:
                mark["pick"] = (first.get("labels") or [None])[0]
                mark["note"] = first.get("notes") or None
        elif kind == "steer":
            s["marks"].append({"kind": "steer", "i": i, "label": e.get("text") or ""})
    for t in turns:
        t["sum"] = sums[t["id"]]
        t["sum"]["answer"] = t["sum"]["answer"] or prose.get(t["id"], "")
    return {**data, "turns": turns}
