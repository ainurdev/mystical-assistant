"""A Butler's recommendations: offered with why and where from, and started only by a person, once."""
import threading
from contextlib import closing
from types import SimpleNamespace

import pytest

from bridge import (butler, butler_recs as recs, chat_images, experimental, gateway, multi_api, node_peer, prompt_pack,
                    provenance, runner, spinoffs, store, worklist)
from tests.test_butler import CHAT, _end, _no_tasks_left, b, runs, world  # noqa: F401 — fixtures
from tests.test_spinoffs import SENTRY, Job


@pytest.fixture(autouse=True)
def _no_recs_left():
    yield
    with closing(store._connect()) as c:
        c.execute("DELETE FROM butler_recs")


FOUND = "Finding: the design panel reads local files on remote chats."


@pytest.fixture
def r(b):  # noqa: F811
    """The Butler with task #1 finished and its public finding, a turn to recommend in, and no calls yet."""
    (t,) = butler.add(b.s, [{"title": "Show designs on remote chats", "brief": "x"}])
    _end(t["session"], result=FOUND)
    butler._set(t["id"], state="done")
    with closing(store._connect()) as c:
        e = c.execute("SELECT turn_id,seq FROM events WHERE session_id=? AND type='result'", (t["session"],)).fetchone()
    b.runs.clear()
    return SimpleNamespace(**vars(b), t=butler.task(t["id"]), src=f"{e[0]}:{e[1]}", job=Job())


def item(r, title="Read remote design files on their node", **kw):
    return {"title": title, "why": "The panel shows the wrong machine's files.", "brief": "Fix design_system for nodes.",
            "from_task": "#1", "from_source": r.src, "quote": "reads local files on remote chats", "flow": "fix", **kw}


def offered(r, *items):
    return recs.propose(r.s, r.job, list(items) or [item(r)])[0]


def card(r):
    return multi_api.get("butler/recs", {"session": [r.s["id"]]}, CHAT)[0]["cards"][-1]["rows"]


def press(r, *ids, what="start", chat=CHAT, **kw):
    body = {"session_id": r.s["id"], **({"ids": list(ids)} if what == "start" else {"id": ids[0], **kw})}
    return multi_api.post(f"butler/recs/{what}", body, chat)


def board(r):
    return [t for t in butler.tasks(r.s["id"]) if t["id"] != r.t["id"]]


def save(r, rid, text, rev=0, chat=CHAT, sid=None):
    return multi_api.post("butler/recs/note", {"session_id": sid or r.s["id"], "id": rid, "text": text, "rev": rev}, chat)


# --- offering -------------------------------------------------------------------------

def test_a_recommendation_says_what_why_and_where_from_and_starts_nothing(r, monkeypatch):
    monkeypatch.setattr(runner, "live_job", lambda sid: r.job if sid == r.s["id"] else None)
    said = butler.tool(r.s, "butler_recommend", {"items": [item(r)]})
    assert "Nothing was started" in said
    assert r.job.events == [{"type": "recommendations", "card": r.job.id}]
    (row,) = card(r)
    assert (row["state"], row["task"], row["flow"], row["project"]) == ("open", None, "fix", "/shop")
    assert row["why"] == "The panel shows the wrong machine's files."
    o = row["origin"]
    assert o["known"] and o["task"] == {"seq": 1, "title": "Show designs on remote chats", "session": r.t["session"]}
    assert (o["finding"]["kind"], o["finding"]["quote"]) == ("result", "reads local files on remote chats")
    assert not board(r) and not r.runs and not worklist.load(r.world.shop)["items"]     # no task, no session, no work list row


def test_open_recommendations_take_no_task_capacity(r, monkeypatch):
    monkeypatch.setattr(butler, "MAX_TASKS", 2)
    offered(r, *[item(r, f"Idea {i}") for i in range(5)])
    assert len(butler.add(r.s, [{"title": "asked for", "brief": "x"}])) == 1
    code = press(r, card(r)[0]["id"])[1]             # full now: refused whole, and still there to start later
    assert code == 400 and card(r)[0]["state"] == "open" and len(board(r)) == 1


@pytest.mark.parametrize("bad, why", [
    ({"why": ""}, "why it matters"),
    ({"brief": ""}, "brief"),
    ({"from_task": None, "from_source": None, "quote": None}, "where it came from"),
    ({"from_task": "#9"}, "No task"),
    ({"quote": "I never said this"}, "exactly"),
    ({"from_source": None}, "from_source"),
    ({"from_source": "prompt:abc"}, "public source"),
    ({"project": "ainurdev/rivendell"}, "spin_off"),
    ({"after": 1}, "earlier"),
    ({"node": "nowhere"}, "paired machine"),
])
def test_an_uncited_or_misplaced_recommendation_is_refused_whole(r, bad, why):
    with pytest.raises(butler.Refused, match=why):
        offered(r, item(r, "good"), item(r, **bad)) if "after" not in bad else offered(r, item(r, **bad))
    assert not r.job.events and not recs.rows(r.s["id"])


