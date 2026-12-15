"""bridge/imagesize: the sizes a page holds a picture's box with before it loads."""
import struct
import zlib

from bridge import config, imagesize, store


def _png(path, w, h):
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
    raw = b"".join(b"\x00" + b"\x00\x00\x00" * w for _ in range(h))
    path.write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
                     + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))
    return str(path)


def test_reads_png_gif_and_webp_headers(tmp_path):
    assert imagesize.image_size(_png(tmp_path / "a.png", 31, 17)) == (31, 17)
    gif = tmp_path / "a.gif"
    gif.write_bytes(b"GIF89a" + struct.pack("<HH", 640, 480) + b"\x00" * 20)
    assert imagesize.image_size(str(gif)) == (640, 480)
    vp8x = tmp_path / "x.webp"
    vp8x.write_bytes(b"RIFF\x00\x00\x00\x00WEBPVP8X" + b"\x0a\x00\x00\x00" + b"\x00" * 4
                     + (1199).to_bytes(3, "little") + (799).to_bytes(3, "little"))
    assert imagesize.image_size(str(vp8x)) == (1200, 800)
    junk = tmp_path / "a.txt"
    junk.write_text("not a picture")
    assert imagesize.image_size(str(junk)) is None
    assert imagesize.image_size(str(tmp_path / "missing.png")) is None


def test_sizes_of_keeps_order_and_leaves_unreadable_alone(tmp_path):
    a = _png(tmp_path / "a.png", 10, 20)
    assert imagesize.sizes_of([a, str(tmp_path / "gone.png"), "https://x/y.png"]) == [[10, 20], None, None]
    assert imagesize.sizes_of(["relative.png", str(tmp_path / "gone.png")]) is None


def test_append_event_stores_picture_sizes(tmp_path):
    store.init()
    s = store.create_session(config.DASH_CHAT_ID, "/p", cwd=str(tmp_path))
    turn = s["id"][:8] + "-imgsize"
    store.start_turn(s["id"], turn, "hi", [])
    shot = _png(tmp_path / "s.png", 320, 180)
    store.append_event(s["id"], turn, {"type": "figure", "kind": "shown", "images": [shot], "caption": ""})
    store.append_event(s["id"], turn, {"type": "tool_done", "id": "x", "images": [str(tmp_path / "nope.png")]})
    fig, done = store.events_of_turn(s["id"], turn)
    assert fig["sizes"] == [[320, 180]]
    assert "sizes" not in done
