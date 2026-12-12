"""bridge.skillflows: flows a skill declares in its SKILL.md front matter, listed beside the
built-in six with the same settings, and sent once with those settings written out.
Run: python -m pytest tests/test_skillflows.py -v"""

import os

import pytest

from bridge import aifeatures, config, flowsettings, paths, skillflows, store

store.init()

SKILL = """---
name: system-design-flow
description: Use when designing a system
mystical-flow:
  label: SYSTEM
  icon: network
  about: "grill, options, architecture, plan, build"
  effort: max
  fixed: grill, architecture
  steps:
    - grill: asks until the requirements are clear
    - options: three different shapes
    - architecture: diagrams and ADRs
    - build: writes the code
argument-hint: "<the system>"
---

# System Design Flow
"""


@pytest.fixture(autouse=True)
def _iso(tmp_path, monkeypatch):
    """A skills folder and a settings file of their own; every cache dropped."""
    root = tmp_path / "skills"
    root.mkdir()
    monkeypatch.setattr(skillflows, "roots", lambda: [str(root)])
    monkeypatch.setattr(config, "BRIDGE_DB", str(tmp_path / "bridge.db"))
    monkeypatch.setattr(aifeatures, "_cache", None)
    skillflows._cache.update(key=None, flows={})
    flowsettings._cache.clear()
    yield root
    flowsettings._cache.clear()
    skillflows._cache.update(key=None, flows={})


def _skill(root, name, text):
    os.makedirs(root / name, exist_ok=True)
    (root / name / "SKILL.md").write_text(text, encoding="utf-8")


def test_parse_reads_the_block():
    fl = skillflows.parse(SKILL, "system-design-flow")
    assert fl["id"] == "system" and fl["label"] == "SYSTEM" and fl["icon"] == "network"
    assert fl["about"] == "grill, options, architecture, plan, build"
    assert [(s["step"], s["fixed"]) for s in fl["steps"]] == [
        ("grill", True), ("options", False), ("architecture", True), ("build", False)]
    assert fl["steps"][1]["does"] == "three different shapes"
    assert fl["run"]["effort"] == "max"


@pytest.mark.parametrize("bad", [
    "---\nname: x\n---\n",                                              # no block
    "---\nmystical-flow:\n  label: SYSTEM\n---\n",                       # no steps
    "---\nmystical-flow:\n  label: system design\n  steps:\n    - a\n---\n",   # label
    "---\nmystical-flow:\n  label: X\n  steps:\n    - a\n    - a\n---\n",       # a step twice
])
def test_parse_skips_what_does_not_hold_up(bad):
    assert skillflows.parse(bad, "x") is None


def test_listed_beside_the_six_with_their_settings(_iso):
    _skill(_iso, "system-design-flow", SKILL)
    _skill(_iso, "imposter", SKILL.replace("label: SYSTEM", "label: DESIGN"))   # a built-in's id: skipped
    st = flowsettings.state()
    assert [f["id"] for f in st["flows"]] == [*flowsettings.FLOWS, "system"]
    sysf = st["flows"][-1]
    assert sysf["skill"] == "system-design-flow" and sysf["label"] == "SYSTEM" and sysf["icon"] == "network"
    assert sysf["on"] is True and sysf["next"] is False   # a skill flow waits for you until told otherwise
    assert sysf["run"]["effort"] == "max" and sysf["run"]["model"] == "claude-opus-5-5"
    assert [(s["step"], s["fixed"], s["on"]) for s in sysf["steps"]] == [
        ("grill", True, True), ("options", False, True), ("architecture", True, True), ("build", False, True)]
    assert sysf["steps"][3]["does"] == "writes the code"


def test_settings_change_and_survive_a_restart(_iso):
    _skill(_iso, "system-design-flow", SKILL)
    flowsettings.change({"flow": "system", "key": "step", "step": "build", "value": False})
    flowsettings.change({"flow": "system", "key": "next", "value": True})
    flowsettings.change({"flow": "system", "key": "effort", "value": "high"})
    with pytest.raises(ValueError, match="always runs"):
        flowsettings.change({"flow": "system", "key": "step", "step": "grill", "value": False})
    with pytest.raises(ValueError, match="tickets"):
        flowsettings.change({"flow": "system", "key": "tickets", "value": True})
    flowsettings._cache.clear()   # a restart
    assert flowsettings.steps("system") == {"grill": True, "options": True, "architecture": True, "build": False}
    assert flowsettings.next_auto("system") is True and flowsettings.run("system")["effort"] == "high"
    flowsettings.change({"reset": "system"})
    assert flowsettings.steps("system")["build"] is True and flowsettings.run("system")["effort"] == "max"


def test_settings_kept_while_the_skill_is_gone(_iso):
    _skill(_iso, "system-design-flow", SKILL)
    flowsettings.change({"flow": "system", "key": "on", "value": False})
    os.remove(_iso / "system-design-flow" / "SKILL.md")
    flowsettings._cache.clear()
    assert "system" not in [f["id"] for f in flowsettings.state()["flows"]]
    flowsettings.change({"key": "guess", "value": "hand"})   # a save while it is gone
    _skill(_iso, "system-design-flow", SKILL)
    flowsettings._cache.clear()
    assert flowsettings.flow_on("system") is False


def test_start_flow_sends_the_skill_with_the_settings(_iso, monkeypatch):
    _skill(_iso, "system-design-flow", SKILL)
    monkeypatch.setattr(paths, "on", lambda: True)
    flowsettings.change({"flow": "system", "key": "step", "step": "build", "value": False})
    sid = "s-skillflow"
    sent = paths.start_flow(sid, "system", "you", "a webhook ingest service")
    assert sent.startswith("/system-design-flow a webhook ingest service\n\n")
    assert "Skip these steps: build." in sent and "stop and wait for me" in sent
    assert paths.get(sid) is None   # nothing recorded: the skill runs its own steps
    assert paths.flow_refusal("system", "you", "x", "claude") == ""
    flowsettings.change({"flow": "system", "key": "on", "value": False})
    assert "switched off" in paths.flow_refusal("system", "you", "x", "claude")
    assert paths.start_flow(sid, "system", "you", "x") == "x"


def test_a_new_skill_shows_without_a_restart(_iso):
    assert [f["id"] for f in flowsettings.state()["flows"]] == list(flowsettings.FLOWS)
    _skill(_iso, "system-design-flow", SKILL)
    assert flowsettings.state()["flows"][-1]["id"] == "system"
    assert flowsettings.flow_on("system")
