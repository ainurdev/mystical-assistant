"""GET /local/chats-search: the sidebar search's IN TRANSCRIPTS (bridge/multi_api)."""
import time

from bridge import config, multi_api, store

store.init()
CHAT = config.DASH_CHAT_ID


def _chat_saying(tmp_path, title, prompt, answer):
    s = store.create_session(CHAT, "/proj", cwd=str(tmp_path))
    store.rename(s["id"], title)
    store.start_turn(s["id"], f"t{time.time_ns()}", prompt, [])
    store.append_event(s["id"], store.latest_turn_id(s["id"]), {"type": "result", "result": answer})
    return s["id"]


def test_finds_what_was_said_one_row_per_chat(tmp_path):
    word = f"zebrafish{time.time_ns()}"
    a = _chat_saying(tmp_path, "Old work", f"why {word} here", f"Because {word} scales.")
    out, code = multi_api.get("chats-search", {"q": [word]}, CHAT)
    assert code == 200
    rows = [h for h in out["hits"] if h["session_id"] == a]
    assert len(rows) == 1 and rows[0]["title"] == "Old work" and word in rows[0]["snippet"]


def test_under_three_letters_asks_nothing(tmp_path):
    _chat_saying(tmp_path, "Short", "ab ab ab", "ab")
    assert multi_api.get("chats-search", {"q": ["ab"]}, CHAT) == ({"hits": []}, 200)


def test_the_page_is_capped(tmp_path):
    word = f"capword{time.time_ns()}"
    for i in range(5):
        _chat_saying(tmp_path, f"c{i}", f"{word} {i}", "ok")
    out, _ = multi_api.get("chats-search", {"q": [word], "limit": ["2"]}, CHAT)
    assert len(out["hits"]) == 2
    out, _ = multi_api.get("chats-search", {"q": [word], "limit": ["999"]}, CHAT)
    assert len(out["hits"]) == 5
    out, _ = multi_api.get("chats-search", {"q": [word], "limit": ["x"]}, CHAT)
    assert len(out["hits"]) == 5
