"""spawn_on_node's folder: resolved on the machine it is for, by its real routes, with projects
folders that differ between the two; what the card shows is what starts, and a patch from another
project stays out of the chat's own (bridge/node_helpers.py)."""

import json
import os
import subprocess
import threading
import time
from types import SimpleNamespace
from urllib.parse import parse_qs

import pytest

from bridge import (channel, config, experimental, gateway, node_client, node_helpers, node_run, node_trust,
                    profiles, roots, runner, store, tgask)
from bridge.dashboard import server as dash

store.init()
CHAT = config.DASH_CHAT_ID
GONDOR = {"id": "a" * 32, "name": "gondor", "level": "admin"}
KEY = "/projects/private/blu-sms-app"


def _git(cwd, *a):
    return subprocess.run(["git", "-C", str(cwd), "-c", "user.name=T", "-c", "user.email=t@x.invalid", *a],
                          check=True, capture_output=True, text=True).stdout


def _repo(d, name, origin):
    d.mkdir(parents=True)
    (d / name).write_text("one\n")
    _git(d, "init", "-q", "-b", "main")
    _git(d, "add", ".")
    _git(d, "commit", "-qm", f"first {name}")
    _git(d, "remote", "add", "origin", origin)
    return d


@pytest.fixture
def pair(monkeypatch, tmp_path):
    """gondor answers through the dashboard's real handlers, on its own projects folder. finance
    is only on this machine, blu-sms-app on both."""
    here = os.path.realpath(tmp_path / "arda")
    base = os.path.realpath(tmp_path / "gondor" / "srv")
    p = SimpleNamespace(base=base, finance=_repo(tmp_path / "arda" / "finance", "ledger.md", "https://github.com/lab/finance.git"),
                        blu_here=_repo(tmp_path / "arda" / KEY.strip("/"), "app.txt", "git@github.com:lab/blu-sms-app.git"),
                        calls=[], started=[], here=here, up=True, old=False)
    there = tmp_path / "gondor" / "srv" / KEY.strip("/")
    there.parent.mkdir(parents=True)
    _git(tmp_path, "clone", "-q", str(p.blu_here), str(there))
    _git(there, "remote", "set-url", "origin", "https://github.com/lab/blu-sms-app.git")
    p.blu = os.path.realpath(there)
    p.secret = tmp_path / "gondor" / "secret"
    p.secret.mkdir()
    os.symlink(p.secret, os.path.join(base, "escape"))
    monkeypatch.setattr(config, "BASE_PATH", here)     # gondor's own while it answers (api below)
    monkeypatch.setattr(roots, "_file", lambda: str(tmp_path / "roots.json"))
    monkeypatch.setattr(experimental, "_path", lambda: str(tmp_path / "experimental.json"))
    monkeypatch.setattr(experimental, "_cache", None)
    experimental.set_enabled(True)
    monkeypatch.setattr(profiles, "PATH", str(tmp_path / "profiles.json"))
    monkeypatch.setattr(dash, "_chat", lambda: CHAT)
    monkeypatch.setattr(runner, "notify_awaiting", lambda *a, **k: None)
    monkeypatch.setattr(runner, "_jobs", {})
    p.prefs = {}
    monkeypatch.setattr(node_trust, "read", lambda: {
        "id": "f" * 32, "remotes": [dict(GONDOR)],
        "peers": [{"id": "f" * 32, "kind": "mine", "level": "work", "network": "lan", "paired": 1.0}]})   # as gondor has it
    monkeypatch.setattr(node_trust, "remote", lambda n: dict(GONDOR) if n == GONDOR["id"] else None)
    monkeypatch.setattr(node_trust, "prefs", lambda: p.prefs)
    monkeypatch.setattr(node_client, "online", lambda n, max_age=20: p.up)

    def api(node, method, path, body=None, timeout=0, query=""):
        p.calls.append((path, body))
        if not p.up:
            raise node_client.NodeError("not answering")
        out = []
        h = dash.Handler.__new__(dash.Handler)
        h.headers, h._t0 = {"X-Mystical-Via-Node": "f" * 32}, None
        h._json = lambda d, code=200: out.append((d, code))
        with monkeypatch.context() as there_now:
            there_now.setattr(config, "BASE_PATH", base)
            h._get_api(path, parse_qs(query)) if method == "GET" else h._post_api(path, body)
        (d, code), = out
        if p.old and path == "/local/projects":
            d.pop("base")
        if code >= 400:
            raise node_client.NodeError(d.get("error") or str(code), code)
        return json.loads(json.dumps(d))
    monkeypatch.setattr(node_client, "api", api)
    monkeypatch.setattr(runner, "start_streaming_job",
                        lambda chat_id, prompt, imgs, **kw: p.started.append((prompt, kw)) or object())
    return p


