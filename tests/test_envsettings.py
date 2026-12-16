"""bridge.envsettings — the rest of config.py, made editable from the SYSTEM tab.

What matters: precedence (saved > env > code default), that a saved value
actually lands on `config` so the next turn sees it, that clearing falls back to
what .env said, that bad input is refused before it is persisted, and that the
override file can't move itself out from under its own BRIDGE_DB setting.
Run: python -m pytest tests/test_envsettings.py -v
"""

import json
import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from bridge import aifeatures, config, envsettings  # noqa: E402

KEYS = [s["key"] for s in envsettings.SETTINGS]


@pytest.fixture(autouse=True)
def _clean(tmp_path, monkeypatch):
    """Its own settings file per test, and `config` put back afterwards — apply()
    writes straight onto that module, which monkeypatch can't undo for us."""
    base = dict(envsettings._BASE)
    base["BRIDGE_DB"] = str(tmp_path / "bridge.db")
    monkeypatch.setattr(envsettings, "_BASE", base)
    monkeypatch.setattr(envsettings, "_cache", None)
    attrs = [s.get("attr", s["key"]) for s in envsettings.SETTINGS] + ["API", "UPLOAD_DIR"]
    saved = {a: getattr(config, a) for a in attrs}
    yield
    for a, v in saved.items():
        setattr(config, a, v)
    monkeypatch.setattr(envsettings, "_cache", None)


def _source(key):
    return [r for r in envsettings.state() if r["key"] == key][0]["source"]


def test_a_saved_value_beats_env_lands_on_config_survives_a_restart_and_clears(monkeypatch):
    envsettings._BASE["RUN_TIMEOUT"] = 1800
    envsettings.set_value("RUN_TIMEOUT", 600)
    assert config.RUN_TIMEOUT == 600 and envsettings.get("RUN_TIMEOUT") == 600
    assert _source("RUN_TIMEOUT") == "saved"
    monkeypatch.setattr(envsettings, "_cache", None)   # as if the bridge restarted
    config.RUN_TIMEOUT = 1
    envsettings.apply()
    assert config.RUN_TIMEOUT == 600
    envsettings.set_value("RUN_TIMEOUT", None)         # clearing falls back to what .env said
    assert config.RUN_TIMEOUT == 1800 and _source("RUN_TIMEOUT") != "saved"


def test_the_override_file_does_not_follow_its_own_bridge_db_setting(tmp_path):
    """BRIDGE_DB is settable from here, so if this file lived beside the *live*
    DB, saving a new one would strand every setting on the next boot."""
    before = envsettings._path()
    envsettings.set_value("BRIDGE_DB", str(tmp_path / "moved" / "other.db"))
    assert config.BRIDGE_DB.endswith("other.db")
    assert envsettings._path() == before
    assert json.load(open(before))["BRIDGE_DB"].endswith("other.db")


@pytest.mark.parametrize("key,bad", [
    ("DASH_PORT", 70000),                        # outside the int range
    ("NEW_SESSION_PERMISSION_MODE", "yolo"),     # outside the enum
    ("ALLOWED_CHAT_IDS", "me,you"),              # not numbers
    ("TELEPORTATION", "on"),                     # no such setting
])
def test_bad_input_is_refused_before_it_is_persisted(key, bad):
    with pytest.raises(ValueError):
        envsettings.set_value(key, bad)
    assert not os.path.exists(envsettings._path()) or key not in json.load(open(envsettings._path()))


def test_a_corrupt_saved_value_falls_back_instead_of_crashing_boot(monkeypatch):
    envsettings._BASE["RUN_TIMEOUT"] = 1800
    os.makedirs(os.path.dirname(envsettings._path()), exist_ok=True)
    with open(envsettings._path(), "w") as f:
        json.dump({"RUN_TIMEOUT": "not-a-number"}, f)
    monkeypatch.setattr(envsettings, "_cache", None)
    envsettings.apply()
    assert config.RUN_TIMEOUT == 1800


def test_derived_values_are_recomputed_together():
    envsettings.set_value("TELEGRAM_BOT_TOKEN", "123:abc")
    assert config.API.endswith("/bot123:abc")
    envsettings.set_value("BASE_PATH", "/tmp/somewhere")
    assert config.UPLOAD_DIR == "/tmp/somewhere/.bridge_uploads"