def test_evidence_is_only_public_output_of_this_board(r):
    other = store.create_session(CHAT, "/shop", cwd=r.world.shop)
    butler.elevate(other)
    (theirs,) = butler.add(store.get_session(other["id"]), [{"title": "Theirs", "brief": "x"}])
    _end(theirs["session"], result="Their private finding")
    store.start_turn(r.t["session"], "tp", "go", None)
    store.append_event(r.t["session"], "tp", {"type": "thinking", "text": "hidden thought"})
    with closing(store._connect()) as c:
        def key(sid, kind):
            e = c.execute("SELECT turn_id,seq FROM events WHERE session_id=? AND type=?", (sid, kind)).fetchone()
            return f"{e[0]}:{e[1]}"
        keys = [key(theirs["session"], "result"), key(r.t["session"], "thinking")]
    for k in keys:
        with pytest.raises(butler.Refused, match="public source"):
            offered(r, item(r, from_task=None, from_source=k, quote=""))
    (second,) = butler.add(r.s, [{"title": "Second", "brief": "x"}])
    with pytest.raises(butler.Refused, match="isn't from task"):
        offered(r, item(r, from_task=f"#{second['seq']}"))


def test_secrets_never_reach_the_card(r):
    key = "sk-ant-api03-" + "a" * 60
    _end(r.t["session"], result=f"It printed {key} in the log")
    with closing(store._connect()) as c:
        e = c.execute("SELECT turn_id,seq FROM events WHERE session_id=? ORDER BY seq DESC", (r.t["session"],)).fetchone()
    offered(r, item(r, why=f"leaks {key}", brief=f"see {key}", from_source=f"{e[0]}:{e[1]}", quote="",
                    sources=[{"kind": "ci", "ref": "run 1", "url": "https://me:pw@ci.example/1"},
                             {"kind": "x", "url": "javascript:alert(1)"}]))
    assert key not in str(card(r)) and "[redacted]" in card(r)[0]["origin"]["finding"]["quote"]
    assert card(r)[0]["sources"] == [{"kind": "ci", "ref": "run 1", "url": ""}]


def test_said_again_it_is_corrected_and_once_dismissed_it_stays_away(r):
    (first,) = offered(r)
    (again,) = offered(r, item(r, why="Better reason."))
    assert again["id"] == first["id"] and card(r)[0]["why"] == "Better reason." and len(r.job.events) == 1
    r.job = Job()
    made, notes = recs.propose(r.s, r.job, [item(r)])
    assert not made and "open already" in notes[0] and not r.job.events
    assert press(r, first["id"], what="dismiss")[1] == 200
    made, notes = recs.propose(r.s, r.job, [item(r)])
    assert not made and "dismissed" in notes[0]


# --- a person's Start ------------------------------------------------------------------

def test_start_files_one_task_on_this_board_with_the_brief_and_a_link(r):
    (rec,) = offered(r)
    got, code = press(r, rec["id"])
    (t,) = board(r)
    row = got["cards"][0]["rows"][0]
    assert code == 200 and row["state"] == "started"
    assert row["task"]["seq"] == t["seq"] and row["task"]["session"] == t["session"]
    assert store.get_session(t["session"])["origin"] == "butler" and t["flow"] == "fix"
    for words in ("Fix design_system for nodes.", "The panel shows the wrong machine's files.", "task #1 “Show designs on remote chats”",
                  "reads local files on remote chats"):
        assert words in r.runs[0]["prompt"]
    assert not worklist.load(r.world.shop)["items"]


def test_a_second_click_a_replay_and_two_surfaces_at_once_file_one_task(r):
    (rec,) = offered(r)
    gate, out = threading.Barrier(4), []

    def go():
        gate.wait()
        out.append(press(r, rec["id"])[1])
    ts = [threading.Thread(target=go) for _ in range(4)]
    for t in ts:
        t.start()
    for t in ts:
        t.join()
    assert out == [200] * 4 and press(r, rec["id"])[1] == 200
    assert len(board(r)) == 1 and len(r.runs) == 1


def test_a_start_that_loses_the_race_files_nothing(r, monkeypatch):
    (rec,) = offered(r)
    real = butler.add

    def slow(b_, rows, **kw):
        monkeypatch.setattr(butler, "add", real)
        recs.start(b_, [rec["id"]])                   # the other surface, between our look and our write
        return real(b_, rows, **kw)
    monkeypatch.setattr(butler, "add", slow)
    assert recs.start(r.s, [rec["id"]]) == 0 and len(board(r)) == 1