def _chat(p, cwd=None, project="/finance", **kw):
    return store.create_session(CHAT, project, cwd=str(cwd or p.finance), **kw)


class _Job:
    def __init__(self, sid):
        self.id, self.store_session_id, self.chat_id = f"j{time.time_ns()}", sid, CHAT
        self.events, self.pending, self.tg_live, self.status = [], [], False, "running"
        self.exited = threading.Event()

    def add(self, ev):
        self.events.append(ev)

    def add_pending(self, e):
        self.pending.append(e)


def _spawn(s, a, scope=None, behavior="allow", meanwhile=None):
    """(what the agent is told, the card or None)."""
    job, seen, over = _Job(s["id"]), {}, threading.Event()

    def click():
        while not job.pending and not over.wait(0.01):
            pass
        if job.pending:
            seen["card"] = job.pending.pop()
            if meanwhile:
                meanwhile()
            gateway.answer_card(job, seen["card"], [{"header": "scope", "labels": [scope]}] if scope else None, behavior)
    t = threading.Thread(target=click, daemon=True)
    t.start()
    res = gateway._spawn_on_node(store.get_session(s["id"]), job,  # noqa: SLF001
                                 {"node": "gondor", "tasks": [{"brief": "look", "name": "looker"}], **a})
    over.set()
    t.join(20)
    return res["content"][0]["text"], seen.get("card")


def _there(s, i=-1):
    """The session gondor really makes for a helper: (its project, its cwd)."""
    kid = store.members_of(s["id"])[i]
    job = SimpleNamespace(node=GONDOR["id"], remote_sid=None)
    r = store.get_session(node_run._new_remote_session(job, kid["id"], node_run.remote_of(kid)[1]))  # noqa: SLF001
    assert r["origin"].startswith("node:")
    return r["project"], r["cwd"]


@pytest.mark.parametrize("form", ["full", "key", "relative", "remote key"])
def test_the_folder_the_agent_names_is_the_one_it_runs_in(pair, form):
    want = {"full": pair.blu, "key": KEY, "relative": KEY[1:], "remote key": f"@{GONDOR['id']}{KEY}"}[form]
    s = _chat(pair)
    said, card = _spawn(s, {"project": want})
    t = card["target"]
    assert (t["machine"], t["path"], t["how"]) == ("gondor", pair.blu, "explicit")
    assert pair.blu in card["detail"] and str(pair.finance) in t["why"], "the whole path, and where this chat is"
    assert f"looker started on gondor, in {pair.blu}, read only." in said
    assert _there(s) == (KEY, pair.blu)
    assert f"in {pair.blu}." in pair.started[0][0], "the helper is told its folder too"


@pytest.mark.parametrize("a,why", [
    ({}, "own project isn't on gondor"),
    ({"project": "/projects/nope"}, "has no folder"),
    ({"project": "/../secret"}, "has no folder"),
    ({"project": "/escape"}, "has no folder"),
    ({"project": "SECRET"}, "has no folder"),
    ({"project": "BLU_HERE"}, "has no folder"),
    ({"project": "/x\nFolder: /safe"}, "can't be shown"),
    ({"project": "@" + "c" * 32 + "/x"}, "another machine"),
    ({"project": ["/x"]}, "must be one path"),
    ({"cwd": KEY}, "no `cwd`"),
    ({"tasks": [{"brief": "x", "project": KEY}]}, "Task 1 has no `project`"),
])
def test_a_folder_it_cant_use_starts_nothing_and_shows_no_card(pair, a, why):
    a = {**a, **({"project": {"SECRET": str(pair.secret), "BLU_HERE": str(pair.blu_here)}.get(a["project"], a["project"])}
                 if isinstance(a.get("project"), str) else {})}
    s = _chat(pair)
    said, card = _spawn(s, a)
    assert why in said and "Nothing was started" in said and card is None
    assert not pair.started and not store.members_of(s["id"])
    if "has no folder" in why or "isn't on" in why:
        assert "gondor" in said and f"Its projects folder is {pair.base}" in said


