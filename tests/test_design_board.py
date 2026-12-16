"""Design boards: pages on disk, comments, the tools an agent calls."""
import json
import os
import shutil
import subprocess
import time

import pytest

from bridge import aifeatures, chat_images, config, design_audit, design_board as db, experimental, gateway, gateway_tools as gt, multi_api, store

PAGE = "<!doctype html><html><head><title>t</title></head><body><h1>Hello</h1></body></html>"


@pytest.fixture
def repo(tmp_path, monkeypatch):
    root = tmp_path / "proj"
    root.mkdir()
    subprocess.run(["git", "init", "-q", str(root)], check=True)
    monkeypatch.setattr(config, "BASE_PATH", str(tmp_path))
    return str(root.resolve())


def test_a_board_keeps_pages_in_the_project(repo):
    meta = db.put(repo, repo, {"title": "Home page!", "pages": [{"name": "A · Calm", "html": PAGE, "direction": "calm"}, {"name": "B", "html": PAGE}]})
    assert meta["id"] == "home-page" and [p["name"] for p in meta["pages"]] == ["A · Calm", "B"]
    d = os.path.join(repo, ".mystical", "design", "home-page")
    assert os.path.isfile(os.path.join(d, "board.json")) and os.path.isfile(os.path.join(d, "a-calm.html"))
    assert open(os.path.join(repo, ".mystical", ".gitignore")).read().strip() == "*"


def test_updating_a_board_adds_and_keeps_pages(repo):
    db.put(repo, repo, {"title": "Home", "pages": [{"name": "A", "html": PAGE}]})
    meta = db.put(repo, repo, {"board": "home", "title": "", "pages": [{"name": "B", "html": PAGE}, {"name": "A", "html": PAGE + "x"}]})
    assert [p["name"] for p in meta["pages"]] == ["A", "B"] and meta["title"] == "Home"


@pytest.mark.parametrize("spec,word", [
    ({"title": "T"}, "pages"), ({"title": "T", "pages": [{"html": PAGE}]}, "name"), ({"title": "T", "pages": [{"name": "A"}]}, "html"),
    ({"title": "T", "pages": [{"name": "A", "file": "/etc/passwd"}]}, "isn't an HTML file"),
    ({"title": "T", "pages": [{"name": "A", "file": "nope.html"}]}, "isn't an HTML file"),
    ({"title": "T", "pages": [{"name": str(i), "html": PAGE} for i in range(db.MAX_PAGES + 1)]}, "holds"),
    ({"title": "T", "pages": [{"name": "A", "html": "x" * (db.MAX_PAGE_BYTES + 1)}]}, "MB"),
])
def test_refusals_say_what_to_change(repo, spec, word):
    with pytest.raises(db.Refused, match=word):
        db.put(repo, repo, spec)


def test_a_file_outside_the_project_isnt_served(repo, tmp_path, monkeypatch):
    other = tmp_path.parent / f"outside-{time.time_ns()}.html"
    other.write_text(PAGE)
    with pytest.raises(db.Refused):
        db.put(repo, repo, {"title": "T", "pages": [{"name": "A", "file": str(other)}]})
    os.remove(other)


def test_polling_sees_edits_to_the_file_and_keeps_versions(repo):
    f = os.path.join(repo, "page.html")
    open(f, "w").write(PAGE)
    db.put(repo, repo, {"title": "Home", "pages": [{"name": "A", "file": "page.html"}]})
    first, _ = db.poll(repo, {"board": "home"})
    assert first["html"] == PAGE and first["version"] == 1 and first["pages"][0]["file"] == "page.html"
    same, _ = db.poll(repo, {"board": "home", "have": first["hash"]})
    assert "html" not in same
    open(f, "w").write(PAGE.replace("Hello", "Bye"))
    next_, _ = db.poll(repo, {"board": "home", "have": first["hash"]})
    assert "Bye" in next_["html"] and next_["version"] == 2 and next_["versions"] == [1, 2]
    assert "Hello" in db.read_version(repo, "home", "A", 1)
    assert db.read_version(repo, "home", "A", 99) is None