def test_a_secret_is_never_returned_in_full_or_left_readable():
    envsettings.set_value("TELEGRAM_BOT_TOKEN", "1234567890:SUPERSECRETVALUE")
    row = [r for r in envsettings.state() if r["key"] == "TELEGRAM_BOT_TOKEN"][0]
    assert "SUPERSECRET" not in json.dumps(envsettings.state())
    assert row["value"] == "…ALUE"
    assert oct(os.stat(envsettings._path()).st_mode)[-3:] == "600"   # nor world-readable on disk


def test_every_env_var_config_reads_has_a_home():
    """The point of this module: nothing configurable is reachable only by
    whoever deployed the bridge. A new env var in config.py belongs in this
    registry, in the AI tab, or on the short list of things with a UI already."""
    import re
    src = open(config.__file__, encoding="utf-8").read()
    read = set(re.findall(r'os\.environ\.get\("([A-Z_]+)"', src))
    covered = set(KEYS) | {f["env"] for f in aifeatures.FEATURES} | {
        "FALLBACK_POLICY",     # ACCOUNTS tab (ladder.default_policy)
        # The rivendell plugin's flat RIVENDELL_* block became a keyed store
        # (bridge/rivendell_instances.py), edited from the PLUGINS tab; these
        # env vars now only seed the first instance on migration.
        "RIVENDELL_ENABLE", "RIVENDELL_API_URL", "RIVENDELL_WS_URL",
        "RIVENDELL_TOKEN", "RIVENDELL_MODEL", "RIVENDELL_WORKDIR",
        "RIVENDELL_REVIEW_TIMEOUT", "RIVENDELL_IMPL_TIMEOUT",
    }
    assert read - covered == set(), f"no way to set these outside .env: {read - covered}"
    # A value the AI tab already owns must not also appear here, or the two
    # would disagree about which persisted answer wins.
    assert not set(KEYS) & {f["env"] for f in aifeatures.FEATURES}


def test_every_registry_entry_is_described_and_names_a_real_config_attribute():
    for s in envsettings.SETTINGS:
        assert hasattr(config, s.get("attr", s["key"])), s["key"]
        assert s["hint"] and s["about"] and s["label"] and s["group"]
        assert s["type"] in ("bool", "int", "str", "text", "path", "enum", "csvint", "secret")
        if s["type"] == "enum":
            assert s.get("choices")
    for row in envsettings.state():                      # a fresh install: env or default
        assert row["source"] in ("env", "default"), row["key"]


if __name__ == "__main__":
    import subprocess
    raise SystemExit(subprocess.call(["pytest", "-q", os.path.abspath(__file__)]))


# --- the dashboard's HTTP surface --------------------------------------------
# Driven without sockets via Handler.__new__ (mirrors test_fallback_endpoints.py).

def _handler():
    from bridge.dashboard import server as dash
    h = dash.Handler.__new__(dash.Handler)
    box = {}
    h._json = lambda obj, code=200: box.update(obj=obj, code=code)
    return h, box


def test_get_lists_and_post_saves_and_clears():
    h, box = _handler()
    h._get_api("/local/envsettings", {})
    assert box["code"] == 200
    assert [r["key"] for r in box["obj"]["settings"]] == KEYS
    envsettings._BASE["RUN_TIMEOUT"] = 1800
    h._post_api("/local/envsettings", {"key": "RUN_TIMEOUT", "value": 900})
    assert box["code"] == 200 and box["obj"]["ok"] is True
    assert config.RUN_TIMEOUT == 900
    row = [r for r in box["obj"]["settings"] if r["key"] == "RUN_TIMEOUT"][0]
    assert row["value"] == 900 and row["source"] == "saved"
    h._post_api("/local/envsettings", {"key": "RUN_TIMEOUT", "value": None})   # null clears
    assert box["code"] == 200 and config.RUN_TIMEOUT == 1800


def test_post_rejects_bad_input_with_400_and_changes_nothing():
    before = config.DASH_PORT
    h, box = _handler()
    h._post_api("/local/envsettings", {"key": "DASH_PORT", "value": 70000})
    assert box["code"] == 400 and "error" in box["obj"]
    assert config.DASH_PORT == before
    h._post_api("/local/envsettings", {"key": "TELEPORTATION", "value": "on"})
    assert box["code"] == 400
