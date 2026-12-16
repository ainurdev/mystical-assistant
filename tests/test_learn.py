"""Unit tests for bridge.learn — per-turn lessons written into a repo's
.mystical/learn/. runner.run_blocking (which spawns `claude`) is stubbed;
everything else is real store / filesystem code.
Run: `python tests/test_learn.py`
"""

import os
import sys
import tempfile

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ.setdefault("TELEGRAM_BOT_TOKEN", "12345:TESTTOKEN")
os.environ.setdefault("ALLOWED_CHAT_IDS", "555")
os.environ.setdefault("BASE_PATH", "/tmp")
os.environ["BRIDGE_DB"] = os.path.join(tempfile.mkdtemp(), "t.db")

from bridge import aifeatures, browser, config, learn, runner, store  # noqa: E402

store.init()

LESSON = ("# Streaming Turns Over SSE\n\n**What changed** — added bridge/x.py.\n\n"
          "**The idea** — server-sent events are one-way and text-framed.\n")

CONCEPT_LESSON = ("# Streaming Turns Over SSE\n> concept: protocols & apis\n\n"
                  "**What changed** — added bridge/x.py.\n")


@pytest.fixture(autouse=True)
def _lessons_on(monkeypatch):
    """Lessons ship OFF (bridge/aifeatures.py); these tests are about what they
    do once switched on."""
    monkeypatch.setattr(aifeatures, "enabled", lambda k: k == "learn")


@pytest.fixture(autouse=True)
def _restore_run_blocking():
    orig = runner.run_blocking
    try:
        yield
    finally:
        runner.run_blocking = orig


@pytest.fixture()
def repo():
    return tempfile.mkdtemp()


def _session_with_turn(cwd, prompt="add SSE streaming", reply="Done — added bridge/x.py."):
    s = store.create_session(1, "/proj", cwd=cwd)
    tid = "turn-" + os.urandom(4).hex()
    store.start_turn(s["id"], tid, prompt, [])
    store.append_event(s["id"], tid, {"type": "tool", "name": "Write", "summary": "bridge/x.py"})
    store.append_event(s["id"], tid, {"type": "text", "text": reply})
    store.finish_turn(tid, "done", 0.0, 1)
    return store.get_session(s["id"]), tid


def _stub(text):
    runner.run_blocking = lambda *a, **k: (text, None, 0.0, False)


def _lesson(repo, text, **kw):
    sess, tid = _session_with_turn(repo, **kw)
    _stub(text)
    learn.generate_after_turn(1, sess, tid)


def test_writes_numbered_lessons_newest_first_and_reads_only_listed_ones(repo):
    _lesson(repo, f"```markdown\n{LESSON}```")          # a fenced reply is unwrapped
    got = learn.lessons(repo)
    assert len(got) == 1
    assert got[0]["file"] == "0001-streaming-turns-over-sse.md"
    assert got[0]["title"] == "Streaming Turns Over SSE"
    assert got[0]["concept"] == ""                      # no concept line, like the ones on disk
    body = learn.read(repo, got[0]["file"])
    assert body.startswith("# Streaming Turns Over SSE") and "```markdown" not in body
    assert "server-sent events" in body

    _lesson(repo, LESSON.replace("Streaming Turns Over SSE", "Lesson Number 2"))
    files = [ls["file"] for ls in learn.lessons(repo)]
    assert files == ["0002-lesson-number-2.md", "0001-streaming-turns-over-sse.md"]

    # `file` comes from the browser: only names actually listed are readable.
    assert learn.read(repo, "../../../etc/passwd") is None
    assert learn.read(repo, "../.gitignore") is None
    assert learn.read(repo, "nope.md") is None


def test_nothing_is_written_when_skipped_malformed_switched_off_or_failed(repo, monkeypatch):
    # Listing must not create .mystical/ in every repo the tab is opened on.
    assert learn.lessons(repo) == []
    assert not os.path.exists(os.path.join(repo, ".mystical"))

    _lesson(repo, "SKIP", prompt="what does this file do?")
    # No '# ' line means the model lost the format: nothing to name the file after.
    _lesson(repo, "Sure! Here is what I think you should learn about SSE today.")

    def boom(*a, **k):
        raise RuntimeError("claude is not installed")

    sess, tid = _session_with_turn(repo)
    runner.run_blocking = boom
    learn.generate_after_turn(1, sess, tid)      # must not raise
    assert learn.lessons(repo) == []

    monkeypatch.setattr(learn, "repo_enabled", lambda p: False)       # off for one repo
    _lesson(repo, LESSON)
    assert learn.lessons(repo) == []
    monkeypatch.setattr(learn, "repo_enabled", lambda p: True)
    monkeypatch.setattr(aifeatures, "enabled", lambda k: False)       # off globally
    _lesson(repo, LESSON)
    assert learn.lessons(repo) == []