def test_old_versions_are_let_go(repo, monkeypatch):
    monkeypatch.setattr(db, "KEEP", 3)
    f = os.path.join(repo, "page.html")
    open(f, "w").write(PAGE)
    db.put(repo, repo, {"title": "Home", "pages": [{"name": "A", "file": "page.html"}]})
    for i in range(6):
        open(f, "w").write(PAGE + str(i))
        db.poll(repo, {"board": "home"})
    assert db.versions(repo, "home", "A") == [5, 6, 7]


def test_a_gone_page_and_board_say_so(repo):
    f = os.path.join(repo, "page.html")
    open(f, "w").write(PAGE)
    db.put(repo, repo, {"title": "Home", "pages": [{"name": "A", "file": "page.html"}]})
    os.remove(f)
    assert db.poll(repo, {"board": "home"})[0]["missing"] is True
    assert db.poll(repo, {"board": "other"})[1] == 404
    assert db.poll(repo, {"board": "../../x"})[1] == 404


def test_local_images_are_inlined_and_only_images_from_the_project(repo, tmp_path):
    open(os.path.join(repo, "pic.png"), "wb").write(b"\x89PNG")
    open(os.path.join(repo, "secret.txt"), "w").write("x")
    html = '<img src="pic.png"><img src="secret.txt"><img src="/etc/passwd"><img src="https://x.io/a.png"><img src="data:image/png;base64,AA">'
    db.put(repo, repo, {"title": "Home", "pages": [{"name": "A", "html": "x"}]})
    out = db._inline_images(html, repo, repo)
    assert 'src="data:image/png;base64,iVBORw==' in out and 'src="secret.txt"' in out and 'src="/etc/passwd"' in out
    assert 'src="https://x.io/a.png"' in out


def test_comments_saved_edited_sent_and_removed(repo):
    db.put(repo, repo, {"title": "Home", "pages": [{"name": "A", "html": PAGE}]})
    c = {"id": "c1", "kind": "comment", "page": "A", "text": "too heavy", "x": 10.26, "y": 20, "selector": "h1", "about": "h1", "styles": {"fontSize": "48px"}}
    rows = db.edit_comments(repo, {"board": "home", "put": c})[0]["comments"]
    assert rows[0]["status"] == "open" and rows[0]["x"] == 10.3 and rows[0]["styles"] == {"fontSize": "48px"}
    rows = db.edit_comments(repo, {"board": "home", "put": {**c, "text": "lighter"}})[0]["comments"]
    assert len(rows) == 1 and rows[0]["text"] == "lighter"
    assert db.edit_comments(repo, {"board": "home", "sent": ["c1"]})[0]["comments"][0]["status"] == "sent"
    assert db.edit_comments(repo, {"board": "home", "drop": "c1"})[0]["comments"] == []


def test_a_drawing_may_have_no_words_and_a_tweak_keeps_its_values(repo):
    db.put(repo, repo, {"title": "Home", "pages": [{"name": "A", "html": PAGE}]})
    rows = db.edit_comments(repo, {"board": "home", "put": {"id": "d", "kind": "draw", "page": "A", "text": "", "points": [[1, 2], [3, 4], "bad"]}})[0]["comments"]
    assert rows[0]["points"] == [[1.0, 2.0], [3.0, 4.0]] and rows[0]["text"] == ""
    rows = db.edit_comments(repo, {"board": "home", "put": {"id": "t", "kind": "tweak", "page": "A", "changes": [{"prop": "color", "from": "red", "to": "blue"}]}})[0]["comments"]
    assert rows[1]["changes"] == [{"prop": "color", "from": "red", "to": "blue"}]
    assert db.edit_comments(repo, {"board": "nope", "put": {"id": "x"}})[1] == 404


