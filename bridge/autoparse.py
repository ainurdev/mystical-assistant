"""One sentence into an automation's settings: the dashboard's "Set it up ↵".

You write what should run the way you'd tell a person ("Every weekday at 9, look at yesterday's
commits and tell me what to start with. Don't change anything.") and get back a draft: when, the
project, what it may do, where its runs go, a model if you named one, a name, and the prompt. Nothing
is saved here; the dashboard shows the draft as a preview of editable tokens and you press Create.

Rules first. The common phrasings (every weekday at 9, every 2 hours, daily at 02:00, three times
a day between 9 and 18, tomorrow at 10, when src/ changes, on /standup) are a few regexes, free and
instant, and a sentence they read costs nothing. Only a sentence in which they found no time at all
goes to a model: one haiku one-shot (runner.run_blocking, tagged like every internal one-shot so it
never shows up as a chat), the way titles and commit messages are written. It sits behind its own
AI switch, AUTO SETUP (aifeatures "autosetup"), on by default as it only runs on a press. What the
model says is put through automations' own trigger check, so it can't hand back a trigger the form
couldn't make. Off, failed or unsure, the draft is what the rules got, and `unparsed` says, in a
sentence each, what they couldn't read, so the preview can ask for it instead of guessing.

Why not the model every time: it costs ~33k tokens a press and two to ten seconds, and for "every
day at 9" it adds nothing. Why not rules only: "the first Monday after payday" is a sentence someone
will write, and a model gets nearer than a regex does.

What the rules deliberately don't do: cron syntax, time zones (this machine's clock is the only
clock automations know), "every other week", or anything a trigger kind can't hold. Those land in
`unparsed`. Stdlib only.
"""

import json
import re
import sys
import time

_NUM = {"a": 1, "an": 1, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8,
        "nine": 9, "ten": 10, "eleven": 11, "twelve": 12, "fifteen": 15, "twenty": 20, "thirty": 30, "once": 1,
        "twice": 2, "half an": 0.5, "half a": 0.5}
_DAYS = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")
_DAY_RE = r"(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?s?"
_TIME_RE = r"(?:noon|midday|midnight|\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.)?|\d{1,2}h\d{2})"
_UNIT = {"m": 1, "min": 1, "mins": 1, "minute": 1, "minutes": 1, "h": 60, "hr": 60, "hrs": 60, "hour": 60, "hours": 60,
         "d": 1440, "day": 1440, "days": 1440, "week": 10080, "weeks": 10080}


def _num(word: str) -> "float | None":
    w = word.strip().lower()
    if re.fullmatch(r"\d+(?:\.\d+)?", w):
        return float(w)
    return _NUM.get(w)


def _day_index(word: str) -> int:
    w = word.lower()
    return next(i for i, d in enumerate(_DAYS) if d.startswith(w[:3]))


def clock(raw: str, part: str = "") -> "str | None":
    """'9', '9am', '21:30', 'noon', '2 p.m.' as HH:MM. `part` (morning, evening, night...) moves a bare
    hour to the half of the day it names: 'every night at 11' is 23:00."""
    w = raw.strip().lower().replace(".", "")
    if w in ("noon", "midday"):
        return "12:00"
    if w == "midnight":
        return "00:00"
    m = re.fullmatch(r"(\d{1,2})(?:[:h](\d{2}))?\s*(am|pm)?", w)
    if not m:
        return None
    h, mins, half = int(m.group(1)), int(m.group(2) or 0), m.group(3)
    if h > 23 or mins > 59 or (half and not 1 <= h <= 12):
        return None
    if half == "pm" and h < 12:
        h += 12
    elif half == "am" and h == 12:
        h = 0
    elif not half and not m.group(2) and h < 12 and part in ("afternoon", "evening", "night", "tonight") and not (part == "night" and h < 5):
        h += 12
    return f"{h:02d}:{mins:02d}"


def _times(text: str) -> list:
    """Every 'at <time>' in the text, as (HH:MM, span)."""
    part = next((p for p in ("morning", "afternoon", "evening", "tonight", "night") if re.search(rf"\b{p}\b", text)), "")
    out = []
    for m in re.finditer(rf"\b(?:at|@)\s+({_TIME_RE})(?![\w:])", text):
        hhmm = clock(m.group(1), part)
        if hhmm:
            out.append((hhmm, m.span()))
    return out


