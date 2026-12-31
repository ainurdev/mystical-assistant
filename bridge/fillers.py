"""Leaves hesitation sounds (uh, um, er, hmm) out of dictated text.

A backstop under ElevenLabs' own `no_verbatim`, which its docs name for batch Scribe v3 and not
for Scribe v3 Live (bridge/dictation.py), and which they don't tie to a language.

Dictated text only: a recording's own words before they join anything else. Never typed text, and
never what is matched for a permission by voice (lib/voiceanswer.ts takes the words as they came).

Twice in the repo on purpose: a live recording's words go from ElevenLabs straight to the browser,
so the page needs the rules too (bridge/dashboard/web/src/lib/fillers.ts), and a round trip here for
each stretch would hold up what is on show. bridge/dashboard/web/src/lib/fillers.cases.json holds the cases both must
pass, for any later copy (the phone app) as well. Change all three together.

What it is careful with:
- Only a sound standing alone: "uh-huh", "uh oh", "um.py", "um = 5", `um` in backticks and "5 um"
  stay. So do all capitals (ER, UM, HMM) and Arabic names (Umm Qasr).
- "um" and "er" are words in German, Dutch, Portuguese, the Nordic languages and others, so they go
  from English only: chosen, or detected or guessed from the text with no telltale words of another
  language in it. "uh", "uhm", "ehm" and "hmm" are words nowhere and always go.
- Commas around a sound: one stays, because "No, uh, delete it" must not become "No delete it".
  None stays behind a word that can't end a clause: "for, uh, Telegram" is "for Telegram".
shortcut: a sound that is being talked about ("the words uh and um") goes too, unless quoted.
"""

import re

_SOUND = re.compile(r"(^|[\s—–])(uh+m*|hm+|ehm+|um+|er|erm+)(?=([,.;:!?…]*)(?:[\s—–]|$))", re.I)
_ENGLISH_ONLY = re.compile(r"(?:um+|er|erm+)$", re.I)
_ENGLISH = re.compile(r"\b(?:the|this|that|with|please|you|would|should|what|which|it|my|your|from|when|where|how|and|i'm|it's|let's|don't|not|are|can|could|does|they|she|but|because|about|there|here|then|now|some|new|same|add|fix|make|use|need|want|think|look|show|yes)\b", re.I)
_OTHER = re.compile(r"\b(?:und|der|das|nicht|ist|ich|wir|zu|het|een|niet|ik|voor|não|uma|para|dois|og|ikke|jeg|och|inte|jag|det|som|að|það)\b", re.I)
_OPEN = re.compile(r"\b(?:for|to|the|a|an|of|with|from|at|into|and|or|but|if|because|than|my|your|our|their|its|i|we|they|be|via|per|please)$", re.I)
_SEPS = re.compile(r"(?:[\s,—–]|(?<=\s)-)+$")
_LEAD = re.compile(r"^\s*(?:[—–]\s*|-\s+)?")
_NAME = re.compile(r"^\s+(?:[A-Z](?![\s'’])|[ae]l-)")
_PLAIN = re.compile(r"[^\W\d_]+(?=$|[\s,;:!?]|'|’|\.(?:\s|$))")


def follows(said: str, edited: str) -> bool:
    """Whether an edited transcript is still what was said: not empty, not much longer, not cut to
    a stub, and mostly made of the same letters in the same pairs. It catches an answer or another
    text, not a changed word: the way back to the original is for that."""
    a, b = (re.sub(r"[\W_]+", "", t.lower()) for t in (said, edited))
    if not b or len(b) > len(a) * 1.3 + 10 or len(a) > 40 and len(b) < len(a) * 0.25:
        return False
    if len(b) < 4:
        return True
    pairs = {a[i:i + 2] for i in range(len(a) - 1)}
    return sum(b[i:i + 2] in pairs for i in range(len(b) - 1)) / (len(b) - 1) >= 0.65


def english(text: str, chosen: str = "auto", heard: "str | None" = None) -> bool:
    """`chosen` is the language setting, `heard` what the service detected."""
    if chosen not in ("auto", "mixed", "", None):
        return chosen == "en"
    if heard and heard.lower().split("-")[0] not in ("en", "eng") or _OTHER.search(text):
        return False
    # Nothing but sounds is no message in any language, short of one that was named.
    return bool(heard or _ENGLISH.search(text)) or not re.sub(r"[\s,.;:!…—–]", "", _SOUND.sub("", text))


def _keep(text: str, m: "re.Match", en: bool) -> bool:
    word, before, after = m[2], text[:m.start(2)], text[m.end(3):]
    if word not in (word.lower(), word.capitalize()) or before.count("`") % 2:
        return True
    if re.match(r"[,\s]*(?:huh|oh)\b", text[m.end(2):], re.I) or re.search(r"\bmm+\s$", before, re.I):
        return True                                 # "uh huh", "uh oh", "mm hmm"
    if re.match(r"\s+[=+*/<>|&(){}\[\]\\]", after):
        return True
    if not _ENGLISH_ONLY.match(word):
        return bool(word[0] in "hH" and re.search(r"\d\s$", before))
    return not en or bool(re.search(r"\d\s$", before)) or bool(word[0].isupper() and not m[3] and _NAME.match(after))


def leave_out(text: str, chosen: str = "auto", heard: "str | None" = None) -> str:
    """`text` without its hesitation sounds; as it came when there are none."""
    en, at = english(text, chosen, heard), 0
    while m := _SOUND.search(text, at):
        before, word, marks, after = text[:m.start(2)], m[2], m[3], text[m.end(3):]
        head = before.rstrip()
        gap = before[len(head):]
        starts = not head or head[-1] in ".!?…:;" or "\n" in gap
        if _keep(text, m, en) or starts and "?" in marks:
            at = m.end(2)
            continue
        if starts:
            # Its own sentence goes with its full stop; the next word takes over its capital.
            rest = after[_LEAD.match(after).end():]
            w = _PLAIN.match(rest)
            if word[0].isupper() and w and w[0].islower() and not (chosen == "tr" and rest[0] == "i"):
                rest = rest[0].upper() + rest[1:]
            text, at = (before + rest if rest else head), len(head)
            continue
        core = _SEPS.sub("", head)
        sep, stop = head[len(core):].strip(), marks.replace(",", "")
        rest = after[_LEAD.match(after).end():]
        if stop:
            text = core + stop + after
        elif not rest:
            text = core
        elif "\n" in after[:len(after) - len(after.lstrip())]:
            text = core + after
        elif _OPEN.search(core) or not (sep or marks or after.lstrip()[:1] in ("—", "–")):
            text = f"{core} {rest}"
        elif sep and "," not in sep:
            text = head + gap + rest
        else:
            text = f"{core}, {rest}"
        at = len(core)
    return text