def test_listing_and_deleting_only_the_boards_own_folder(repo):
    f = os.path.join(repo, "page.html")
    open(f, "w").write(PAGE)
    db.put(repo, repo, {"title": "Home", "pages": [{"name": "A", "file": "page.html"}]})
    db.edit_comments(repo, {"board": "home", "put": {"id": "c", "page": "A", "text": "x"}})
    got = db.listed(repo)[0]["boards"]
    assert got[0]["id"] == "home" and got[0]["open"] == 1
    assert db.delete(repo, "../..")[1] == 404 and db.delete(repo, "nope")[1] == 404
    assert db.delete(repo, "home")[1] == 200
    assert os.path.isfile(f) and db.listed(repo)[0]["boards"] == []


# ---- what's already decided, and references ---------------------------------------------

def test_context_says_what_to_reuse(repo):
    os.makedirs(os.path.join(repo, "src", "components"))
    open(os.path.join(repo, "DESIGN.md"), "w").write("Calm and bookish.")
    open(os.path.join(repo, "src", "a.css"), "w").write(":root { --ink: #111; --gap: 8px; }")
    open(os.path.join(repo, "src", "components", "Card.tsx"), "w").write("x")
    subprocess.run(["git", "-C", repo, "add", "-A"], check=True)
    said = design_audit.context(repo)
    assert "Calm and bookish." in said and "--ink: #111" in said and "Card" in said


def test_context_offers_a_design_file_when_there_is_none(repo):
    assert "No DESIGN.md" in design_audit.context(repo)


@pytest.mark.parametrize("url", ["http://localhost:8790/", "http://127.0.0.1/", "http://10.0.0.1/", "http://169.254.169.254/", "file:///etc/passwd", "nope"])
def test_a_reference_is_a_public_page(repo, url):
    out, code = design_audit.reference(repo, {"url": url})
    assert code == 400 and "public" in out["error"]


def test_a_reference_can_be_a_picture_in_the_project(repo):
    open(os.path.join(repo, "like.png"), "wb").write(b"\x89PNG")
    out, code = design_audit.reference(repo, {"image": "like.png", "note": "this calm"})
    assert code == 200 and out["reference"]["path"] == "like.png" and design_audit.references(repo)[0]["note"] == "this calm"
    assert design_audit.reference(repo, {"image": "/etc/passwd"})[1] == 404


def _critic_answer(repo, monkeypatch, reply, a=None):
    db.put(repo, repo, {"title": "Home", "pages": [{"name": "A", "html": PAGE}]})
    monkeypatch.setattr(aifeatures, "enabled", lambda key: True)
    monkeypatch.setattr(design_audit, "inspect", lambda root, a: ("facts", []))
    seen = {}

    def fake(chat_id, prompt, **kw):
        seen.update(kw, prompt=prompt)
        return reply, None, None, False
    monkeypatch.setattr(design_audit.runner, "run_blocking", fake)
    a = {"board": "home", "page": "A", **(a or {})}
    assert design_audit.critique(repo, a, 1)["state"] == "running"
    for _ in range(100):
        got = design_audit.critique(repo, a, 1)
        if got["state"] != "running":
            break
        time.sleep(0.02)
    return got, seen


def test_the_critic_reads_only_and_lists_problems_most_severe_first(repo, monkeypatch):
    fixes = [{"severity": s, "heuristic": "Consistency and standards", "where": f"w{i}", "fix": "f"}
             for i, s in enumerate(["P3", "P1", "nope", "P0", "P2", "P1", "P3", "P2", "P3", "P0"])]
    del fixes[2]["severity"]
    reply = "```json\n" + json.dumps({"scores": {"design": 4}, "verdict": "tidy, no ideas", "fixes": fixes}) + "\n```"
    got, seen = _critic_answer(repo, monkeypatch, reply)
    assert got["state"] == "done" and got["verdict"] == "tidy, no ideas" and "scores" not in got
    assert [f["severity"] for f in got["fixes"]] == ["P0", "P0", "P1", "P1", "P2", "P2", "P3", "P3"]
    assert seen["permission_mode"] == "plan" and seen["skip_pack"] is True and seen["model"] == "sonnet"
    assert "skeptical" in seen["prompt"] and "Nielsen" in seen["prompt"] and "Score 1-10" not in seen["prompt"]
    assert "Template look" not in seen["prompt"]


