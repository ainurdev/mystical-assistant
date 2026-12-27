"""The bar above a question: what happened, the question in simple words, and what
each pick changes, for someone who remembers nothing about the session.

The session that asks writes it. A model call per question was the other way: it
costs and delays every ask, and only the asker knows how it got there.
AskUserQuestion is Claude Code's own tool with a fixed schema, so the text can't
have a field of its own: it travels as marked lines on top of the `question` string
(NOTE teaches them), and lift() takes them out once, where questions come in (the
runner, the gateway's ask_user, a saved transcript). From there on `question` is the
plain question and `short` its bar, so nothing that reads a question (butler._same,
taskcheck, the pings) sees a marker. Answers are matched on the header and position,
never on the raw string, so nothing has to be put back.

Stdlib only: transcript_jsonl imports it."""

import re

NOTE = (
    "When you ask the user with your question tool, each `question` text starts with three marked lines, then a "
    "blank line, then the question as you'd write it anyway. The user runs many sessions and has forgotten this one, "
    "so write these lines for a friend who has never seen the project: they alone must be enough to understand what you "
    "are asking. Everyday words, short sentences, about 50 words over the three lines, in the user's language with the "
    "markers kept in English. Leave out every name only the project uses (services, files, versions, clusters, indexes, "
    "metrics, item numbers) and every technical term, and say what the thing does or what the user would notice: not "
    "\"recall@10 on the golden set fell to 0.88\" but \"search now misses a few more right answers\". Before you send "
    "it, replace any word that friend would have to ask about. [What happened] is what led to the question. [In short] "
    "is one full question that makes sense on its own, never \"Should it…\". [What changes] is what each pick leads "
    "to. Each question on a card gets its own three lines. For example:\n"
    "[What happened] The app saves every photo twice, so the disk is almost full.\n"
    "[In short] Should I delete the second copy of each photo?\n"
    "[What changes] Deleting frees half the disk but can't be undone. Keeping them means buying more space this month.\n"
    "\n"
    "Duplicate blobs in media/ take 212 GB. Should I run the dedupe job now?")

_KEYS = {"what happened": "happened", "in short": "question", "what changes": "changes"}
_MARK = re.compile(r"\*{0,2}\[(what happened|in short|what changes)\]:?\*{0,2}:?[ \t]*", re.I)
_BLANK = re.compile(r"\n[ \t]*\n")


def _split(text: str) -> "tuple[dict, str]":
    """The marked parts on top of `text`, and what is under them. A part runs to the next
    marker, the last one to the first blank line (or its own line's end, when there is
    none). A marker written a second time is the question talking about it."""
    text = text.strip()
    marks: list = []
    for m in _MARK.finditer(text):
        if (not marks and m.start()) or m[1].lower() in [x[1].lower() for x in marks]:
            break
        marks.append(m)
    if not marks:
        return {}, text
    last = text[marks[-1].end():]
    end = _BLANK.search(last) or re.search(r"(?<=\S)[ \t]*\n", last)
    at = marks[-1].end() + (end.start() if end else len(last))
    short = {}
    for m, stop in zip(marks, [*(x.start() for x in marks[1:]), at]):
        words = " ".join(text[m.end():stop].split())
        if words.count("**") % 2:       # the whole line was bold: its opening ** went with the marker
            words = words.removesuffix("**")
        if words:
            short[_KEYS[m[1].lower()]] = words
    return short, text[at:].strip()


def lift(questions):
    """`questions` with each one's marked lines moved into `short`. A question without
    a simple question in them stays exactly as written, so no words are lost."""
    if not isinstance(questions, list):
        return questions
    out = []
    for q in questions:
        if isinstance(q, dict) and isinstance(q.get("question"), str):
            short, rest = _split(q["question"])
            if short.get("question"):
                q = {**q, "question": rest or short["question"], "short": short}
        out.append(q)
    return out


def plain(q: dict) -> str:
    """The question with its bar as short lines above it, where nothing can fold (Telegram)."""
    short = q.get("short") if isinstance(q.get("short"), dict) else {}
    rows = [f"{label}: {short[k]}" for k, label in
            (("happened", "What happened"), ("question", "The question"), ("changes", "What changes")) if short.get(k)]
    return "\n".join([*rows, *([""] if rows else []), q.get("question") or ""])