def test_a_near_miss_names_the_folder_it_has_and_two_readings_are_asked_apart(pair):
    s = _chat(pair)
    assert f"It has {pair.blu}" in _spawn(s, {"project": "/blu-sms-app"})[0]
    os.makedirs(pair.base + pair.blu)      # the same text, read under its projects folder
    said, card = _spawn(s, {"project": pair.blu})
    assert "could be two folders" in said and card is None


def test_left_out_it_is_the_chats_own_project_mapped_or_at_the_same_place(pair):
    s = _chat(pair, project=KEY)
    assert _spawn(s, {})[1]["target"]["how"] == "same"
    assert _there(s) == (KEY, pair.blu)
    s = _chat(pair)
    pair.prefs["/finance"] = {"node": GONDOR["id"], "project": KEY}
    t = _spawn(s, {})[1]["target"]
    assert (t["how"], t["path"]) == ("mapped", pair.blu)
    pair.prefs["/finance"]["project"] = "/moved-away"
    said, card = _spawn(s, {})
    assert card is None and pair.base + "/moved-away" in said, "a stale mapping is said, not worked around"


def test_a_machine_that_is_off_or_too_old_to_say_starts_nothing(pair):
    s = _chat(pair)
    pair.old = True
    said, card = _spawn(s, {"project": KEY})
    assert "older Mystical" in said and card is None
    pair.up = False
    said, card = _spawn(s, {"project": KEY})
    assert "isn't answering" in said and card is None and not pair.started


def test_an_allow_is_for_the_folder_on_the_card(pair):
    other = os.path.join(pair.base, "other")
    os.makedirs(other)
    s = _chat(pair)

    def swap():
        os.rename(other, other + "2")
        os.symlink(pair.blu, other)
    said, _ = _spawn(s, {"project": "/other"}, meanwhile=swap, scope="chat")
    assert "changed while the card was open" in said and other in said and pair.blu in said and not pair.started
    assert "_nodes_at" not in store.parse_json(store.get_session(s["id"])["chat_config"]), "nor is it allowed from here on"
    # Allowed in this chat: that folder, however it is named, and no other.
    os.makedirs(os.path.join(pair.base, "third"))
    _spawn(s, {"project": KEY}, scope="chat")
    assert _spawn(s, {"project": pair.blu})[1] is None
    assert _spawn(s, {"project": "/third"}, behavior="deny")[1] is not None
    assert len(store.members_of(s["id"])) == 2, "each call makes helpers of its own"


def test_an_allow_from_before_folders_covers_only_the_chats_own_project(pair):
    s = _chat(pair, project=KEY)
    store.set_session_field(s["id"], "chat_config", json.dumps({"_nodes_ok": [GONDOR["id"]]}))
    assert _spawn(s, {})[1] is None
    assert _spawn(s, {"project": pair.blu}, behavior="deny")[1] is not None


def test_a_device_here_cant_send_work_on(pair):
    s = _chat(pair, origin="node:" + "c" * 32)
    said, card = _spawn(s, {"project": KEY})
    assert "can't send work on" in said and card is None and not pair.calls


def _write_there(s):
    m = store.parse_member(store.members_of(s["id"])[-1]["member"])
    assert "/gondor/srv/.worktrees/" in m["node_cwd"] and "/helper-" in m["node_cwd"], m["node_cwd"]
    with open(os.path.join(m["node_cwd"], "new.txt"), "w") as f:
        f.write("from gondor\n")
    return m