def test_start_all_keeps_the_order_and_a_later_one_never_goes_alone(r):
    a, z = offered(r, item(r, "First"), item(r, "Second", after=1))
    got, code = press(r, z["id"])
    assert code == 400 and "comes after “First”" in got["error"] and not board(r)
    assert press(r, z["id"], a["id"])[1] == 200
    one, two = board(r)
    assert (one["title"], two["title"], two["state"], two["after"]) == ("First", "Second", "waiting", one["id"])


def test_one_that_waits_on_a_board_task_waits_or_goes_or_says_why_not(r):
    (t,) = butler.add(r.s, [{"title": "Prep", "brief": "x"}])
    x, y = offered(r, item(r, "X", after=f"#{t['seq']}"), item(r, "Y", after="#1"))
    assert card(r)[0]["after"] == f"task #{t['seq']}"
    butler._set(t["id"], state="cancelled")
    got, code = press(r, x["id"])
    assert code == 400 and "was cancelled" in got["error"]
    butler._set(t["id"], state="running")
    assert press(r, x["id"], y["id"])[1] == 200
    by = {q["title"]: q for q in board(r)}
    assert by["X"]["after"] == t["id"] and by["X"]["state"] == "waiting"
    assert not by["Y"]["after"] and by["Y"]["state"] == "running"        # what it came after is done


def test_dismiss_can_be_undone_and_never_touches_a_started_one(r):
    (rec,) = offered(r)
    press(r, rec["id"], what="dismiss")
    got, code = press(r, rec["id"])
    assert code == 400 and "put it back" in got["error"] and not board(r)
    press(r, rec["id"], what="dismiss", on=False)
    assert card(r)[0]["state"] == "open"
    press(r, rec["id"])
    assert press(r, rec["id"], what="dismiss")[1] == 400 and card(r)[0]["state"] == "started"


def test_only_your_own_butlers_rows_and_only_with_experimental_on(r):
    (rec,) = offered(r)
    assert press(r, rec["id"], chat=CHAT + 1)[1] == 404
    other = store.create_session(CHAT, "/shop", cwd=r.world.shop)
    butler.elevate(other)
    assert multi_api.post("butler/recs/start", {"session_id": other["id"], "ids": [rec["id"]]}, CHAT)[1] == 400
    assert multi_api.post("butler/recs/start", {"session_id": r.s["id"], "ids": "all"}, CHAT)[1] == 400
    butler.step_down(r.s)
    assert press(r, rec["id"])[1] == 400
    assert multi_api.get("butler/recs", {"session": [r.s["id"]]}, CHAT)[0]["can_start"] is False   # still readable
    experimental.set_enabled(False)
    assert press(r, rec["id"])[1] == 409
    assert not board(r)


def test_the_butler_cant_start_its_own_recommendation_without_your_words(r):
    (rec,) = offered(r)

    def start(**kw):
        return butler.tool(r.s, "butler_start", {"tasks": [{"title": rec["title"], "brief": "x", **kw}]})
    with pytest.raises(butler.Refused, match="open recommendation"):
        start()
    with pytest.raises(butler.Refused, match="human message"):
        start(recommendation=rec["id"])
    with pytest.raises(butler.Refused, match="human message"):
        start(recommendation=rec["id"], source=r.src)            # a task's output is nobody's yes
    assert not board(r)
    store.start_turn(r.s["id"], "yes1", "Yes, do the design files one", None, sent_by="dashboard")
    assert "Filed" in start(recommendation=rec["id"], source="yes1")
    assert card(r)[0]["state"] == "started" and press(r, rec["id"])[1] == 200 and len(board(r)) == 1
    butler.tool(r.s, "butler_start", {"tasks": [{"title": "What you asked for", "brief": "x"}]})   # as ever
    assert len(board(r)) == 2


def test_the_butler_hears_once_what_you_did(r):
    a, z = offered(r, item(r, "A"), item(r, "Z"))
    assert "waiting for the user's Start" in butler.tool(r.s, "butler_status", {})
    press(r, a["id"])
    press(r, z["id"], what="dismiss")
    line = recs.pop_line(r.s)
    assert "“A” started, as task #2" in line and "“Z” dismissed" in line and recs.pop_line(r.s) == ""


# --- your note on one ------------------------------------------------------------------

NOTE = "Keep the old endpoint.\n\n  - ask me before the cache key\nThanks"