# --- concepts and topics: the shelf the LEARN tab groups a lesson onto, and the
# free grouping inside it ------------------------------------------------------

TOPIC_LESSON = ("# Streaming Turns Over SSE\n> concept: protocols & apis\n"
                "> topic: server push\n\n**The idea** — one-way text frames.\n")


def test_concept_and_topic_lines_ride_with_the_lesson(repo):
    _lesson(repo, CONCEPT_LESSON)
    got = learn.lessons(repo)[0]
    assert got["concept"] == "protocols & apis"
    assert got["title"] == "Streaming Turns Over SSE"   # the tag is not the title

    # An invented shelf fragments the grouping into near-synonyms: better unsorted than wrong.
    _lesson(repo, "# A Title\n> concept: vibes\n\n**What changed** — x.\n")
    assert learn.lessons(repo)[0]["concept"] == ""

    _lesson(repo, TOPIC_LESSON)
    got = learn.lessons(repo)[0]
    assert got["topic"] == "server push" and got["concept"] == "protocols & apis"

    _lesson(repo, "# A Title\n> topic: server push\n\n**The idea** — x.\n")
    got = learn.lessons(repo)[0]
    assert got["topic"] == "server push" and got["concept"] == ""


def test_prompt_asks_for_a_topic_and_feeds_prior_ones(repo):
    _lesson(repo, TOPIC_LESSON)

    captured = {}

    def cap(chat, prompt, **k):
        captured["p"] = prompt
        return ("SKIP", None, 0.0, False)

    runner.run_blocking = cap
    sess, tid = _session_with_turn(repo)
    learn.generate_after_turn(1, sess, tid)

    assert "> topic:" in captured["p"]              # the format asks for one
    assert "server push" in captured["p"]           # prior topics are fed back


def test_all_lessons_span_repos_newest_first(repo, monkeypatch):
    """The ALL scope: one list across repos, each lesson naming its own, so the
    active session's repo can't carry a lesson off the screen."""
    other = tempfile.mkdtemp()
    names = [os.path.basename(repo), os.path.basename(other)]
    monkeypatch.setattr(config, "BASE_PATH", os.path.dirname(repo))
    monkeypatch.setattr(browser, "list_projects", lambda *a, **k: ["/" + n for n in names])
    assert learn.all_lessons() == []                # repos that never had one are skipped

    for cwd, text, when in ((repo, LESSON, 1000), (other, CONCEPT_LESSON, 2000)):
        _lesson(cwd, text)
        d = os.path.join(cwd, ".mystical", "learn")
        for n in os.listdir(d):         # pinned, or the two tie on a coarse fs
            os.utime(os.path.join(d, n), (when, when))

    got = learn.all_lessons()
    assert [ls["project"] for ls in got] == ["/" + names[1], "/" + names[0]]
    assert [ls["concept"] for ls in got] == ["protocols & apis", ""]


# --- backfill: tagging the lessons written before topics existed -------------

def test_backfill_tags_untagged_lessons_once(repo):
    _lesson(repo, LESSON)                           # no concept, no topic

    _stub("> concept: protocols & apis\n> topic: server push")
    assert learn.backfill(1, repo) == 1
    got = learn.lessons(repo)[0]
    assert got["concept"] == "protocols & apis"
    assert got["topic"] == "server push"
    body = learn.read(repo, got["file"])
    assert body.startswith("# Streaming Turns Over SSE\n> concept:")

    calls = []

    def count(*a, **k):
        calls.append(1)
        return ("> topic: x", None, 0.0, False)

    runner.run_blocking = count
    assert learn.backfill(1, repo) == 0             # second run is a no-op
    assert calls == []                              # and never reached the model