def test_a_writer_in_another_project_keeps_its_work_there(pair):
    s = _chat(pair)
    said, card = _spawn(s, {"project": pair.blu, "tasks": [{"brief": "edit", "name": "w", "write": True}]})
    assert card["target"]["path"] == pair.blu and "its own new git worktree" in card["target"]["use"]
    assert "can't apply its changes here" in said and "stay here, on your branch" in pair.started[0][0]
    m = _write_there(s)
    assert _there(s) == (KEY, m["node_cwd"]) and "another project" in node_helpers.result_note(m)
    before = _git(pair.finance, "status", "--porcelain", "--", ":!.mystical")
    out = channel.merge(store.get_session(s["id"]), "w")
    assert out.startswith("Not applied, and nothing was changed") and m["node_cwd"] in out
    assert not (pair.finance / "new.txt").exists(), "new files always fit: fitting isn't belonging"
    assert _git(pair.finance, "status", "--porcelain", "--", ":!.mystical") == before
    assert os.path.exists(os.path.join(m["node_cwd"], "new.txt")), "and its copy is still there"


@pytest.mark.parametrize("ahead", [False, True])
def test_a_writer_in_this_project_merges_by_its_commit_or_its_remote(pair, ahead):
    if ahead:     # a commit this machine doesn't have; the remotes (ssh here, https there) are one
        _git(pair.blu, "commit", "-q", "--allow-empty", "-m", "only on gondor")
    s = _chat(pair, cwd=pair.blu_here, project=KEY)
    said, _ = _spawn(s, {"project": KEY, "tasks": [{"brief": "edit", "name": "w", "write": True}]})
    assert "another project" not in said
    m = _write_there(s)
    out = channel.merge(store.get_session(s["id"]), "w")
    assert "are in your folder as uncommitted changes" in out, out
    assert (pair.blu_here / "new.txt").read_text() == "from gondor\n" and not os.path.exists(m["node_cwd"])


def test_a_helper_whose_folder_went_isnt_run_in_another(pair, monkeypatch):
    s = _chat(pair)
    _spawn(s, {"project": KEY, "tasks": [{"brief": "edit", "name": "w", "write": True}]})
    kid = store.members_of(s["id"])[-1]
    cwd = store.parse_member(kid["member"])["node_cwd"]
    rel = node_run.remote_of(kid)[1]
    _git(pair.blu, "worktree", "remove", "--force", cwd)
    job = SimpleNamespace(node=GONDOR["id"], remote_sid=None)
    with pytest.raises(node_client.NodeError, match="gondor has no folder for it"):
        node_run._new_remote_session(job, kid["id"], rel)  # noqa: SLF001
    r = store.create_session(CHAT, rel, origin="node:" + "f" * 32)["id"]
    with pytest.raises(node_client.NodeError, match="is gone there"):
        node_client.api(GONDOR["id"], "POST", "/local/run", {"prompt": "x", "session_id": r, "cwd": cwd})
    # An older machine opens its own pick instead of saying so: caught by what it opened.
    monkeypatch.setattr(node_client, "api", lambda *a, **k: {"session": {"id": "r1", "cwd": pair.blu}})
    with pytest.raises(node_client.NodeError, match="so nothing ran"):
        node_run._new_remote_session(job, kid["id"], rel)  # noqa: SLF001


def test_a_chat_pointed_at_another_folder_there_doesnt_resume_the_old_one(pair):
    s = _chat(pair)
    node_run.set_node(s, GONDOR["id"], KEY)
    node_run.remember_remote(s["id"], GONDOR["id"], "r1")
    s = store.get_session(s["id"])
    assert node_run.set_node(s, GONDOR["id"], KEY)["remote"] == {GONDOR["id"]: "r1"}
    assert node_run.set_node(s, GONDOR["id"], "/other")["remote"] == {}


def test_telegram_shows_the_machine_and_the_whole_folder(pair):
    s = _chat(pair)
    _, card = _spawn(s, {"project": KEY}, behavior="deny")
    html, kb, _, _ = tgask.message("Finance", card, "tok", None)
    assert "Start 1 helper on gondor?" in html and f"Machine: gondor\nFolder: {pair.blu}\n" in html
    assert [b["text"] for b in kb["inline_keyboard"][0]] == ["✓ Allow", "✕ Deny"]
    long = {**card, "detail": "Folder: /" + "x" * tgask.SHOWN}
    assert len(tgask.message("Finance", long, "tok", None)[1]["inline_keyboard"][0]) == 1, "not whole: no Allow"