def _weekdays(text: str) -> "tuple[list | None, tuple | None]":
    """Which days of the week the sentence keeps to, 0 is Monday. None: it didn't say."""
    m = re.search(r"\b(?:every|each|on)?\s*(?:week ?days?|working days?|work ?days?|business days?|monday\s*(?:to|through|thru|-)\s*friday)(?:\s+(?:mornings?|evenings?|nights?|afternoons?))?\b", text)
    if m:
        return [0, 1, 2, 3, 4], m.span()
    m = re.search(r"\b(?:every|on)?\s*weekends?(?:\s+(?:mornings?|evenings?|nights?|afternoons?))?\b", text)
    if m:
        return [5, 6], m.span()
    m = re.search(rf"\b(?:every|each|on)\s+({_DAY_RE}(?:\s*(?:,|and|&|or)\s*{_DAY_RE})*)(?:\s+(?:mornings?|evenings?|nights?|afternoons?))?\b", text)
    if m:
        days = sorted({_day_index(d) for d in re.findall(_DAY_RE, m.group(1))})
        return days, m.span()
    return None, None


def _path_of(raw: str) -> str:
    return raw.strip().strip("`'\"").rstrip(".,;:!?)")


def when(text: str, now: "float | None" = None) -> "tuple[dict | None, list, list]":
    """(trigger or None, spans the trigger was read from, what it couldn't read). Lowercase text in."""
    now = now or time.time()
    notes: list = []
    # A bot command: "on /standup", "when I send /notes".
    m = re.search(r"\b(?:on|when\s+i\s+(?:send|type|write)|whenever\s+i\s+(?:send|type|write)|if\s+i\s+send|with)\s+/([a-z0-9_]{1,32})\b", text) \
        or re.search(r"(?:^|\s)/([a-z0-9_]{1,32})\b(?=\s+(?:on telegram|in telegram|to the bot))", text)
    if m:
        return {"kind": "telegram", "command": m.group(1)}, [m.span()], notes
    # A file or folder: "when src/ changes", "when files land in inbox/", "watch notes/".
    m = re.search(r"\b(?:when|whenever|if|each time|every time)\s+(?:anything\s+in\s+|something\s+in\s+|a\s+file\s+in\s+|files\s+in\s+|the\s+(?:file|folder)\s+)?(\S+)\s+(?:changes?|is\s+(?:changed|modified|updated|edited|saved)|gets?\s+(?:changed|modified|updated|edited|saved)|updates?)\b", text) \
        or re.search(r"\b(?:when|whenever)\s+(?:a\s+|new\s+)*files?\s+(?:lands?|appears?|arrives?|shows?\s+up|is\s+added|are\s+added)\s+in\s+(\S+)", text) \
        or re.search(r"\bwatch(?:ing)?\s+(?:the\s+)?(?:folder\s+|file\s+|directory\s+)?(\S+/\S*|\S+\.\w+)", text)
    if m:
        path = _path_of(m.group(1))
        if path and path not in ("it", "this", "that", "something", "anything"):
            return {"kind": "path", "paths": [path]}, [m.span()], notes
    times = _times(text)
    spans = [s for _, s in times]
    # Once: "tomorrow at 9", "today at 17:00", "on 2030-12-31 at 09:00", "in 2 hours".
    m = re.search(r"\b(today|tonight|tomorrow)\b", text)
    d = re.search(r"\b(?:on\s+)?(\d{4}-\d{2}-\d{2})(?:[ t](\d{2}:\d{2}))?\b", text)
    if (m or d) and not re.search(r"\b(?:every|each|daily|nightly|hourly)\b", text):
        if d:
            day, hhmm = d.group(1), d.group(2) or (times[0][0] if times else None)
            sp = [d.span()] + spans[:1]
        else:
            t = time.localtime(now + (86400 if m.group(1) == "tomorrow" else 0))
            day = f"{t.tm_year}-{t.tm_mon:02d}-{t.tm_mday:02d}"
            hhmm = times[0][0] if times else ("21:00" if m.group(1) == "tonight" else None)
            sp = [m.span()] + spans[:1]
        if not hhmm:
            hhmm = "09:00"
            notes.append("It didn't say what time, so it's set for 09:00.")
        return {"kind": "once", "at": f"{day}T{hhmm}"}, sp, notes
    m = re.search(r"\bin\s+(\d+|an?|one|two|three|half an?)\s+(minutes?|mins?|hours?|hrs?)\b", text)
    if m and not re.search(r"\b(?:every|each)\b", text):
        n = _num(m.group(1)) or 1
        at = time.localtime(now + n * _UNIT[m.group(2)] * 60)
        return {"kind": "once", "at": time.strftime("%Y-%m-%dT%H:%M", at)}, [m.span()], notes
    days, dspan = _weekdays(text)
    # N times a day: "3 times a day between 9 and 18", "twice a day".
    m = re.search(r"\b(\d+|twice|two|three|four|five|six|ten|twelve)\s*(?:times?\s+)?(?:a|per|each)\s+day\b", text)
    if m:
        count = int(_num(m.group(1)) or 1)
        rng = re.search(rf"\b(?:between|from)\s+({_TIME_RE})\s+(?:and|to|till|until|-)\s+({_TIME_RE})", text)
        start, end = (clock(rng.group(1)), clock(rng.group(2))) if rng else (None, None)
        if rng and start and end and end <= start:     # "from 9 to 6" means the evening
            end = clock(rng.group(2), "evening")
        if not (start and end):
            start, end = "09:00", "18:00"
            if count > 1:
                notes.append("It didn't say between which times, so it runs between 09:00 and 18:00.")
        t = {"kind": "daily", "count": max(1, min(48, count)), "start": start, "end": end}
        if days:
            t["days"] = days
        return t, [m.span()] + ([rng.span()] if rng else []) + ([dspan] if dspan else []), notes
    # Every N minutes / hours / days: a timer. "every day at 9" is a time of day, below.
    m = re.search(r"\bevery\s+(?:(\d+(?:\.\d+)?|an?|one|two|three|four|five|six|eight|ten|twelve|fifteen|twenty|thirty|half an?)\s+)?(minutes?|mins?|hours?|hrs?|h|days?|weeks?)\b", text)
    hourly = re.search(r"\b(?:hourly|every half hour|each hour)\b", text)
    if hourly:
        every = 30 if "half" in hourly.group(0) else 60
        return {"kind": "timer", "every": every, "check": {"kind": "none"}}, [hourly.span()], notes
    # "every day" with no number is a time of day (below), with or without a time said.
    if m and not (m.group(2).startswith("day") and not m.group(1)) and not (days and m.group(2).startswith("week")):
        n = _num(m.group(1)) if m.group(1) else 1
        minutes = round((n or 1) * _UNIT[m.group(2)])
        if m.group(2).startswith(("day", "week")) and times:
            # "every 2 days at 9" isn't a kind it has: a timer every 2 days, from when it's made.
            notes.append(f"A run every {m.group(1) or ''} {m.group(2)} can't keep to a time of day; it counts from when you create it.".replace("  ", " "))
        if minutes > 7 * 24 * 60:
            notes.append("The longest timer is 7 days, so it's set to that.")
            minutes = 7 * 24 * 60
        return {"kind": "timer", "every": max(1, minutes), "check": {"kind": "none"}}, [m.span()] + spans, notes
    # A time of day: "daily at 02:00", "every weekday at 9", "every morning at 8", "at 7 every day".
    daily = re.search(r"\b(?:daily|every\s+day|each\s+day|everyday|nightly|every\s+(?:morning|evening|night|afternoon)|each\s+(?:morning|evening|night))\b", text)
    if times and (daily or days):
        sp = spans + [x.span() for x in (daily,) if x] + ([dspan] if dspan else [])
        uniq = sorted({h for h, _ in times})
        if len(uniq) == 1:
            t = {"kind": "daily", "count": 1, "start": uniq[0], "end": uniq[0]}
        elif len(uniq) == 2:
            t = {"kind": "daily", "count": 2, "start": uniq[0], "end": uniq[1]}
        else:
            t = {"kind": "daily", "count": 1, "start": uniq[0], "end": uniq[0]}
            notes.append(f"It runs at {uniq[0]} only: several times a day have to be evenly spaced.")
        if days:
            t["days"] = days
        return t, sp, notes
    if daily or days:
        part = (daily.group(0) if daily else "")
        hhmm = "02:00" if "night" in part else "18:00" if "evening" in part else "14:00" if "afternoon" in part else "09:00"
        notes.append(f"It didn't say what time, so it's set for {hhmm}.")
        t = {"kind": "daily", "count": 1, "start": hhmm, "end": hhmm}
        if days:
            t["days"] = days
        return t, [x for x in (daily.span() if daily else None, dspan) if x], notes
    if times:
        notes.append("It names a time but not how often. Say \"every day\", \"weekdays\" or \"tomorrow\".")
    else:
        notes.append("It didn't say when to run. Try \"every weekday at 9\", \"every 2 hours\", \"daily at 02:00\", \"when src/ changes\" or \"on /standup\".")
    return None, [], notes