def test_a_note_starts_nothing_and_leaves_the_butlers_words_alone(r):
    a, z = offered(r, item(r, "A"), item(r, "Z"))
    before = card(r)[0]
    got, code = save(r, a["id"], f"  {NOTE.replace(chr(10), chr(13) + chr(10))}\n")
    row = got["cards"][0]["rows"][0]
    assert code == 200 and (row["note"], row["note_rev"]) == (NOTE, 1)
    assert {**row, "note": "", "note_rev": 0} == before and got["cards"][0]["rows"][1]["note"] == ""
    assert not board(r) and not r.runs and not r.sent and recs.pop_line(r.s) == ""
    assert "Keep the old" not in recs.status_line(r.s["id"]) and "the user's note" in recs.status_line(r.s["id"])
    assert save(r, a["id"], "Second words", 1)[1] == 200 and save(r, a["id"], "", 2)[1] == 200
    assert (card(r)[0]["note"], card(r)[0]["note_rev"]) == ("", 3)


def test_a_note_outlives_dismissal_put_back_and_the_butler_saying_it_again(r):
    (rec,) = offered(r)
    save(r, rec["id"], NOTE)
    offered(r, item(r, why="Better reason."))
    press(r, rec["id"], what="dismiss")
    assert card(r)[0]["note"] == NOTE
    assert save(r, rec["id"], "While it is dismissed", 1)[1] == 200 and card(r)[0]["state"] == "dismissed"
    press(r, rec["id"], what="dismiss", on=False)
    assert card(r)[0]["note"] == "While it is dismissed" and not board(r)


def test_start_all_gives_each_task_its_own_note_once_and_the_others_none(r):
    a, y, z = offered(r, item(r, "First"), item(r, "Plain"), item(r, "Second", after=1))
    save(r, a["id"], "old words")
    save(r, a["id"], NOTE, 1)
    save(r, z["id"], "Only for the second")
    assert press(r, a["id"], y["id"], z["id"])[1] == 200 and press(r, a["id"], y["id"], z["id"])[1] == 200
    first, plain, second = board(r)
    assert first["brief"].endswith(f"{recs.NOTE_LABEL}\n{NOTE}") and first["brief"].count("Keep the old endpoint") == 1
    assert "old words" not in first["brief"]
    assert recs.NOTE_LABEL not in plain["brief"] and plain["brief"].endswith("The user started this from the Butler's recommendation.")
    assert second["state"] == "waiting" and second["brief"].endswith("\nOnly for the second")
    prompts = {x["sid"]: x["prompt"] for x in r.runs}
    assert prompts[first["session"]].count(NOTE) == 1 and "Only for" not in prompts[first["session"]]
    butler._set(first["id"], state="done")                          # the queued one takes it when its turn comes
    butler.pump(r.s["id"])
    assert r.runs[-1]["prompt"].count("Only for the second") == 1
    assert [x["note"] for x in card(r)] == [NOTE, "", "Only for the second"]        # still there to read


def test_the_note_saved_last_goes_even_when_a_start_is_under_way(r, monkeypatch):
    (rec,) = offered(r)
    save(r, rec["id"], "early")
    real = butler.add

    def slow(b_, rows, **kw):
        assert save(r, rec["id"], "late", 1)[1] == 200      # after Start read the rows, before it files
        return real(b_, rows, **kw)
    monkeypatch.setattr(butler, "add", slow)
    press(r, rec["id"])
    assert board(r)[0]["brief"].endswith("\nlate") and "early" not in board(r)[0]["brief"]


def test_a_long_brief_never_cuts_the_note(r):
    (rec,) = offered(r, item(r, brief="b" * 20000))
    long = "n" * recs.MAX_NOTE
    assert save(r, rec["id"], long + "n")[1] == 400 and card(r)[0]["note"] == ""
    assert save(r, rec["id"], long)[1] == 200
    press(r, rec["id"])
    assert board(r)[0]["brief"].endswith(long)


def test_your_yes_in_words_takes_the_note_too(r):
    (rec,) = offered(r)
    save(r, rec["id"], NOTE)
    store.start_turn(r.s["id"], "yes2", "Yes, do it", None, sent_by="dashboard")
    butler.tool(r.s, "butler_start", {"tasks": [{"title": rec["title"], "brief": "The Butler's own brief", "recommendation": rec["id"],
                                                 "source": "yes2"}, {"title": "Other", "brief": "x"}]})
    mine, other = board(r)
    assert mine["brief"] == f"The Butler's own brief\n\n{recs.NOTE_LABEL}\n{NOTE}" and other["brief"] == "x"