def _origins(p, here, there):
    """Set each side's origin; None takes it away."""
    for d, url in ((p, here[0]), (here[1], there)):
        if url is None:
            subprocess.run(["git", "-C", str(d), "remote", "remove", "origin"], capture_output=True)
        else:
            _git(d, "remote", "set-url", "origin", url)


def _writer(p, cwd, there=KEY, s=None):
    """A writer in gondor's `there` for a chat in `cwd`, with a new file: (chat, member, what was said)."""
    s = s or _chat(p, cwd=cwd, project="/" + os.path.relpath(cwd, p.here))
    said, _ = _spawn(s, {**({"project": there} if there else {}), "tasks": [{"brief": "edit", "name": "w", "write": True}]})
    return s, _write_there(s), said


# The commit the writer starts from is in this machine's object store in every one of these.
@pytest.mark.parametrize("case,here,there", [
    ("fork", "https://github.com/me/blu-sms-app.git", "https://github.com/lab/blu-sms-app.git"),
    ("fetched", "https://github.com/lab/finance.git", "https://github.com/lab/blu-sms-app.git"),
    ("fetched", None, None),
    ("fetched to a branch", None, None),
    ("fork", "https://git.lab.invalid:8443/lab/app.git", "https://git.lab.invalid:9443/lab/app.git"),
    ("fork", "https://git.lab.invalid/lab/App.git", "https://git.lab.invalid/lab/app.git"),
    ("fork", "https://github.com/lab/blu-sms-app.git", None),
    ("fork", None, "https://github.com/lab/blu-sms-app.git"),
    ("fork", "/srv/git/app.git", "/srv/git/other.git"),
    ("fork", "https://github.com/lab/blu-sms-app.git", "https://me:hunter2/x@github.com/lab/blu-sms-app.git"),
])
def test_a_shared_commit_doesnt_make_two_repos_one_project(pair, case, here, there):
    top = pair.finance if case.startswith("fetched") else pair.blu_here
    if case == "fetched":
        _git(top, "fetch", "-q", pair.blu, "main")
    elif case == "fetched to a branch":
        _git(top, "fetch", "-q", pair.blu, "main:theirs")
    _origins(top, (here, pair.blu), there)
    s, m, said = _writer(pair, top)
    _git(top, "cat-file", "-e", m["node_base"])
    row = store.get_session(s["id"])
    before = _git(top, "status", "--porcelain", "--", ":!.mystical")
    review, out = channel.changes(row, "w"), channel.merge(row, "w")
    assert "new.txt" in review and "Full patch:" in review, "it can still be read"
    assert out.startswith("Not applied, and nothing was changed"), out
    assert m["node_cwd"] in out and m["node_branch"] in out and f"{m['short']}.patch" in out, "and says where it is"
    assert not (top / "new.txt").exists() and _git(top, "status", "--porcelain", "--", ":!.mystical") == before
    assert os.path.exists(os.path.join(m["node_cwd"], "new.txt")), "its worktree is still there"
    assert "can't apply its changes here" in said, "the agent hears it at the start, not only on a merge"
    kept = json.dumps([dict(r) for r in store.members_of(s["id"])], default=str)
    assert "hunter2" not in said + review + out + pair.started[0][0] + kept


@pytest.mark.parametrize("here,there", [
    ("git@github.com:Lab/Blu-SMS-app.git", "https://me:hunter2@github.com/lab/blu-sms-app"),
    ("ssh://git@git.lab.invalid:22/lab/app.git", "https://git.lab.invalid:443/lab/app"),
    ("https://git.lab.invalid:8443/lab/app.git", "https://GIT.lab.invalid:8443/lab/app"),
    ("/srv/git/app.git", "/srv/git/app.git"),
    (None, None),
])
def test_copies_of_one_project_still_merge(pair, here, there):
    _origins(pair.blu_here, (here, pair.blu), there)
    # This folder has gone on, on a branch of its own.
    _git(pair.blu_here, "switch", "-qc", "feature")
    _git(pair.blu_here, "commit", "-q", "--allow-empty", "-m", "only here")
    s, m, said = _writer(pair, pair.blu_here)
    out = channel.merge(store.get_session(s["id"]), "w")
    assert "are in your folder as uncommitted changes" in out and "another project" not in said, out
    assert (pair.blu_here / "new.txt").read_text() == "from gondor\n" and not os.path.exists(m["node_cwd"])
    assert "hunter2" not in json.dumps([dict(r) for r in store.members_of(s["id"])], default=str)