def _mode(text: str) -> "str | None":
    if re.search(r"\b(?:fully automatic|without asking|don'?t ask|do not ask|never ask|no questions|bypass)\b", text):
        return "bypassPermissions"
    if re.search(r"\b(?:(?:don'?t|do not|never|without)\s+(?:change|changing|edit|editing|touch|touching|modify|modifying|write|writing)|read[- ]only|just\s+(?:report|tell|look|read|summari[sz]e)|only\s+(?:report|look|read))\b", text):
        return "plan"
    if re.search(r"\b(?:fix|edit|change|update|write|commit|refactor|bump|open a pr)\b", text):
        return "acceptEdits"
    return None


def _chat(text: str) -> "tuple[str | None, tuple | None]":
    m = re.search(r"\b(?:same chat|one chat|single chat|continu(?:e|es|ing) (?:the|one|a) chat|keep (?:one|the same|a single) chat|remember(?:s|ing)? (?:earlier|previous|past|the last) runs?)\b", text)
    if m:
        return "same", _with_in(text, m.span())
    m = re.search(r"\b(?:in\s+)?(?:a\s+)?(?:new chat each (?:time|run)|fresh chat|new chat every (?:time|run))\b", text)
    return ("new", _with_in(text, m.span())) if m else (None, None)


def _with_in(text: str, span: tuple) -> tuple:
    """A phrase's span, reaching back over the "in the" / "in a" / "keep" that introduces it."""
    m = re.search(r"(?:\b(?:in|use|keep|with)\s+(?:the\s+|a\s+)?)$", text[:span[0]])
    return (m.start() if m else span[0], span[1])


