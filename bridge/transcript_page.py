"""Tail-slice an assembled transcript ({session, turns, events, next_cursor})
down to the last N event-bearing turns, so a 2608-event session doesn't ship
whole on first open. Applied AFTER assembly (store or native JSONL — 37ms for
the worst session, so re-querying isn't worth plumbing SQL for), which keeps
one implementation for both sources.

The turns list and next_cursor pass through untouched: turns are cheap (max
observed 34 rows) and the dashboard's TURNS tab needs them all, while
next_cursor must keep meaning "the live head" so forward polling is unaffected.
summarize() gives each turn the outline that tab draws before its events are
cut, so a turn behind the tail still says what it answered and asked.
first_line() is the one line of an answer that outline shows, and so do the
bell's done line and Rivendell's pings. Stdlib only."""
import re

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
