"""onboard: chat-id polling + .env writer. Run: python tests/test_onboard.py"""
import pytest

from bridge import onboard


def test_poll_returns_first_chat_id():
    calls = {"n": 0}

    def fake_updates(token):
        calls["n"] += 1
        if calls["n"] < 2:
            return {"ok": True, "result": []}
        return {"ok": True, "result": [{"message": {"chat": {"id": 5116773453}}}]}

    cid = onboard.poll_chat_id("tok", get_updates=fake_updates, sleep=0, sleep_fn=lambda s: None)
    assert cid == 5116773453
    assert calls["n"] == 2

    # It gives up with None.
    cid = onboard.poll_chat_id("tok", get_updates=lambda t: {"result": []},
                               attempts=3, sleep=0, sleep_fn=lambda s: None)
    assert cid is None

    # It reads an edited message too.
    upd = {"result": [{"edited_message": {"chat": {"id": 42}}}]}
    cid = onboard.poll_chat_id("tok", get_updates=lambda t: upd, sleep_fn=lambda s: None)
    assert cid == 42


def test_set_env_appends_then_updates(tmp_path):
    p = tmp_path / ".env"
    onboard.set_env(str(p), "TELEGRAM_BOT_TOKEN", "abc")
    assert 'TELEGRAM_BOT_TOKEN="abc"' in p.read_text()
    onboard.set_env(str(p), "TELEGRAM_BOT_TOKEN", "xyz")
    body = p.read_text()
    assert 'TELEGRAM_BOT_TOKEN="xyz"' in body
    assert body.count("TELEGRAM_BOT_TOKEN=") == 1  # updated, not duplicated


def test_avatar_upload_is_valid_multipart():
    ctype, body = onboard.avatar_upload(b"\xff\xd8JPEGBYTES")
    boundary = ctype.split("boundary=")[1].encode()
    assert body.startswith(b"--" + boundary) and body.endswith(b"--" + boundary + b"--\r\n")
    assert b'{"type":"static","photo":"attach://pic"}' in body
    assert b'name="pic"' in body and b"\xff\xd8JPEGBYTES" in body

    # The profile texts fit Telegram's limits.
    assert len(onboard.DESCRIPTION) <= 512
    assert len(onboard.SHORT_DESCRIPTION) <= 120
    with open(onboard.AVATAR, "rb") as f:
        assert f.read(3) == b"\xff\xd8\xff"  # what setMyProfilePhoto requires


def test_ensure_profile_only_fills_blanks(monkeypatch):
    calls = []

    def fake_call(token, method, **params):
        calls.append(method)
        return {"ok": True, "result": {
            "getMe": {"id": 7},
            "getUserProfilePhotos": {"total_count": 1},        # already has one
            "getMyDescription": {"description": "hand-written"},
            "getMyShortDescription": {"short_description": ""},  # the only blank
        }.get(method, {})}

    monkeypatch.setattr(onboard, "_call", fake_call)
    monkeypatch.setattr(onboard, "set_avatar", lambda t: pytest.fail("clobbered"))
    assert onboard.ensure_profile("tok", log=lambda m: None) == ["short_description"]
    assert "setMyDescription" not in calls and "setMyShortDescription" in calls


def test_dirs_labels_repos_and_counts(tmp_path):
    """The labels are the whole point of the picker: they say which folder is a
    repo and which is a root full of them."""
    (tmp_path / "mystical" / ".git").mkdir(parents=True)
    (tmp_path / "work" / "a" / ".git").mkdir(parents=True)
    (tmp_path / "work" / "b" / ".git").mkdir(parents=True)
    (tmp_path / "empty").mkdir()
    (tmp_path / ".hidden").mkdir()
    (tmp_path / "notes.txt").write_text("x")

    assert onboard._dirs(str(tmp_path)) == [
        ("empty", ""), ("mystical", "repo"), ("work", "2 repos"),
    ]

    # It survives an unreadable path.
    assert onboard._dirs(str(tmp_path / "nope")) == []
    # One repo is counted in the singular.
    (tmp_path / "solo" / "only" / ".git").mkdir(parents=True)
    assert ("solo", "1 repo") in onboard._dirs(str(tmp_path))


def test_get_updates_409_explains_and_keeps_polling(monkeypatch, capsys):
    import io
    from urllib.error import HTTPError

    def conflict(token, method, **params):
        raise HTTPError("u", 409, "Conflict", {}, io.BytesIO(
            b'{"ok":false,"description":"Conflict: terminated by other getUpdates request"}'))

    monkeypatch.setattr(onboard, "_call", conflict)
    monkeypatch.setattr(onboard, "_conflict_told", False)
    assert onboard._get_updates("tok") is None
    assert onboard._get_updates("tok") is None
    err = capsys.readouterr().err
    assert err.count("terminated by other getUpdates") == 1