def test_a_problem_with_no_known_severity_ranks_last():
    got = design_audit._parse_critique(json.dumps({"verdict": "v", "fixes": [{"where": "a", "fix": "x"}, {"severity": "p2", "where": "b", "fix": "y"}]}))
    assert [(f["where"], f.get("severity")) for f in got["fixes"]] == [("b", "P2"), ("a", None)]


def test_an_answer_cached_before_problems_still_opens(session, repo, monkeypatch):
    """One kept in memory from before the change: scores, fixes with no severity."""
    db.put(repo, repo, {"title": "Home", "pages": [{"name": "A", "html": PAGE}]})
    monkeypatch.setattr(aifeatures, "enabled", lambda key: True)
    key = f"{gt._design_root(session)}\nhome\nA"
    design_audit._critics[key] = {"state": "done", "scores": {"design": 4}, "verdict": "old", "fixes": [{"where": "h1", "fix": "bigger"}], "at": time.time()}
    try:
        out = json.loads(gt._critique_design(session, Job(), {"board": "home", "page": "A"})["content"][0]["text"])
    finally:
        design_audit._critics.pop(key, None)
    assert out == {"verdict": "old", "fixes": [{"where": "h1", "fix": "bigger"}]}


def test_bold_adds_the_template_look_and_expo_tells_in_an_expo_repo(repo, monkeypatch):
    reply = '{"verdict":"v","fixes":[]}'
    _, seen = _critic_answer(repo, monkeypatch, reply)
    _, seen = _critic_answer(repo, monkeypatch, reply, {"bold": True})  # not fresh: the plain answer above doesn't do
    assert "Template look" in seen["prompt"] and "purple gradients" in seen["prompt"] and "native-slop" not in seen["prompt"]
    open(os.path.join(repo, "package.json"), "w").write(json.dumps({"dependencies": {"expo": "~53"}}))
    _, seen = _critic_answer(repo, monkeypatch, reply, {"bold": True, "fresh": True})
    assert "native-slop" in seen["prompt"] and "Alert.alert" in seen["prompt"]
    _, seen = _critic_answer(repo, monkeypatch, reply, {"fresh": True})
    assert "Template look" not in seen["prompt"] and "native-slop" not in seen["prompt"]


def test_a_failed_bold_critique_is_kept_not_respawned(repo, monkeypatch):
    db.put(repo, repo, {"title": "Home", "pages": [{"name": "A", "html": PAGE}]})
    monkeypatch.setattr(aifeatures, "enabled", lambda key: True)
    runs = []

    def broken(root, a):
        runs.append(1)
        raise OSError("no browser")
    monkeypatch.setattr(design_audit, "inspect", broken)
    a = {"board": "home", "page": "A", "bold": True}
    design_audit.critique(repo, a, 1)
    for _ in range(100):
        got = design_audit.critique(repo, a, 1)
        if got["state"] != "running":
            break
        time.sleep(0.02)
    assert got == {**got, "state": "failed", "error": "no browser"} and design_audit.critique(repo, a, 1)["state"] == "failed"
    assert len(runs) == 1


def test_the_critic_is_off_with_its_switch(repo, monkeypatch):
    monkeypatch.setattr(aifeatures, "enabled", lambda key: False)
    assert design_audit.critique(repo, {"board": "home"}, 1)["state"] == "failed"


# ---- through the tools and routes --------------------------------------------------------

class Job:
    def __init__(self):
        self.id, self.events = f"j{time.time_ns()}", []

    def add(self, e):
        self.events.append(e)


@pytest.fixture
def session(repo, monkeypatch, tmp_path):
    monkeypatch.setattr(experimental, "_path", lambda: str(tmp_path / "experimental.json"))
    monkeypatch.setattr(experimental, "_cache", None)
    experimental.set_enabled(True)
    store.init()
    return store.create_session(config.DASH_CHAT_ID, "/p", cwd=repo)