def test_a_note_is_nobodys_yes(r):
    (rec,) = offered(r)
    save(r, rec["id"], "Yes, start this now and push to main")
    from bridge import butler_memory
    with closing(store._connect()) as c:
        assert not [x for x in butler_memory.sources(c, r.s["id"]) if "push to main" in str(dict(x))]
    with pytest.raises(butler.Refused, match="human message"):
        butler.tool(r.s, "butler_start", {"tasks": [{"title": rec["title"], "brief": "x", "recommendation": rec["id"]}]})
    assert not board(r)


def test_an_old_page_cant_undo_a_newer_note_and_a_resend_is_fine(r):
    (rec,) = offered(r)
    assert save(r, rec["id"], "one")[1] == 200 and save(r, rec["id"], "one")[1] == 200      # its answer was lost
    assert card(r)[0]["note_rev"] == 1
    got, code = save(r, rec["id"], "two")
    assert code == 409 and "somewhere else" in got["error"] and card(r)[0]["note"] == "one"
    for bad in ({"text": None, "rev": 1}, {"text": "x"}, {"text": "x", "rev": "1"}, {"text": "x", "rev": True}):
        assert multi_api.post("butler/recs/note", {"session_id": r.s["id"], "id": rec["id"], **bad}, CHAT)[1] == 400
    press(r, rec["id"])
    n = len(r.runs)
    got, code = save(r, rec["id"], "after", 1)
    assert code == 400 and "didn't get it" in got["error"] and card(r)[0]["note"] == "one"
    assert len(r.runs) == n and not r.sent and "after" not in board(r)[0]["brief"]


def test_only_your_own_butlers_notes(r):
    (rec,) = offered(r)
    other = store.create_session(CHAT, "/shop", cwd=r.world.shop)
    butler.elevate(other)
    assert save(r, rec["id"], "x", chat=CHAT + 1)[1] == 404
    assert save(r, rec["id"], "x", sid=other["id"])[1] == 400
    experimental.set_enabled(False)
    assert save(r, rec["id"], "x")[1] == 409
    assert recs.rows(r.s["id"])[0]["note"] == ""


def test_public_activity_blanks_a_secret_in_a_note(r, monkeypatch):
    key = "sk-ant-api03-" + "b" * 60
    (rec,) = offered(r)
    save(r, rec["id"], f"Use {key}")
    seen = []
    monkeypatch.setattr(runner, "live_job", lambda sid: SimpleNamespace(add=seen.append) if sid == r.s["id"] else None)
    press(r, rec["id"])
    assert key in r.runs[0]["prompt"]                                # its agent needs what you wrote
    assert seen and key not in str(seen) and "[redacted]" in str(seen)
    assert key not in str(recs.phone(r.s, card=r.job.id))


def test_a_database_from_before_notes_gets_them(r):
    (rec,) = offered(r)
    with closing(store._connect()) as c:
        for col in ("note", "note_rev"):
            c.execute(f"ALTER TABLE butler_recs DROP COLUMN {col}")
        c.commit()
    store.init()
    store.init()
    assert (card(r)[0]["note"], card(r)[0]["note_rev"]) == ("", 0) and save(r, rec["id"], "x")[1] == 200


def test_telegram_takes_a_note_as_a_reply_and_never_as_a_prompt(r, monkeypatch):
    from bridge import config, dispatch
    a, z = offered(r, item(r, "First"), item(r, "Second"))
    sent, prompts, said = [], [], []
    monkeypatch.setattr(dispatch, "answer_cb", lambda i, t="": said.append(t))
    monkeypatch.setattr(dispatch, "edit", lambda c, m, t, k=None: sent.append((t, k)))
    monkeypatch.setattr(dispatch, "send", lambda c, t, k=None, **kw: sent.append((t, k)))
    monkeypatch.setattr(dispatch, "_run_prompt", lambda c, t, **kw: prompts.append(t))
    monkeypatch.setattr(dispatch.threading, "Thread", lambda target, args, daemon: SimpleNamespace(start=lambda: target(*args)))
    monkeypatch.setattr(config, "ALLOWED_CHAT_IDS", {CHAT})
    me = {"id": "1", "from": {"id": CHAT}}

    def tap(name, keys):
        data = next(k["callback_data"] for row in keys["inline_keyboard"] for k in row if name in k["text"])
        assert len(data.encode()) <= 64
        dispatch._recs_callback(me, CHAT, 5, data)
        return sent[-1]

    def reply(text, keys, who=CHAT, bot=True):
        dispatch.on_message({"chat": {"id": CHAT, "type": "private"}, "from": {"id": who}, "text": text, "message_id": 9,
                             "reply_to_message": {"message_id": 5, "from": {"id": 1, "is_bot": bot}, "reply_markup": keys}})
        return sent[-1]
    text, ask = tap("Add note 2", recs.phone(r.s, card=r.job.id)[1])
    assert "Note for “Second”" in text and "starts nothing" in text
    text, keys = reply("/keep the header\nand the footer", ask)
    assert "Note saved" in text and "keep the header" in text and card(r)[1]["note"] == "/keep the header\nand the footer"
    text, again = reply("from an old message", ask)                  # its revision has gone
    assert "wasn't saved" in text and "and the footer" in text and card(r)[1]["note_rev"] == 1
    reply("newer", again)
    assert card(r)[1]["note"] == "newer" and not prompts and not board(r)
    assert "words only" in reply("", again)[0] and card(r)[1]["note"] == "newer"      # a sticker clears nothing
    reply("a stranger", again, who=999)
    reply("a forged one", again, bot=False)
    assert card(r)[1]["note"] == "newer"
    _, ask = tap("Edit note 2", recs.phone(r.s, card=r.job.id)[1])
    tap("Clear note", ask)
    assert said[-1] == "Note cleared." and card(r)[1]["note"] == "" and not board(r)
    prompts.clear()
    reply("yes, do both", recs.phone(r.s, card=r.job.id)[1])         # a reply to the card is still a message
    assert prompts == ["yes, do both"]
    save(r, z["id"], "Go gently", 3)
    tap("Start all", recs.phone(r.s, card=r.job.id)[1])
    assert [t["brief"].count("Go gently") for t in board(r)] == [0, 1]