def _model(text: str, models: list) -> "tuple[str | None, tuple | None]":
    m = re.search(rf"\b(?:with|using|use|on|via|in)\s+({'|'.join(map(re.escape, models))})\b", text) if models else None
    return (m.group(1), m.span()) if m else (None, None)


def _project(text: str, projects: list) -> "tuple[str | None, tuple | None]":
    """A project the sentence names: 'in mystical-assistant', 'for the site project'."""
    names = {}
    for p in projects:
        name = str(p).strip("/")
        names[name.lower()] = p
        names.setdefault(name.split("/")[-1].lower(), p)
    for m in re.finditer(r"\b(?:in|for|on|of)\s+(?:the\s+)?(?:project\s+)?([\w./-]+?)(?:\s+(?:project|repo))?(?=[\s,.;:!?]|$)", text):
        got = names.get(m.group(1).strip("/").lower())
        if got:
            return got, m.span()
    return None, None


def _strip(original: str, spans: list) -> str:
    """The sentence with the trigger's words taken out, tidied: what the agent is asked to do."""
    keep, at = [], 0
    for a, b in sorted(spans):
        if a >= at:
            keep.append(original[at:a])
            at = b
    keep.append(original[at:])
    out = re.sub(r"\s+([,.;:!?])", r"\1", " ".join("".join(keep).split()))
    out = re.sub(r"^(?:[,;:.\-–]\s*|and\s+|then\s+|,\s*)+", "", out, flags=re.I).strip(" ,;")
    out = re.sub(r"^(?:on|at|in)\s*,\s*", "", out, flags=re.I)
    return out[:1].upper() + out[1:] if out else ""


def _name(prompt: str) -> str:
    """A short name from the prompt: its first clause, up to six words."""
    first = re.split(r"[.,;:!?\n]|\s+(?:and|then)\s+", prompt, maxsplit=1)[0]
    words = [w for w in first.split() if not w.startswith(("@", "/"))][:6]
    name = " ".join(words).strip(" -")
    return (name[:1].upper() + name[1:])[:60] if name else "New automation"


