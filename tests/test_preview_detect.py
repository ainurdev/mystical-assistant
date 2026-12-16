"""preview_detect.heuristic: deterministic start-command detection."""

import json
import os

from bridge import preview_detect as pd


def _pkg(d, scripts):
    os.makedirs(d, exist_ok=True)
    with open(os.path.join(d, "package.json"), "w", encoding="utf-8") as f:
        json.dump({"scripts": scripts}, f)


def test_heuristic_finds_the_start_command(tmp_path):
    def case(name):
        d = tmp_path / name
        d.mkdir()
        return d
    d = case("root")
    _pkg(str(d), {"dev": "vite"})
    assert pd.heuristic(str(d)) == "npm install && npm run dev"     # no node_modules: install first
    os.makedirs(d / "node_modules")
    assert pd.heuristic(str(d)) == "npm run dev"
    d = case("pnpm")
    _pkg(str(d), {"dev": "vite"})
    (d / "pnpm-lock.yaml").write_text("")
    assert pd.heuristic(str(d)) == "pnpm install && pnpm run dev"
    d = case("sub")                                                # one obvious app under web/
    _pkg(str(d / "web"), {"dev": "vite"})
    (d / "web" / "yarn.lock").write_text("")
    assert pd.heuristic(str(d)) == "cd web && yarn install && yarn run dev"
    d = case("start")
    _pkg(str(d), {"start": "node server.js"})
    os.makedirs(d / "node_modules")
    assert pd.heuristic(str(d)) == "npm run start"
    d = case("python")                                             # no package.json anywhere we look
    (d / "main.py").write_text("print(1)")
    assert pd.heuristic(str(d)) is None
    # The Claude fallback runs a throwaway session that persists a JSONL; the tag
    # keeps native.scan from surfacing it in the unified session list.
    from bridge import native
    assert pd._PROMPT.startswith(native.INTERNAL_ONESHOT_TAG)


def test_detect_asks_the_model_only_while_the_switch_is_on(tmp_path, monkeypatch):
    # Opening a TERMINAL tab reaches detect() with nobody pressing anything, so
    # an unreadable repo must not fall through to a model call unasked.
    _pkg(str(tmp_path / "web"), {"dev": "vite"})
    _pkg(str(tmp_path / "app"), {"dev": "vite"})
    assert pd.heuristic(str(tmp_path)) is None     # two runnable apps: ambiguous, defer to Claude

    from bridge import aifeatures, runner
    monkeypatch.setattr(aifeatures, "enabled", lambda key: False)
    monkeypatch.setattr(runner, "run_blocking", lambda *a, **k: (_ for _ in ()).throw(
        AssertionError("spent a model call while the switch was off")))

    out = pd.detect(str(tmp_path), 555)
    assert out["source"] == "fallback"
    assert out["command"]          # still offers something editable

    # Once the switch is on, the model is asked.
    monkeypatch.setattr(aifeatures, "enabled", lambda key: key == "preview")
    monkeypatch.setattr(runner, "run_blocking", lambda *a, **k: (
        '{"command": "cd web && npm run dev", "explanation": "the web app"}', "s", 0, False))
    out = pd.detect(str(tmp_path), 555)
    assert out["source"] == "claude"
    assert out["command"] == "cd web && npm run dev"