def test_backfill_keeps_an_existing_concept_and_rejects_one_off_the_list(repo):
    _lesson(repo, CONCEPT_LESSON)                   # 0001: concept present, no topic
    _lesson(repo, LESSON)                           # 0002: neither
    replies = iter(["> concept: vibes\n> topic: server push",      # 0002 first (newest)
                    "> concept: testing\n> topic: server push"])   # tries to flip 0001's shelf
    runner.run_blocking = lambda *a, **k: (next(replies), None, 0.0, False)
    assert learn.backfill(1, repo) == 2
    new, old = learn.lessons(repo)
    assert new["concept"] == "" and new["topic"] == "server push"     # the invented one is dropped
    assert old["concept"] == "protocols & apis" and old["topic"] == "server push"   # the original survives


def test_backfill_ignores_a_malformed_reply_and_a_lesson_with_no_heading(repo):
    """A file with no '# ' line has nowhere to put the tags: it must not be
    counted as tagged, or every future run re-sends it to the model."""
    _lesson(repo, LESSON)
    _stub("Sure! I think the concept is probably vibes.")
    assert learn.backfill(1, repo) == 0
    assert learn.lessons(repo)[0]["topic"] == ""    # file untouched

    p = os.path.join(repo, ".mystical", "learn", "0002-no-heading.md")
    with open(p, "w", encoding="utf-8") as f:
        f.write("just prose, no heading.\n")
    os.remove(os.path.join(repo, ".mystical", "learn", "0001-streaming-turns-over-sse.md"))
    _stub("> concept: testing\n> topic: server push")
    assert learn.backfill(1, repo) == 0
    with open(p, encoding="utf-8") as f:
        assert f.read() == "just prose, no heading.\n"    # untouched


def test_backfill_feeds_a_coined_topic_to_the_next_file(repo):
    """One run, two files: the topic coined for the first is offered to the
    second, so a run does not invent two names for one thing."""
    for _ in range(2):
        _lesson(repo, LESSON)

    seen = []

    def cap(chat, prompt, **k):
        seen.append(prompt)
        return ("> concept: testing\n> topic: drift guards", None, 0.0, False)

    runner.run_blocking = cap
    assert learn.backfill(1, repo) == 2
    assert "none yet" in seen[0]                    # nothing known on the first
    assert "drift guards" in seen[1]                # coined, then offered


# --- concept cards: a topic distilled once it recurs -------------------------

CARD = "# Copies Guarded By A Drift Test\n\n**The pattern** — copy, then guard.\n"


def _seed_topic(repo, n, topic="drift guards"):
    for i in range(n):
        _lesson(repo, f"# Lesson {i}\n> concept: testing\n> topic: {topic}\n\n**The idea** — x.\n")


def test_a_card_is_distilled_at_the_threshold_kept_while_current_and_redone_when_stale(repo, monkeypatch):
    monkeypatch.setattr(config, "BASE_PATH", os.path.dirname(repo))
    monkeypatch.setattr(browser, "list_projects",
                        lambda *a, **k: ["/" + os.path.basename(repo)])
    _seed_topic(repo, learn.CARD_MIN - 1)
    assert learn.list_cards() == []                 # no card below the threshold

    real = learn._maybe_card
    monkeypatch.setattr(learn, "_maybe_card", lambda *a: None)   # seed quietly
    _seed_topic(repo, 1)
    _stub(CARD)
    real(1, repo, "drift guards")

    cards = learn.list_cards()
    assert [c["file"] for c in cards] == ["drift-guards.md"]
    assert cards[0]["topic"] == "drift guards"
    assert cards[0]["concept"] == "testing"        # inherited from the instances
    body = learn.read_card("drift-guards.md")
    assert body.startswith("# Copies Guarded By A Drift Test\n> concept: testing\n> topic: drift guards")
    assert "**Seen in**" in body
    assert body.count("\n- /") == learn.CARD_MIN   # one deterministic link per instance

    def boom(*a, **k):
        raise AssertionError("a fresh card must not be re-distilled")

    runner.run_blocking = boom
    real(1, repo, "drift guards")                  # must not raise

    d = os.path.join(repo, ".mystical", "learn")
    future = os.path.getmtime(os.path.join(learn.cards_dir(), "drift-guards.md")) + 60
    for n in os.listdir(d):
        os.utime(os.path.join(d, n), (future, future))
    _stub(CARD.replace("guard.", "guard, loudly."))
    real(1, repo, "drift guards")
    assert "loudly" in learn.read_card("drift-guards.md")

    assert learn.read_card("../../../etc/passwd") is None
    assert learn.read_card("nope.md") is None


if __name__ == "__main__":
    sys.exit(pytest.main([__file__, "-q"]))