def rules(text: str, projects: list, project: str, models: list, now: "float | None" = None) -> dict:
    """The rules' draft. {draft, unparsed, found}: `found` names the parts the sentence itself said."""
    low = text.lower()
    trigger, spans, notes = when(low, now)
    found = []
    if trigger:
        found.append("when")
    named, pspan = _project(low, projects)
    if named:
        found.append("project")
    (chat, cspan), (model, mspan) = _chat(low), _model(low, models)
    mode = _mode(low)
    found += [k for k, v in (("mode", mode), ("chat", chat), ("model", model)) if v]
    # The mode's words stay in the prompt: "don't change anything" is for the agent to read too.
    spans = spans + [x for x in (cspan, mspan) if x]
    # The spans are the lowercase text's: the same places in the original unless lowering changed a length.
    prompt = (_strip(text, spans + ([pspan] if pspan else [])) if len(low) == len(text) else text.strip()) or text.strip()
    if not named and not project:
        notes.append("It didn't name a project. Pick one.")
    draft = {"name": _name(prompt), "prompt": prompt, "project": named or project or "", "mode": mode or "acceptEdits",
             "chat": chat or "new", "model": model or "", "trigger": trigger}
    return {"draft": draft, "unparsed": notes, "found": found}


def _ask_model(text: str, projects: list, project: str, models: list) -> "dict | None":
    """The haiku one-shot, for a sentence the rules found no time in. None when it can't help."""
    from bridge import config, native, runner
    now = time.strftime("%A %Y-%m-%d %H:%M")
    prompt = (f"{native.INTERNAL_ONESHOT_TAG}\nTurn a request for a scheduled agent run into settings. Answer with one JSON object "
              "and nothing else:\n"
              '{"trigger": T, "name": "2-5 words", "prompt": "what the agent should do, without the scheduling words", '
              '"mode": "plan" | "acceptEdits" | "bypassPermissions" | null, "chat": "new" | "same" | null, "project": one of the projects or null}\n'
              "T is one of:\n"
              '{"kind": "timer", "every": minutes 1-10080}\n'
              '{"kind": "daily", "count": runs a day 1-48, "start": "HH:MM", "end": "HH:MM", "days": [0-6, 0 is Monday] or omitted for every day}\n'
              '{"kind": "once", "at": "YYYY-MM-DDTHH:MM"}\n'
              '{"kind": "path", "paths": ["relative/path"]}\n'
              '{"kind": "telegram", "command": "word"}\n'
              "or null when it doesn't say when. mode plan means it may only read.\n"
              f"Now is {now} on this machine. Projects: {json.dumps([str(p) for p in projects][:200])}.\n\n"
              f"The request:\n{text}")
    try:
        out, _sid, _cost, bad = runner.run_blocking(config.DASH_CHAT_ID, prompt, timeout=45, model="haiku", skip_pack=True)
    except Exception as e:  # noqa: BLE001 - a press that fails falls back to the rules, never errors
        print(f"[autoparse] {e!r}", file=sys.stderr)
        return None
    if bad or not out:
        print(f"[autoparse] one-shot error: {str(out)[:200]}", file=sys.stderr)
        return None
    m = re.search(r"\{[\s\S]*\}", str(out))
    try:
        got = json.loads(m.group(0)) if m else None
    except ValueError:
        got = None
    return got if isinstance(got, dict) else None


def setup(text: str, projects: list, project: str, models: list) -> dict:
    """What "Set it up" answers: {draft, unparsed, found, by}. `by` is "rules" or "model"."""
    from bridge import aifeatures, automations
    got = rules(text, projects, project, models)
    got["by"] = "rules"
    if got["draft"]["trigger"] or not aifeatures.enabled("autosetup"):
        return got
    said = _ask_model(text, projects, project, models)
    if not said:
        return got
    draft = got["draft"]
    try:
        cwd = automations.project_dir(said.get("project") if said.get("project") in projects else draft["project"])
    except automations.Refused:
        from bridge import config
        cwd = config.BASE_PATH
    try:
        trigger = automations._clean_trigger(said["trigger"], cwd) if isinstance(said.get("trigger"), dict) else None
    except automations.Refused:
        trigger = None
    if not trigger:
        return got
    draft["trigger"] = trigger
    got["found"].append("when")
    got["unparsed"] = [n for n in got["unparsed"] if "when to run" not in n and "how often" not in n]
    if isinstance(said.get("prompt"), str) and said["prompt"].strip():
        draft["prompt"] = said["prompt"].strip()[:8000]
    if isinstance(said.get("name"), str) and said["name"].strip():
        draft["name"] = " ".join(said["name"].split())[:60]
    if "mode" not in got["found"] and said.get("mode") in automations.MODES:
        draft["mode"] = said["mode"]
    if "chat" not in got["found"] and said.get("chat") in ("new", "same"):
        draft["chat"] = said["chat"]
    if "project" not in got["found"] and said.get("project") in projects:
        draft["project"] = said["project"]
        got["unparsed"] = [n for n in got["unparsed"] if "project" not in n]
    got["by"] = "model"
    return got