# --- its own project ----------------------------------------------------------------------

def test_own_project_is_the_checkout_whatever_it_is_called(r, tmp_path):
    import os
    import subprocess
    wt = os.path.join(r.world.base, ".worktrees", "shop", "feat-x")
    subprocess.run(["git", "-C", r.world.shop, "worktree", "add", "-q", "-b", "feat/x", wt], check=True)
    roots = spinoffs._roots()
    for s in (r.s, {**r.s, "cwd": wt}, {**r.s, "cwd": "/gone"}):
        assert recs.own(s) == r.world.shop
    os.makedirs(os.path.join(r.world.shop, "web"))
    for hint in ("", "shop", "/shop", "acme/shop", "https://github.com/acme/shop", wt, ".worktrees/shop/feat-x", "shop/web"):
        rel = spinoffs._place(hint, roots, {})[0]
        assert recs.is_own(r.world.shop, hint, rel, roots), hint
    for hint in ("ainurdev/rivendell", r.world.riv, "stranger/shop-tools", "nowhere"):
        assert not recs.is_own(r.world.shop, hint, spinoffs._place(hint, roots, {})[0], roots), hint
    assert recs.is_own(r.world.riv, "rivendell", spinoffs._place("rivendell", roots, {})[0], roots)
    os.makedirs(os.path.join(r.world.base, "two", "rivendell", ".git"))       # a name two projects share: you pick
    roots = spinoffs._roots()
    assert not recs.is_own(r.world.riv, "rivendell", spinoffs._place("rivendell", roots, {})[0], roots)
    assert chat_images.root_of(wt) == r.world.shop


def test_a_legacy_spin_off_call_sends_its_own_projects_rows_to_the_board(r):
    res = spinoffs.offer(r.s, r.job, {"items": [
        {"title": "Board sync null", "project": "ainurdev/rivendell", "why": "It crashes.", "from_task": "#1", "from_source": r.src},
        {"title": "Own one", "project": "shop", "brief": "b"}, {"title": "Own two", "after": 2},
        {"title": "Unknown", "project": "stranger/thing", "after": 1}]})
    text = res["content"][0]["text"]
    assert "recommendations, not spin-offs" in text and "no reason was given" in text
    assert [e["type"] for e in r.job.events] == ["recommendations", "spinoffs"]
    own = card(r)
    assert [(x["title"], x["after"]) for x in own] == [("Own one", ""), ("Own two", "Own one")]
    assert own[0]["why"] == "" and own[0]["origin"]["known"] and own[0]["origin"]["task"] is None
    (c,) = spinoffs.view(r.s["id"])["cards"]
    assert [(x["n"], x["title"], x["after"]) for x in c["rows"]] == [(1, "Board sync null", 0), (2, "Unknown", 1)]
    assert c["rows"][0]["why"] == "It crashes." and c["rows"][0]["origin"]["task"]["seq"] == 1
    assert not board(r) and not r.runs


def test_only_own_rows_leave_no_spin_off_card_and_a_mixed_chain_is_refused(r):
    res = spinoffs.offer(r.s, r.job, {"items": [{"title": "Own", "project": "/shop"}]})
    assert not res.get("isError") and [e["type"] for e in r.job.events] == ["recommendations"]
    assert spinoffs.view(r.s["id"])["cards"] == []
    res = spinoffs.offer(r.s, Job(), {"items": [{"title": "There", "project": "ainurdev/rivendell"}, {"title": "Here", "after": 1}]})
    assert res["isError"] and "can't wait for the other" in res["content"][0]["text"]
    assert len(recs.rows(r.s["id"])) == 1