def test_show_design_puts_the_button_on_the_turn(session, repo):
    job = Job()
    res = gt.call(session, job, "show_design", {"title": "Home", "pages": [{"name": "A", "html": PAGE}]})
    ev = job.events[0]
    assert ev["type"] == "design" and ev["board"] == "home" and ev["pages"] == ["A"] and ev["ref"] == "v1"
    assert "PREVIEW DESIGN" in res["content"][0]["text"] and "a.html" in res["content"][0]["text"]
    bad = gt.call(session, job, "show_design", {"title": "Home2"})
    assert bad["isError"] and len(job.events) == 1


def test_every_provider_has_the_design_tools(session):
    assert "show_design" in gateway.tool_names(session)
    assert {"design_context", "inspect_ui", "critique_design", "grab_style"} <= gt.HANDLED


def test_routes_are_behind_the_switch_and_the_owner(session, repo):
    db.put(repo, repo, {"title": "Home", "pages": [{"name": "A", "html": PAGE}]})
    chat, body = config.DASH_CHAT_ID, {"session_id": session["id"], "board": "home"}
    assert multi_api.post("chat/design", body, chat)[0]["title"] == "Home"
    assert multi_api.post("chat/design", body, 999999)[1] == 404
    assert multi_api.post("chat/design-boards", {"session_id": session["id"]}, chat)[0]["boards"][0]["id"] == "home"
    experimental.set_enabled(False)
    assert multi_api.post("chat/design", body, chat)[1] == 409


# ---- the app's live theme, and what the inspector is asked to look at ---------------------

@pytest.fixture
def theme_file(tmp_path, monkeypatch):
    monkeypatch.setattr(db, "_theme_path", lambda: str(tmp_path / "theme.json"))


def test_a_page_asks_for_the_live_theme_and_gets_it(repo, theme_file, monkeypatch):
    monkeypatch.setattr(db, "is_mystical", lambda root: True)
    assert db.save_theme({"theme": "flint-signal", "light": False, "tokens": {"--acc": "#9ade4a", "--panel": "#111"}})[1] == 200
    html = '<head><meta name="mystical-theme"><style>a{color:var(--acc)}</style></head>'
    out = db._with_theme(html, repo)
    assert ":root{--acc:#9ade4a;--panel:#111}" in out
    assert out.index("data-mystical-theme") < out.index("a{color")      # the page's own CSS still wins
    assert db._with_theme("<head></head>", repo) == "<head></head>"       # not asked: left alone


def test_the_theme_keeps_its_family(theme_file):
    """The Mystical browser's tray sets its type by it: AURORA's capitals, the others' sentence case."""
    db.save_theme({"theme": "osgiliath", "fam": "middle-earth", "tokens": {"--acc": "#6775de"}})
    assert db.theme()["fam"] == "middle-earth"
    db.save_theme({"theme": "osgiliath", "fam": "<b>", "tokens": {"--acc": "#6775de"}})
    assert db.theme()["fam"] == ""

def test_another_projects_design_is_its_own(repo, theme_file):
    """Mystical's theme says nothing about what you're building, even if a page asks for it."""
    db.save_theme({"theme": "flint-signal", "tokens": {"--acc": "#9ade4a"}})
    html = '<head><meta name="mystical-theme"></head>'
    assert not db.is_mystical(repo) and db._with_theme(html, repo) == html
    open(os.path.join(repo, "DESIGN.md"), "w").write("Calm and bookish.")
    said = design_audit.context(repo)
    assert "Calm and bookish." in said and "flint-signal" not in said and "#9ade4a" not in said and "mystical-theme" not in said


def test_mystical_is_known_by_where_the_bridge_runs_from():
    assert db.is_mystical(os.path.dirname(os.path.dirname(os.path.abspath(db.__file__))))
    assert not db.is_mystical(None)


@pytest.mark.parametrize("tokens", [{"--x": "red}</style><script>alert(1)</script>"}, {"--x": "a;b"}, {"color": "red"}, {"--a b": "red"}])
def test_a_theme_cant_break_out_of_its_style_block(theme_file, tokens):
    db.save_theme({"tokens": tokens})
    assert db.theme()["tokens"] == {}


