"""GET /local/chats-search: the sidebar search's IN TRANSCRIPTS (bridge/multi_api)."""
import time

from bridge import config, gateway_tools, multi_api, store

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
    _chat_saying(tmp_path, "Short", "ab ab ab", "ab")              # under three letters asks nothing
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


def _hit(word, sid):
    out, _ = multi_api.get("chats-search", {"q": [word]}, CHAT)
    return next(h for h in out["hits"] if h["session_id"] == sid)


def test_a_hit_says_which_message_it_is(tmp_path):
    n = time.time_ns()
    s = store.create_session(CHAT, "/proj", cwd=str(tmp_path))["id"]
    store.start_turn(s, f"a{n}", f"ask askword{n}", [])
    store.append_event(s, f"a{n}", {"type": "text", "text": f"Looking at noteword{n}."})
    store.append_event(s, f"a{n}", {"type": "steer", "text": f"also steerword{n}"})
    store.append_event(s, f"a{n}", {"type": "result", "result": f"First answerword{n}."})
    store.append_event(s, f"a{n}", {"type": "result", "result": "Second, without it."})
    store.start_turn(s, f"b{n}", "something else", [])
    seq = {e["type"] + str(e.get("result", ""))[:5]: e["seq"] for e in store.transcript(s, 0)["events"]}
    at = lambda w: (lambda h: (h["turn"], h["kind"], h["seq"]))(_hit(w, s))
    assert at(f"ASKWORD{n}") == (f"a{n}", "prompt", None)
    assert at(f"noteword{n}") == (f"a{n}", "text", seq["text"])
    assert at(f"steerword{n}") == (f"a{n}", "steer", seq["steer"])
    assert at(f"answerword{n}") == (f"a{n}", "result", seq["resultFirst"])


def test_the_answer_wins_over_its_streamed_copy(tmp_path):
    n = time.time_ns()
    s = store.create_session(CHAT, "/proj", cwd=str(tmp_path))["id"]
    store.start_turn(s, f"a{n}", "ask", [])
    store.append_event(s, f"a{n}", {"type": "text", "text": f"copyword{n}"})
    store.append_event(s, f"a{n}", {"type": "result", "result": f"copyword{n}"})
    assert _hit(f"copyword{n}", s)["kind"] == "result"


def test_only_the_sidebar_searches_messages_sent_during_a_turn(tmp_path):
    """The agents' search_chats keeps to prompts and answers, and newer steers can't use up its page."""
    n = time.time_ns()
    word = f"steerscope{n}"
    asker = store.create_session(CHAT, "/proj", cwd=str(tmp_path))
    old = _chat_saying(tmp_path, f"Answered {n}", "ask", f"The {word} answer.")
    only = _chat_saying(tmp_path, f"Steered {n}", "ask", "nothing here")
    for sid in (old, only):
        store.append_event(sid, store.latest_turn_id(sid), {"type": "steer", "text": f"newer {word} note"})
    agent = lambda: gateway_tools.call(asker, None, "search_chats", {"query": word})["content"][0]["text"]

    assert _hit(word, old)["kind"] == _hit(word, only)["kind"] == "steer"
    assert f"The {word} answer." in agent()
    assert f"Steered {n}" not in agent() and "newer" not in agent()

    for _ in range(201):       # more than the query's LIMIT, all newer than the answer
        store.append_event(only, store.latest_turn_id(only), {"type": "steer", "text": f"newer {word} note"})
    assert f"The {word} answer." in agent() and f"Steered {n}" not in agent()