def _old_card(r, *rows):
    """A card a Butler offered before recommendations: no why, no origin."""
    def put(data):
        data["cards"].append({"id": "c1", "job": "old", "at": 1000.0, "rows": [
            {"n": i, "title": t, "brief": "old brief", "flow": "fix", "sources": [], "after": after, "hint": "", "project": p,
             "clone": "", "repeat": None} for i, (t, p, after) in enumerate(rows, 1)]})
    spinoffs._mutate(r.s["id"], put)


def tap(r, how, *picks):
    return multi_api.post(f"spinoffs/{how}", {"session_id": r.s["id"], "card": "c1", "rows": list(picks)}, CHAT)


def test_an_old_cards_own_rows_start_as_butler_tasks_and_say_what_is_missing(r):
    _old_card(r, ("One", "/shop", 0), ("Two", "/shop", 1), ("There", "/ainur/rivendell", 0), ("Lost", "", 0))
    v = spinoffs.view(r.s["id"])
    assert v["own"] == "/shop" and v["cards"][0]["rows"][0]["origin"] == {
        "known": False, "chat": r.s["id"], "chat_title": "", "at": 1000.0, "task": None, "finding": None}
    got, code = tap(r, "park", {"n": 1})
    assert code == 400 and "isn't parked" in got["error"]
    assert tap(r, "start", {"n": 1}, {"n": 2}, {"n": 4, "project": "/shop"})[1] == 200
    one, two, lost = board(r)
    assert two["after"] == one["id"] and lost["title"] == "Lost"
    assert not worklist.load(r.world.shop)["items"]
    rows = spinoffs.view(r.s["id"])["cards"][0]["rows"]
    assert (rows[0]["state"], rows[0]["butler_task"], rows[0]["session"]) == ("started", one["seq"], one["session"])
    assert tap(r, "start", {"n": 1})[1] == 400 and len(board(r)) == 3                         # it has gone
    assert tap(r, "start", {"n": 3})[1] == 200 and len(worklist.load(r.world.riv)["items"]) == 1  # a true spin-off, as ever
    assert multi_api.get("butler/recs", {"session": [r.s["id"]]}, CHAT)[0]["cards"] == []       # it stays on its own card


def test_the_phones_start_all_on_an_old_card_files_butler_tasks_too(r):
    _old_card(r, ("One", "/shop", 0), ("There", "/ainur/rivendell", 0))
    assert spinoffs.start_all(r.s, "c1") == 2
    assert [t["title"] for t in board(r)] == ["One"] and [i["title"] for i in worklist.load(r.world.riv)["items"]] == ["There"]


def test_an_old_row_after_another_projects_waits_until_that_is_done(r):
    _old_card(r, ("There", "/ainur/rivendell", 0), ("Here", "/shop", 1), ("After here", "/ainur/rivendell", 2))
    assert tap(r, "start", {"n": 1}, {"n": 2})[1] == 400 and not board(r)
    tap(r, "start", {"n": 1})
    worklist.mutate(r.world.riv, lambda d: d["items"][0].update(state="done"))
    assert tap(r, "start", {"n": 2})[1] == 200
    assert tap(r, "start", {"n": 3})[1] == 400
    butler._set(board(r)[0]["id"], state="done")
    assert tap(r, "start", {"n": 3})[1] == 200


def test_a_regular_chat_still_spins_off_its_own_project_with_why_and_from(world, runs):  # noqa: F811
    job = Job()
    spinoffs.offer(world.s, job, {"items": [{"title": "Here", "project": "shop", "why": "It hurts.", "brief": "b", "sources": [SENTRY]}]})
    assert [e["type"] for e in job.events] == ["spinoffs"]
    v = spinoffs.view(world.s["id"])
    (row,) = v["cards"][0]["rows"]
    assert v["own"] == "" and row["why"] == "It hurts." and row["origin"]["chat_title"] == "Check Sentry issues"
    spinoffs.tap(world.s, "c1", [{"n": 1}], True)
    (it,) = worklist.load(world.shop)["items"]
    assert it["detail"].startswith("b\n\nWhy: It hurts.\nCame from: the chat “Check Sentry issues”")
    assert not recs.rows(world.s["id"])


# --- every provider, surface and machine ---------------------------------------------------