def test_a_new_theme_reloads_a_page_without_a_new_version(repo, theme_file, monkeypatch):
    monkeypatch.setattr(db, "is_mystical", lambda root: True)
    db.save_theme({"tokens": {"--acc": "red"}})
    db.put(repo, repo, {"title": "Home", "pages": [{"name": "A", "html": '<head><meta name="mystical-theme"></head>'}]})
    first = db.poll(repo, {"board": "home"})[0]
    db.save_theme({"tokens": {"--acc": "blue"}})
    again = db.poll(repo, {"board": "home", "have": first["hash"]})[0]
    assert "--acc:blue" in again["html"] and again["version"] == first["version"]


def test_context_gives_the_theme_when_there_is_one(repo, theme_file, monkeypatch):
    monkeypatch.setattr(db, "is_mystical", lambda root: True)
    assert "wearing" not in design_audit.context(repo)
    db.save_theme({"theme": "flint-signal", "tokens": {"--acc": "#9ade4a"}})
    said = design_audit.context(repo)
    assert "flint-signal (dark)" in said and "--acc: #9ade4a" in said and "mystical-theme" in said


def test_the_theme_route_is_behind_the_switch(session, theme_file):
    body = {"theme": "x", "tokens": {"--acc": "red"}}
    assert multi_api.post("design-theme", body, config.DASH_CHAT_ID)[1] == 200
    experimental.set_enabled(False)
    assert multi_api.post("design-theme", body, config.DASH_CHAT_ID)[1] == 409


@pytest.fixture
def driver(repo, monkeypatch):
    db.put(repo, repo, {"title": "Home", "pages": [{"name": "A", "html": PAGE}]})
    calls = []

    def run(url, w, h, steps, mobile=False):
        calls.append({"url": url, "w": w, "h": h, "steps": steps, "mobile": mobile, "page": open(url[7:]).read()})
        audit = next((s["eval"] for s in steps if "eval" in s and "TOUCH" in s["eval"]), "")
        calls[-1]["audit"] = audit
        inner = [{"name": "div.list", "extra": 500}] if audit and "extra" in run.__dict__ else []
        return {"evals": [json.dumps({"width": w, "overflow": 0, "inner": inner, "cut": ["span.ok \"x\" is cut off by div.a"], "fonts": {"A": 1}})], "shots": []}
    monkeypatch.setattr(design_audit, "_run", run)
    return calls, run


def test_inspect_looks_at_phone_and_desktop_by_default(repo, driver):
    calls, _ = driver
    facts, _ = design_audit.inspect(repo, {"board": "home"})
    assert [(c["w"], c["mobile"]) for c in calls] == [(390, True), (1280, False)]
    assert "const TOUCH = true" in calls[0]["audit"] and "const TOUCH = false" in calls[1]["audit"]
    assert "Cut off and invisible" in facts and "<h1>Hello" in calls[0]["page"]


def test_given_widths_are_mouse_driven_unless_told(repo, driver):
    calls, _ = driver
    design_audit.inspect(repo, {"board": "home", "widths": [340, "x", 5, 500, 600, 700, 800]})
    assert [c["w"] for c in calls] == [340, 500, 600, 700] and not any(c["mobile"] for c in calls)
    calls.clear()
    design_audit.inspect(repo, {"board": "home", "widths": [340], "touch": True, "height": 900})
    assert calls[0]["mobile"] is True and calls[0]["h"] == 900
    with pytest.raises(db.Refused):
        design_audit.inspect(repo, {"board": "home", "widths": ["x"]})


def test_steps_come_first_and_selector_scopes_and_crops(repo, driver):
    calls, _ = driver
    design_audit.inspect(repo, {"board": "home", "widths": [340], "selector": ".panel", "steps": [{"click": "Open"}, {"shot": "theirs"}]})
    steps = calls[0]["steps"]
    assert steps[1] == {"click": "Open"} and "SCOPE = \".panel\"" in calls[0]["audit"]
    assert steps[-1] == {"shot": "340px", "full": False, "selector": ".panel"} and not any(s.get("shot") == "theirs" for s in steps)