@pytest.fixture(params=[None, "/srv/git/template.git"], ids=["no origin", "one local origin"])
def twins(pair, tmp_path, request):
    """Two projects made from one template, with nothing in git to tell them apart: alpha/app here,
    beta/app on gondor, which hasn't left the template's commit."""
    seed = _repo(tmp_path / "template", "app.txt", "x")
    pair.alpha, pair.beta = tmp_path / "arda" / "alpha" / "app", os.path.join(pair.base, "beta", "app")
    for d in (pair.alpha, pair.beta):
        os.makedirs(os.path.dirname(d))
        _git(tmp_path, "clone", "-q", str(seed), str(d))
        _git(d, *(("remote", "set-url", "origin", request.param) if request.param else ("remote", "remove", "origin")))
    _git(pair.alpha, "commit", "-q", "--allow-empty", "-m", "alpha's own")
    return pair


def _refused(p, s, m, said, top):
    before = _git(top, "status", "--porcelain", "--", ":!.mystical")
    row = store.get_session(s["id"])
    review, out = channel.changes(row, "w"), channel.merge(row, "w")
    assert "Full patch:" in review and out.startswith("Not applied, and nothing was changed"), out
    assert not os.path.exists(os.path.join(top, "new.txt"))
    assert _git(top, "status", "--porcelain", "--", ":!.mystical") == before
    assert os.path.exists(os.path.join(m["node_cwd"], "new.txt")) and m["node_branch"] in out and m["node_cwd"] in out
    assert m["node_branch"] in _git(m["node_cwd"], "branch", "--list", m["node_branch"])
    why = "isn't set as this project's own"
    assert why in out and why in said and why in node_helpers.result_note(m), "said alike at the start, in the report and on a merge"


def _merged(s, m, said, top):
    out = channel.merge(store.get_session(s["id"]), "w")
    assert "are in your folder as uncommitted changes" in out and "another project" not in said, out
    assert os.path.exists(os.path.join(top, "new.txt")) and not os.path.exists(m["node_cwd"])


@pytest.mark.parametrize("named", ["key", "full"])
def test_two_projects_from_one_template_stay_apart(twins, named):
    s, m, said = _writer(twins, twins.alpha, "/beta/app" if named == "key" else twins.beta)
    assert m["node_path"] == twins.beta, "it runs where it was sent all the same"
    # A mapping made after that says nothing about this helper.
    twins.prefs["/alpha/app"] = {"node": GONDOR["id"], "project": "/beta/app"}
    node_run.set_node(store.get_session(s["id"]), GONDOR["id"], "/beta/app")
    _refused(twins, s, m, said, twins.alpha)


@pytest.mark.parametrize("by,there", [("project", None), ("project", "/beta/app"), ("chat", None), ("chat", "/beta/app")])
def test_a_local_copy_the_user_mapped_merges(twins, by, there):
    s = _chat(twins, cwd=twins.alpha, project="/alpha/app")
    if by == "project":
        twins.prefs["/alpha/app"] = {"node": GONDOR["id"], "project": "/beta/app"}
    else:
        node_run.set_node(s, GONDOR["id"], "/beta/app")     # it ran there once, and is back here
        node_run.remember_remote(s["id"], GONDOR["id"], "r1")
        node_run.set_node(store.get_session(s["id"]), "")
    s, m, said = _writer(twins, twins.alpha, there, s=s)
    twins.prefs.clear()     # it was this project when it started
    _merged(s, m, said, twins.alpha)