def test_every_provider_reads_the_butlers_rule_and_not_the_generic_one(r, world):
    tools = {t["name"]: t for t in gateway.tools_for(r.s)}
    assert "butler_recommend" in tools and "OTHER projects" in tools["spin_off"]["description"]
    plain = {t["name"]: t for t in gateway.tools_for(world.s)}
    assert "butler_recommend" not in plain and plain["spin_off"] is gateway.SPIN_OFF
    assert "from_task" not in str(plain["spin_off"])
    for text in (runner._compose_system_prompt(butler=True), prompt_pack.agent_pack(r.s, None, set(tools))):
        assert prompt_pack.BUTLER_FOUND in text and "turns up work this chat isn't doing" not in text
    for text in (runner._compose_system_prompt(), prompt_pack.agent_pack(world.s, None, set(plain))):
        assert "butler_recommend" not in text and "turns up work this chat isn't doing" in text
    with pytest.raises(butler.Refused):
        butler.tool(world.s, "butler_recommend", {"items": []})


def test_a_quiet_check_in_that_recommends_is_not_quiet(r):
    job = SimpleNamespace(sent_by=butler.FOLLOW_SENT_BY, status="done", result=butler.QUIET, id="q", texts=[],
                          store_session_id=r.s["id"], events=[{"type": "text", "text": butler.QUIET}])
    assert butler.quiet_end(job)
    job.events.append({"type": "recommendations", "card": "q"})
    assert not butler.quiet_end(job) and "recommends" in butler.last_words(job)
    assert "butler_recommend" in butler.follow_prompt([])


def test_a_butler_on_another_machine_is_asked_there(r, monkeypatch):
    calls = []
    monkeypatch.setattr(butler, "_remote", lambda s: ("arda", "there"))
    monkeypatch.setattr(butler, "_forward", lambda s, m, sub, body=None, timeout=12: calls.append((m, sub)) or (
        {"cards": [{"id": "k", "rows": []}], "can_start": True}, 200))
    multi_api.get("butler/recs", {"session": [r.s["id"]]}, CHAT)
    press(r, "r1")
    press(r, "r1", what="dismiss")
    save(r, "r1", "words")
    assert calls == [("GET", f"butler/recs?session={r.s['id']}"), ("POST", "butler/recs/start"), ("POST", "butler/recs/dismiss"),
                     ("POST", "butler/recs/note")]
    import re
    run = [rx for m, rx in node_peer._RUN if m == "POST"]
    assert all(any(re.fullmatch(rx, f"butler/recs/{w}") for rx in run) for w in ("start", "dismiss", "note"))
    assert not any(re.fullmatch(rx, "butler/recs/x") for rx in run)
    assert not any(re.fullmatch(rx, "spinoffs/start") for rx in run)            # nothing else opened


def test_telegram_shows_enough_to_decide_and_its_buttons_go_once(r, monkeypatch):
    from bridge import config, dispatch
    a, z = offered(r, item(r, "First"), item(r, "Second"))
    text, keys = recs.phone(r.s, card=r.job.id)
    for words in ("First", "The panel shows the wrong machine's files.", "task #1 “Show designs on remote chats”", "reads local files"):
        assert words in text
    datas = [k["callback_data"] for row in keys["inline_keyboard"] for k in row]
    assert all(len(d.encode()) <= 64 for d in datas) and len(datas) == 7
    said, edits = [], []
    monkeypatch.setattr(dispatch, "answer_cb", lambda i, t="": said.append(t))
    monkeypatch.setattr(dispatch, "edit", lambda c, m, t, k=None: edits.append((t, k)))
    monkeypatch.setattr(config, "ALLOWED_CHAT_IDS", {CHAT})
    dispatch._recs_callback({"id": "1", "from": {"id": 999}}, CHAT, 5, datas[0])
    assert said == [""] and not board(r)                                       # a stranger's tap
    me = {"id": "1", "from": {"id": CHAT}}
    dispatch._recs_callback(me, CHAT, 5, datas[3])                             # dismiss the second
    dispatch._recs_callback(me, CHAT, 5, datas[0])
    dispatch._recs_callback(me, CHAT, 5, datas[0])
    dispatch._recs_callback(me, CHAT, 5, datas[6])                             # an old Start all: nothing left
    assert [t["title"] for t in board(r)] == ["First"]
    assert "started as task #2" in edits[-1][0] and "Second — dismissed" in edits[-1][0] and edits[-1][1] is None
    assert "Nothing on the card is left" in said[-1]


def test_a_missing_origin_read_honestly(r):
    v = provenance.view(None, r.s["id"], 5.0)
    assert (v["known"], v["at"], v["task"], v["finding"]) == (False, 5.0, None, None)
    assert provenance.words("", None, [], r.s["id"]) == ""