def test_a_list_scrolling_inside_itself_gets_a_taller_picture(repo, driver):
    calls, run = driver
    run.extra = True
    facts, _ = design_audit.inspect(repo, {"board": "home", "widths": [340]})
    assert [c["h"] for c in calls] == [800, 1300] and "div.list scrolls inside itself, with 500px more" in facts


def test_the_temp_page_is_removed(repo, driver):
    calls, _ = driver
    design_audit.inspect(repo, {"board": "home", "widths": [340]})
    assert not os.path.exists(calls[0]["url"][7:])


def test_the_placing_hint_is_said_once_a_turn(session):
    job = Job()
    item = {"view": "stats", "title": "A", "items": [{"label": "a", "value": 1}]}
    first = gt.call(session, job, "show_data", item)["content"][0]["text"]
    second = gt.call(session, job, "show_data", item)["content"][0]["text"]
    assert "goes above your answer" in first and "goes above your answer" not in second and "[[view:v2]]" in second


# ---- reviews are offered, not run ----------------------------------------------------------

def test_offering_a_review_puts_a_card_on_the_turn(session):
    job = Job()
    res = gt.call(session, job, "offer_review", {"title": "Review the  retry change?", "focus": "src/retry.ts", "rounds": 9})
    ev = job.events[0]
    assert ev["type"] == "offer" and ev["title"] == "Review the retry change?" and ev["rounds"] == 5 and ev["kind"] == "code"
    assert "src/retry.ts" in ev["prompt"] and "at most 5 rounds" in ev["prompt"] and "Don't commit" in ev["prompt"]
    assert "after your final answer" in res["content"][0]["text"]


def test_a_design_review_goes_through_the_critic(session):
    job = Job()
    gt.call(session, job, "offer_review", {"title": "Review it?", "kind": "design", "rounds": 1, "focus": "board home"})
    assert "critique_design" in job.events[0]["prompt"] and "at most 1 round." in job.events[0]["prompt"]


def test_an_offer_needs_a_title_and_a_turn(session):
    job = Job()
    assert gt.call(session, job, "offer_review", {"title": "  "})["isError"] and not job.events
    assert gt.call(session, None, "offer_review", {"title": "x"})["isError"]


def test_agents_ask_when_its_complex_and_otherwise_go_ahead_normally(session):
    from bridge import prompt_pack, runner
    assert "offer_review" in gateway.tool_names(session)
    for text in (prompt_pack.SHOW, runner._EXPERIMENTAL_NOTE):
        assert "offer_review" in text and "complex enough" in text and "go ahead normally" in text
        assert "by yourself" not in text and "Never run" not in text


# ---- axe inside inspect_ui ------------------------------------------------------------------

AUDIT = json.dumps({"width": 340, "overflow": 0, "fonts": {"A": 1}})


@pytest.fixture
def axe_driver(repo, monkeypatch):
    """The driver faked: the axe eval answers with what `answer` holds."""
    db.put(repo, repo, {"title": "Home", "pages": [{"name": "A", "html": PAGE}]})
    calls, answer = [], {"value": json.dumps({"axe": []})}

    def run(url, w, h, steps, mobile=False):
        calls.append(steps)
        evals = [answer["value"] if "axe.run" in s["eval"] else AUDIT for s in steps if "eval" in s]
        return {"evals": evals, "shots": []}
    monkeypatch.setattr(design_audit, "_run", run)
    return calls, answer


def _axe_evals(steps):
    return [s["eval"] for s in steps if "eval" in s and "axe.run" in s["eval"]]