@pytest.mark.parametrize("there", [None, "/alpha/app", "FULL"])
def test_a_local_copy_at_the_same_key_merges(twins, there):
    os.makedirs(os.path.join(twins.base, "alpha"))
    os.rename(twins.beta, os.path.join(twins.base, "alpha", "app"))
    s, m, said = _writer(twins, twins.alpha, os.path.join(twins.base, "alpha", "app") if there == "FULL" else there)
    _merged(s, m, said, twins.alpha)


def test_the_same_key_is_no_match_for_a_chat_that_works_in_another_repo(twins):
    other = twins.alpha.parent / "other"
    _git(twins.alpha.parent, "clone", "-q", str(twins.alpha), str(other))
    _origins(other, (None if not _git(twins.alpha, "remote").strip() else "/srv/git/template.git", twins.beta),
             None if not _git(twins.beta, "remote").strip() else "/srv/git/template.git")
    s = _chat(twins, cwd=other, project="/alpha/app")
    twins.prefs["/alpha/app"] = {"node": GONDOR["id"], "project": "/beta/app"}
    s, m, said = _writer(twins, other, None, s=s)
    _refused(twins, s, m, said, other)


def test_a_match_is_for_the_repo_the_chat_was_in(twins):
    other = twins.alpha.parent / "other"
    _git(twins.alpha.parent, "clone", "-q", "-o", "tmp", str(twins.alpha), str(other))
    _git(other, "remote", "remove", "tmp")
    if _git(twins.alpha, "remote").strip():
        _git(other, "remote", "add", "origin", "/srv/git/template.git")
    twins.prefs["/alpha/app"] = {"node": GONDOR["id"], "project": "/beta/app"}
    s, m, _ = _writer(twins, twins.alpha, None)
    store.relocate(s["id"], str(other), "/alpha/other")
    out = channel.merge(store.get_session(s["id"]), "w")
    assert out.startswith("Not applied") and not (other / "new.txt").exists() and os.path.exists(m["node_cwd"])


def test_an_origin_nobody_could_read_applies_nothing_until_it_can(pair, monkeypatch):
    s, m, _ = _writer(pair, pair.blu_here)
    channel._set_state(store.members_of(s["id"])[-1]["id"], "done", node_remote=None)  # noqa: SLF001
    real = node_client.api

    def api(node, method, path, *a, **k):
        if path == "/local/sync/status":
            raise node_client.NodeError("not answering")
        return real(node, method, path, *a, **k)
    monkeypatch.setattr(node_client, "api", api)
    out = channel.merge(store.get_session(s["id"]), "w")
    assert out.startswith("Not applied") and os.path.exists(m["node_cwd"]) and not (pair.blu_here / "new.txt").exists()
    monkeypatch.setattr(node_client, "api", real)
    assert "uncommitted changes" in channel.merge(store.get_session(s["id"]), "w")


def test_a_remote_is_one_project_however_it_is_written():
    rid = node_helpers._remote_id  # noqa: SLF001
    for url in ("https://github.com/Lab/App.git", "https://user:tok@github.com/lab/app", "git@github.com:lab/app.git",
                "ssh://git@github.com:22/lab/app.git", "github.com:lab/app.git/", "https://github.com:443/lab/app"):
        assert rid(url) == "github.com/lab/app", url
    assert rid("") == ""
    for a, b in (("https://h.invalid:8443/a/b", "https://h.invalid/a/b"), ("https://h.invalid/a/B", "https://h.invalid/a/b"),
                 ("ssh://git@h.invalid:443/a/b", "https://h.invalid/a/b"), ("ann@h.invalid:app", "bob@h.invalid:app"),
                 ("/srv/git/App", "/srv/git/app"), ("/srv/a", "https://srv/a")):
        assert rid(a) and rid(b) and rid(a) != rid(b), (a, b)
    for odd in ("https://me:hunter2/x@h.invalid/a", "https://me:12/hunter2@h.invalid/a", "me:hunter2@h.invalid:a/b",
                "https://h.invalid/a?token=hunter2", "https://h.invalid/a%40hunter2", "ext::sh -c hunter2", "https://h.invalid:x/a",
                "https://h.invalid/a/../hunter2"):
        assert rid(odd) == "?", odd
