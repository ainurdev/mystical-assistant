"""Skill flows: a flow any installed skill declares in its own SKILL.md, listed beside the
six built-in ones (DESIGN … ASK) with the same switch, step toggles, NEXT and run preset.

A skill becomes a flow by adding a `mystical-flow:` block to its front matter:

    ---
    name: system-design-flow
    description: ...
    mystical-flow:
      label: SYSTEM
      icon: network
      about: grill, research, options, architecture, plan, build, review, retro
      model: claude-opus-5-5
      effort: high
      fixed: grill, options, architecture
      steps:
        - grill: asks until the requirements are clear
        - research: how systems like this are built today
    ---

Only `label` and `steps` are needed. The flow's id is its label in lower case, so a label
names one flow; one that collides with a built-in flow, or with another skill's, is
skipped (the first skill by folder name wins). Skills are read from the user's own
`~/.claude/skills` (skills.SYSTEM_ROOT), the ones every project sees; a project's own
skills are not flows, since the FLOWS settings are bridge-wide.

Why a front-matter block and not a table in flowsettings/paths: adding a flow should be
writing a skill, not changing the bridge. Why not flows.json-style stations the bridge
drives one by one (paths.PATHS): a skill flow is one skill that runs its own phases and
gates, so the bridge sends it once, with the FLOWS settings written out for it to read:
the steps switched off and whether to stop after each step. A shortcut with a ceiling:
the bridge records no flow for it (no FLOW chip, no StepDone, no tickets), and Claude
never picks one by itself for a prompt sent with no flow (paths.pack_text lists the
built-ins only).

The scan is a listdir and a stat per skill, cached on the SKILL.md mtimes, so a skill
added or edited shows on the next read without a restart. A malformed block is skipped,
never raised: the FLOWS sheet must load whatever a skill folder holds. Stdlib only.
"""

import os
import re
import sys
import threading

from bridge import skills

KEY = "mystical-flow"
_STEP = re.compile(r"[a-z][a-z0-9-]{0,23}")
_LABEL = re.compile(r"[A-Z][A-Z0-9]{0,11}")
_RUN_KEYS = ("model", "mode", "effort")
# The few icons a flow may name (lucide's names); the dashboard draws these, others fall back.
ICONS = ("network", "server", "database", "workflow", "layers", "boxes", "cloud", "cpu",
         "rocket", "shield", "git-branch", "sparkles", "compass", "flask")

_lock = threading.Lock()
_cache: dict = {"key": None, "flows": {}}


def roots() -> list:
    return [skills.SYSTEM_ROOT]


def _block(text: str) -> "list[str] | None":
    """The lines of the front matter's mystical-flow block, unindented by its own depth."""
    lines = text.splitlines()
    if not lines or lines[0].strip() != "---":
        return None
    out, inside, depth = [], False, None
    for line in lines[1:]:
        if line.strip() == "---":
            break
        if not inside:
            inside = line.rstrip() == f"{KEY}:"
            continue
        if line.strip() and not line[0].isspace():
            break   # the next top-level key
        if not line.strip():
            continue
        lead = len(line) - len(line.lstrip())
        depth = lead if depth is None else depth
        out.append(line[depth:].rstrip())
    return out if inside else None


def _unquote(v: str) -> str:
    v = v.strip()
    return v[1:-1] if len(v) >= 2 and v[0] == v[-1] and v[0] in "\"'" else v


def parse(text: str, skill: str) -> "dict | None":
    """The flow a SKILL.md declares, or None (no block, or one that doesn't hold up)."""
    lines = _block(text)
    if not lines:
        return None
    vals, steps, in_steps = {}, [], False
    for line in lines:
        if line.startswith((" ", "-")) and in_steps:
            m = re.fullmatch(r"\s*-\s*([^:]+?)\s*(?::\s*(.*))?", line)
            if m:
                steps.append((m.group(1).strip().lower(), _unquote(m.group(2) or "")))
            continue
        k, sep, v = line.partition(":")
        if not sep:
            continue
        in_steps = k.strip() == "steps" and not v.strip()
        if not in_steps:
            vals[k.strip()] = _unquote(v)
    label = vals.get("label", "").strip().upper()
    if not _LABEL.fullmatch(label) or not steps:
        return None
    names = [s for s, _ in steps]
    if len(set(names)) != len(names) or not all(_STEP.fullmatch(s) for s in names):
        return None
    fixed = {s.strip().lower() for s in vals.get("fixed", "").split(",") if s.strip()}
    icon = vals.get("icon", "").strip().lower()
    return {"id": label.lower(), "label": label, "skill": skill,
            "about": vals.get("about", "").strip()[:200], "icon": icon if icon in ICONS else "",
            "steps": [{"step": s, "does": d[:120], "fixed": s in fixed} for s, d in steps],
            "run": {k: vals.get(k, "").strip() for k in _RUN_KEYS}}


def _files() -> list:
    out = []
    for root in roots():
        try:
            names = sorted(os.listdir(root))
        except OSError:
            continue
        for name in names:
            p = os.path.join(root, name, "SKILL.md")
            try:
                out.append((name, p, os.stat(p).st_mtime_ns))
            except OSError:
                continue
    return out


def flows() -> dict:
    """Every skill flow by id, in skill folder order. Built-in ids are taken."""
    from bridge import flowsettings   # local import: flowsettings reads this module
    files = _files()
    key = tuple(files)
    with _lock:
        if _cache["key"] == key:
            return dict(_cache["flows"])
    found: dict = {}
    for name, p, _ in files:
        try:
            with open(p, encoding="utf-8") as f:
                fl = parse(f.read(65536), name)
        except (OSError, UnicodeDecodeError) as e:
            print(f"[skillflows] {p}: {e}", file=sys.stderr)
            continue
        if fl and fl["id"] not in flowsettings.FLOWS and fl["id"] not in found:
            found[fl["id"]] = fl
    with _lock:
        _cache.update(key=key, flows=found)
    return dict(found)


def get(flow: str) -> "dict | None":
    return flows().get(flow) if flow else None


def text(fl: dict, prompt: str, steps_on: dict, go_on: bool) -> str:
    """The turn a skill flow starts with: its skill, the prompt, then the FLOWS settings in
    words the skill reads (its SKILL.md's "Flow settings" section). Nothing after an empty
    prompt but the settings, so the skill asks what to do."""
    off = [s["step"] for s in fl["steps"] if not steps_on.get(s["step"], True)]
    rules = [f"Skip these steps: {', '.join(off)}." if off else "",
             "After each step: go on to the next by itself, stopping only where a step needs a pick or an approval."
             if go_on else "After each step: stop and wait for me before the next."]
    settings = "Flow settings (Mystical FLOWS): " + " ".join(r for r in rules if r)
    return f"/{fl['skill']} {prompt.strip()}".rstrip() + f"\n\n{settings}"