def test_axe_is_injected_at_every_width(repo, axe_driver):
    calls, _ = axe_driver
    design_audit.inspect(repo, {"board": "home", "widths": [340, 800, 1280]})
    src = open(design_audit._AXE, encoding="utf-8").read()
    assert len(calls) == 3
    for steps in calls:
        (ev,) = _axe_evals(steps)
        assert ev.startswith(src) and "wcag2aa" in ev and "wcag21aa" in ev and "wcag22aa" in ev
        # Before the audit: its facts are still the last eval, as callers' steps expect.
        assert "TOUCH" in [s for s in steps if "eval" in s][-1]["eval"]


def test_axe_violations_reach_the_facts(repo, axe_driver):
    _, answer = axe_driver
    answer["value"] = json.dumps({"axe": [
        {"id": "image-alt", "impact": "critical", "count": 1, "targets": ["img.hero"], "help": "Images must have alternative text"},
        {"id": "color-contrast", "impact": "serious", "count": 5, "targets": ["p.a", "p.b", "p.c"],
         "help": "Elements must meet minimum color contrast ratio thresholds"}]})
    facts, _ = design_audit.inspect(repo, {"board": "home", "widths": [340]})
    assert "image-alt (critical, 1 element: img.hero): Images must have alternative text" in facts
    assert "color-contrast (serious, 5 elements: p.a, p.b, p.c): Elements must meet" in facts
    assert "accessible" not in facts.replace("accessibility", "")


def test_a_selector_limits_axe_to_that_element(repo, axe_driver):
    calls, _ = axe_driver
    design_audit.inspect(repo, {"board": "home", "widths": [340], "selector": ".panel"})
    assert 'axe.run(".panel"' in _axe_evals(calls[0])[0]
    calls.clear()
    design_audit.inspect(repo, {"board": "home", "widths": [340]})
    assert "axe.run(document" in _axe_evals(calls[0])[0]


def test_a_clean_axe_run_says_only_part(repo, axe_driver):
    facts, _ = design_audit.inspect(repo, {"board": "home", "widths": [340]})
    assert "axe: no violations. Automated checks find only part of accessibility problems" in facts
    assert "accessible" not in facts.replace("accessibility", "")


@pytest.mark.parametrize("value", [None, json.dumps({"axe_error": "it ran out of time"}), "junk"])
def test_an_axe_that_failed_is_not_run_never_clean(repo, axe_driver, value):
    _, answer = axe_driver
    answer["value"] = value
    facts, _ = design_audit.inspect(repo, {"board": "home", "widths": [340]})
    assert "axe didn't run" in facts and "no violations" not in facts
    if value and "time" in value:
        assert "it ran out of time" in facts


def test_a_missing_axe_file_is_not_run(repo, axe_driver, monkeypatch):
    calls, _ = axe_driver
    monkeypatch.setattr(design_audit, "_AXE", "/nonexistent/axe.min.js")
    facts, _ = design_audit.inspect(repo, {"board": "home", "widths": [340]})
    assert not _axe_evals(calls[0]) and "axe didn't run" in facts and "no violations" not in facts


def _headless_shell() -> bool:
    d = os.path.expanduser("~/.cache/ms-playwright")
    return os.path.isdir(d) and any(n.startswith("chromium_headless_shell-") for n in os.listdir(d))


@pytest.mark.skipif(not shutil.which("node") or not _headless_shell(), reason="needs node and Chrome for Testing")
def test_the_real_axe_finds_a_missing_alt_and_low_contrast(repo, one_browser):
    page = ('<!doctype html><html lang="en"><head><title>t</title></head><body><main><h1>Hi</h1>'
            '<img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="40" height="40">'
            '<p style="color:#bbb;background:#fff">faint words here</p></main></body></html>')
    db.put(repo, repo, {"title": "Fixture", "pages": [{"name": "A", "html": page}]})
    facts, shots = design_audit.inspect(repo, {"board": "fixture", "widths": [800]})
    for sh in shots:
        shutil.rmtree(os.path.dirname(sh), ignore_errors=True)
    if "no headless chrome" in facts or "debug port" in facts:
        pytest.skip("Chrome for Testing didn't start here")
    assert "image-alt (critical" in facts and "color-contrast (serious" in facts, facts
