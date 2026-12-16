"""Images a tool hands back (Playwright, chrome-devtools, Figma…) are written to
the run's upload dir so the transcript can render them.

The event carries paths, never base64 — the event goes into the store and down
every SSE stream, and a screenshot is a megabyte.
Run: `python -m pytest tests/test_tool_images.py`
"""

import base64
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ["BASE_PATH"] = tempfile.mkdtemp()
os.environ.setdefault("TELEGRAM_BOT_TOKEN", "12345:TESTTOKEN")
os.environ["ALLOWED_CHAT_IDS"] = "555"
os.environ["BRIDGE_DB"] = os.path.join(tempfile.mkdtemp(), "t.db")
os.environ["UPLOAD_DIR"] = tempfile.mkdtemp()

from bridge import config, runner  # noqa: E402

# A 1x1 PNG.
PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==")


def _block(data: bytes, media_type="image/png"):
    return {"type": "image",
            "source": {"type": "base64", "media_type": media_type,
                       "data": base64.b64encode(data).decode()}}


def test_image_blocks_are_written_pathed_typed_and_capped():
    out = runner._save_result_images("job1", "rid1", [_block(PNG)])   # noqa: SLF001
    assert len(out) == 1
    assert os.path.isfile(out[0])
    assert out[0].startswith(os.path.realpath(config.UPLOAD_DIR)) or \
        out[0].startswith(config.UPLOAD_DIR)
    with open(out[0], "rb") as f:
        assert f.read() == PNG
    out = runner._save_result_images("job8", "rid", [_block(PNG, "image/jpeg")])   # noqa: SLF001
    assert out and out[0].endswith(".jpg") or out[0].endswith(".jpeg")   # the media type picks the extension
    blocks = [_block(PNG) for _ in range(10)]
    out = runner._save_result_images("job4", "rid", blocks)           # noqa: SLF001
    assert len(out) == runner._MCP_IMG_MAX                            # noqa: SLF001


def test_what_is_not_a_usable_image_writes_nothing():
    big = b"\x89PNG" + b"\0" * (runner._MCP_IMG_BYTES + 1)            # noqa: SLF001
    bad = {"type": "image",
           "source": {"type": "base64", "media_type": "image/png", "data": "!!!not b64!!!"}}
    url = {"type": "image", "source": {"type": "url", "url": "https://x/y.png"}}
    for content in ([{"type": "text", "text": "no image here"}],   # text only
                    "plain output",                                # a string
                    [_block(big)],                                 # oversized
                    [bad],                                         # malformed base64: dropped, not raised
                    [url]):                                        # not a base64 source
        assert runner._save_result_images("job2", "rid", content) == [], content   # noqa: SLF001


def test_a_read_image_is_the_file_itself_not_the_shrunk_copy(tmp_path):
    # The CLI hands the model a copy shrunk to 2000px; the human gets the original.
    src = tmp_path / "shot.PNG"
    src.write_bytes(PNG + b"\0" * 64)
    out = runner._save_result_images("job9", "rid9", [_block(PNG)], str(src))   # noqa: SLF001
    assert len(out) == 1 and out[0].endswith("mcp-rid9-0.png")
    with open(out[0], "rb") as f:
        assert f.read() == src.read_bytes()
    # The original gone, or not an image: the block is the fallback.
    gone = runner._save_result_images(                                # noqa: SLF001
        "job10", "rid", [_block(PNG)], str(tmp_path / "gone.png"))
    txt = tmp_path / "notes.txt"
    txt.write_text("x")
    text = runner._save_result_images("job11", "rid", [_block(PNG)], str(txt))   # noqa: SLF001
    for out in (gone, text):
        assert len(out) == 1
        with open(out[0], "rb") as f:
            assert f.read() == PNG
    # No image block: nothing is copied.
    assert runner._save_result_images(                                # noqa: SLF001
        "job12", "rid", [{"type": "text", "text": "err"}], str(src)) == []


def test_a_read_through_the_event_stream_shows_the_original(tmp_path, monkeypatch):
    # tool_use Read -> tool_result image: the tool_done event points at the file,
    # not at the CLI's shrunk copy, and the bookkeeping entry is consumed.
    monkeypatch.setattr(runner.config, "UPLOAD_DIR", str(tmp_path / "up"))
    src = tmp_path / "design.png"
    src.write_bytes(PNG + b"\0" * 64)
    j = runner.Job("j-read", 555)
    runner._handle_event(j, {"type": "assistant", "message": {"content": [        # noqa: SLF001
        {"type": "tool_use", "id": "t1", "name": "Read", "input": {"file_path": str(src)}}]}})
    runner._handle_event(j, {"type": "user", "message": {"content": [             # noqa: SLF001
        {"type": "tool_result", "tool_use_id": "t1", "content": [_block(PNG)]}]}})
    ev = next(e for e in j.events if e.get("type") == "tool_done")
    with open(ev["images"][0], "rb") as f:
        assert f.read() == src.read_bytes()
    assert not j.read_paths
