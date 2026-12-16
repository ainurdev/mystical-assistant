"""route: the rules that pick Matt Pocock's /command for a prompt, and the next
step once a flow step ends. Facts in, one route out: no model, no network, only a
tmp project dir for the one thing the rules look at (.mystical/tickets/*/*.md). One section drives POST /local/route, the
endpoint behind the SKILL ROUTER switch, the way tests/test_commands.py drives its routes;
the last pins the two run-time fixes in bridge/runner.py (the grill note, _with_images).
Run: python -m pytest tests/test_route.py -v"""

import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from bridge import aifeatures, commands, config, route, runner  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402

NS = "mattpocock-skills:"
CMDS = {NS + s: f"matt's {s}" for s in (
    "ask-matt", "code-review", "diagnosing-bugs", "grill-me", "grill-with-docs", "handoff",
    "implement", "implement-spec", "improve-codebase-architecture", "prototype", "research",
    "retro", "setup-matt-pocock-skills", "tdd", "teach", "to-spec", "to-tickets", "triage",
    "wait-what", "wayfinder")}
CMDS["compact"] = "compact the conversation"
CMDS["code-review"] = "the CLI's builtin review, a different skill"

FEATURE = "add a weekly digest: every friday at 17:00, one message that sums up what each session shipped this week"
TRACEBACK = 'Traceback (most recent call last):\n  File "x.py", line 3'
BUG = "the TURNS tab is empty after a bridge restart, find out why"
REVIEW = "review the changes in the last commit for bugs"
LONG = ("The sidebar lists every session under its project, and when a project has many sessions the names run "
        "together on narrow windows. People keep asking why two rows look identical, so I want to sort out how "
        "those rows read.")


def flow(skill, rest=""):
    """The prompt a flow step was sent as."""
    return f"/{NS}{skill} {rest}".strip()


GRILL = flow("grill-with-docs", "add X")
TICKETS = flow("to-tickets")


@pytest.fixture
def root(tmp_path):
    """An empty project."""
    return str(tmp_path)


def go(root, text="", *, prompts=(), status="done", ctx=None, first=False, cmds=CMDS, off=(), ticketruns=False):
    return route.pick(text, prompts=list(prompts), last_status=status, ctx_tokens=ctx,
                      first=first, cmds=cmds, root=root, off=frozenset(off), ticketruns=ticketruns)


def tickets(root, *names, feat="feat", at=None):
    """What /to-tickets leaves behind: .mystical/tickets/<feat>/<names>. Returns the dir, relative to root."""
    rel = f".mystical/tickets/{feat}"
    d = os.path.join(root, rel)
    os.makedirs(d)
    for n in names:
        open(os.path.join(d, n), "w").close()
    if at:
        os.utime(d, (at, at))
    return rel


# ── typed text → a start route ────────────────────────────────────────────────

@pytest.mark.parametrize("text, first, skill, auto", [
    (FEATURE, True, "grill-with-docs", True),
    (FEATURE, False, "grill-with-docs", False),
    (TRACEBACK, True, "diagnosing-bugs", True),
    (REVIEW, True, "code-review", False),  # Matt's, never the CLI's builtin; outside the safe set: a suggestion even first
    # a prompt that starts like a feature beats a weak bug signal, never a hard one
    ("add retry when the upload fails", True, "grill-with-docs", True),
    ("add a guard because the export crashes with a traceback", True, "diagnosing-bugs", True),
])
def test_start(root, text, first, skill, auto):
    r = go(root, text, first=first)
    assert (r["name"], r["auto"], r["kind"]) == (NS + skill, auto, "start")
    assert r["desc"] == CMDS[NS + skill]
    assert (r["arg"], r["fresh"]) == ("", False)


def test_review_beats_diagnosing_bugs(root):
    assert go(root, "review the diff, the build is broken")["name"] == NS + "code-review"


@pytest.mark.parametrize("text", [
    "  /review the changes in the last commit for bugs",  # a rule would take it, but it is already a command
    "",
    "rename the prototype field in the store",  # a mention, not a request
])
def test_nothing_to_route(root, text):
    assert go(root, text, first=True) is None


def test_alts(root):
    alts = go(root, FEATURE)["alts"]
    assert [a["name"] for a in alts] == [NS + "prototype", NS + "implement", NS + "grill-me"]
    assert set(alts[0]) == {"name", "desc", "why"} and alts[0]["desc"] == CMDS[NS + "prototype"]
    assert [a["name"] for a in go(root, BUG)["alts"]] == [NS + "tdd"]
    assert go(root, "write it up as a spec")["alts"] == []
    without = {k: v for k, v in CMDS.items() if k != NS + "prototype"}
    assert [a["name"] for a in go(root, FEATURE, cmds=without)["alts"]] == [NS + "implement", NS + "grill-me"]


# ── short replies: the 12-character minimum, and the whole-message exceptions ─

def test_a_start_rule_needs_twelve_characters(root):
    assert go(root, "add a field", first=True) is None  # 11
    assert go(root, "add a button", first=True)["name"] == NS + "grill-with-docs"  # 12


@pytest.mark.parametrize("text", ["i dont understand that."])
def test_wait_what_after_a_finished_turn(root, text):
    r = go(root, text)
    assert (r["name"], r["kind"], r["auto"]) == (NS + "wait-what", "start", False)
    assert r["why"] == "re-pitch the last answer in plain words"
    assert go(root, text, status="error") is None
    assert go(root, text, status=None) is None


# ── inside a grill flow: the text is an answer to the interview ───────────────

def test_inside_a_grill_flow_the_next_moves_still_fire(root):
    assert go(root, "write it up as a spec", prompts=[GRILL])["name"] == NS + "to-spec"
    assert go(root, "prototype three looks for the card", prompts=[GRILL])["name"] == NS + "prototype"


@pytest.mark.parametrize("prompt, text", [
    (GRILL, "the sync fails when the list is empty"),                       # diagnosing-bugs would match
    (GRILL, "go with option B"),                  # an answer: only a bare go is the way out
    (flow("grill-me", "the digest"), LONG),
])
def test_inside_a_grill_flow_answers_do_not_route(root, prompt, text):
    assert go(root, text, prompts=[prompt]) is None


def test_wait_what_fires_inside_a_grill_flow(root):
    # Matt: use it mid-conversation, inside any other skill
    prompt = flow("grill-me", "the digest")
    r = go(root, "huh?", prompts=[prompt])
    assert (r["name"], r["kind"], r["auto"]) == (NS + "wait-what", "start", False)
    assert go(root, "huh?", prompts=[prompt], status="error") is None


@pytest.mark.parametrize("text", ["Go!", "sounds good, build it"])
def test_go_ahead_inside_a_grill_flow_routes_to_implement(root, text):
    # the way out of the interview: the answer is "enough, build it", a suggestion, never auto
    r = go(root, text, prompts=[GRILL])
    assert (r["name"], r["kind"], r["auto"]) == (NS + "implement", "start", False)
    assert r["why"] == "build it here, test-first"


def test_go_ahead_means_implement_only_inside_a_grill_flow(root):
    assert go(root, "implement it now")["name"] == NS + "grill-with-docs"
    assert go(root, "implement it now", prompts=[GRILL])["name"] == NS + "implement"


def test_a_later_step_ends_the_grill_flow(root):
    # to-spec came after the grill: the thread is no longer answering the interview
    assert go(root, "we need a retry too", prompts=[GRILL, flow("to-spec")])["name"] == NS + "grill-with-docs"


# ── the pack is not there ─────────────────────────────────────────────────────

def test_not_installed(root):
    # only the CLI's own: its builtin code-review is a different skill and is never picked
    assert go(root, REVIEW, first=True, cmds={"compact": "", "code-review": "builtin"}) is None


def test_not_installed_next_step(root):
    only = {k: v for k, v in CMDS.items() if k != NS + "to-spec"}
    assert go(root, "", prompts=[GRILL], cmds=only) is None
    assert go(root, "", prompts=[GRILL], ctx=162_000, cmds=only) is None  # no compact toward a step it can't take


def test_an_uninstalled_rule_is_skipped_not_fatal(root):
    # "review ... fails" would be code-review; with it missing the next rule that fits answers
    only = {k: v for k, v in CMDS.items() if k != NS + "code-review"}
    assert go(root, "review why the build fails", cmds=only)["name"] == NS + "diagnosing-bugs"


# ── auto ──────────────────────────────────────────────────────────────────────

def test_auto_needs_a_first_prompt_or_a_flow_step_that_just_ended(root):
    step = flow("research", "how others do it")
    assert go(root, FEATURE, first=True)["auto"] is True
    assert go(root, FEATURE, prompts=[step])["auto"] is True                    # right after a flow step ended
    assert go(root, FEATURE, prompts=[step], status="error")["auto"] is False   # it did not end well
    assert go(root, FEATURE, prompts=[step], status="stopped")["auto"] is False  # you stopped it: not done
    assert go(root, FEATURE, prompts=[step, "and the old ones"])["auto"] is False  # a follow-up inside the thread
    assert go(root, FEATURE, prompts=["fix the typo in the README"])["auto"] is False  # no flow command at all


def test_off_autopick(root):
    r = go(root, FEATURE, first=True, off={"autopick"})
    assert (r["name"], r["auto"]) == (NS + "grill-with-docs", False)


def test_off_nextstep(root):
    # AUTO NEXT STEPS off: the step doesn't start by itself, so the ghost offers it
    assert go(root, "", prompts=[GRILL], off={"nextstep"})["name"] == NS + "to-spec"
    assert go(root, FEATURE, off={"nextstep"})["name"] == NS + "grill-with-docs"  # typed routes stay


def test_with_tickets_on_the_ghost_offers_no_ticket_steps(root):
    issues = tickets(root, "01-a.md", "02-b.md")
    assert go(root, "", prompts=[TICKETS], ticketruns=True) is None        # BUILD runs them
    assert go(root, "", prompts=[flow("implement", f"{issues}/01-a.md")], ticketruns=True) is None
    assert go(root, "", prompts=[flow("to-spec")], ticketruns=True)["name"] == NS + "to-tickets"
    assert go(root, "", prompts=[flow("implement", "the digest card")], ticketruns=True)["name"] == NS + "retro"


def test_off_smartzone(root):
    assert go(root, "", prompts=[GRILL], ctx=162_000, off={"smartzone"})["name"] == NS + "to-spec"


# ── the next step, from the last flow command ─────────────────────────────────

def test_next_after_grill(root):
    r = go(root, "", prompts=[GRILL], ctx=90_000)
    assert (r["name"], r["kind"], r["auto"], r["fresh"], r["arg"]) == (NS + "to-spec", "next", False, False, "")
    assert r["why"] == "many sessions of work: write it up"
    assert r["alts"] == [{"name": NS + "implement", "desc": CMDS[NS + "implement"],
                          "why": "or build it here if one session holds it"}]
    assert go(root, "", prompts=[flow("grill-me", "x")])["name"] == NS + "to-spec"
    assert go(root, "  \n", prompts=[GRILL])["name"] == NS + "to-spec"  # nothing typed but whitespace
    # after the spec, the tickets
    r = go(root, "", prompts=[flow("to-spec")])
    assert (r["name"], r["kind"], r["fresh"]) == (NS + "to-tickets", "next", False)


def test_next_after_grill_past_the_smart_zone_compacts_first(root):
    r = go(root, "", prompts=[GRILL], ctx=162_000)
    assert (r["name"], r["kind"], r["auto"], r["fresh"]) == ("compact", "next", False, False)
    assert r["arg"] == "keep the decisions so far; next: /to-spec"
    assert r["why"] == "162k is past the 150k smart zone"
    assert r["desc"] == CMDS["compact"]


@pytest.mark.parametrize("ctx, name", [(149_999, NS + "to-spec"), (150_000, "compact")])
def test_next_the_smart_zone_starts_at_150k(root, ctx, name):
    assert go(root, "", prompts=[GRILL], ctx=ctx)["name"] == name


def test_next_without_compact_listed_goes_straight_to_the_step(root):
    cmds = {k: v for k, v in CMDS.items() if k != "compact"}
    assert go(root, "", prompts=[GRILL], ctx=162_000, cmds=cmds)["name"] == NS + "to-spec"


def test_next_does_not_outlive_the_flow_commands_turn(root):
    step = flow("diagnosing-bugs", "x")
    assert go(root, "", prompts=[step])["name"] == NS + "retro"
    # typed replies came after it: the flow has moved on, so its next step would be a stale ghost
    assert go(root, "", prompts=[step, "still empty", "ok"]) is None


def test_next_compacts_only_at_a_real_boundary(root):
    assert go(root, "", prompts=[GRILL], ctx=162_000)["name"] == "compact"
    # a grill that ended on typed answers is mid-interview, not at a boundary, and the answers don't hide it
    assert go(root, "", prompts=[GRILL, "weekly", "yes, one message"], ctx=162_000)["name"] == NS + "to-spec"
    # a /compact never hides the step before it, and there is no second compact right after one
    # (the context size can still read stale right after compacting)
    assert go(root, "", prompts=[GRILL, "/compact keep the decisions so far; next: /to-spec"], ctx=30_000)["name"] \
        == NS + "to-spec"
    prompts = [flow("to-spec", "x"), "/compact keep the decisions so far; next: /to-tickets"]
    assert go(root, "", prompts=prompts, ctx=162_000)["name"] == NS + "to-tickets"


def test_next_after_tickets_opens_the_first_one_in_a_fresh_session(root):
    issues = tickets(root, "01-a.md", "02-b.md", ".DS_Store", "00-notes.txt")  # only *.md are tickets
    r = go(root, "", prompts=[TICKETS])
    assert (r["name"], r["kind"], r["auto"]) == (NS + "implement", "next", False)
    assert (r["arg"], r["fresh"], r["why"]) == (f"{issues}/01-a.md", True, "#01 has no blockers")
    assert r["arg"] == ".mystical/tickets/feat/01-a.md"
    # a fresh session starts clean: no compact first, however big this one is
    assert go(root, "", prompts=[TICKETS], ctx=200_000)["name"] == NS + "implement"


def test_next_after_tickets_takes_the_newest_issues_dir(root):
    tickets(root, "01-mid.md", feat="a-mid", at=2_000)
    new = tickets(root, "01-new.md", "02-more.md", feat="b-new", at=3_000)
    tickets(root, "01-old.md", feat="c-old", at=1_000)
    assert go(root, "", prompts=[TICKETS])["arg"] == f"{new}/01-new.md"


def test_next_after_tickets_with_no_tickets_to_name(root):
    # no ticket dir, an unknown project, a root that does not exist, then an empty issues dir
    for where in (root, None, "/no/such/dir"):
        r = go(where, "", prompts=[TICKETS])
        assert (r["name"], r["arg"], r["fresh"]) == (NS + "implement", "", False)
    assert go(root, "", prompts=[TICKETS], ctx=162_000)["name"] == "compact"  # not fresh: it can compact
    tickets(root)
    assert go(root, "", prompts=[TICKETS])["arg"] == ""


def test_next_after_implement_with_no_ticket_dir_to_walk_is_the_retro(root):
    # an unknown project, a dir that is gone, and a NUL byte (the path comes from a prompt,
    # and os.listdir raises ValueError on one)
    assert go(None, "", prompts=[flow("implement", ".mystical/tickets/feat/01-a.md")])["name"] == NS + "retro"
    assert go(root, "", prompts=[flow("implement", ".mystical/tickets/gone/01-a.md")])["name"] == NS + "retro"
    assert go(root, "", prompts=[flow("implement", ".mystical/tickets/a\x00b/01-a.md")])["name"] == NS + "retro"


def test_next_after_tickets_in_a_root_with_glob_characters(tmp_path):
    proj = str(tmp_path / "proj[1]")
    issues = tickets(proj, "01-a.md", "02-b.md")
    r = go(proj, "", prompts=[TICKETS])
    assert r["arg"] == f"{issues}/01-a.md"


def test_next_after_tickets_when_an_issues_dir_vanishes_before_its_mtime_is_read(root, monkeypatch):
    new = tickets(root, "01-new.md", feat="a-new", at=3_000)
    tickets(root, "01-gone.md", feat="b-gone", at=4_000)  # the newest, but gone by the time it is measured
    real = os.path.getmtime

    def getmtime(path):
        if "b-gone" in path:
            raise FileNotFoundError(path)
        return real(path)

    monkeypatch.setattr(os.path, "getmtime", getmtime)
    assert go(root, "", prompts=[TICKETS])["arg"] == f"{new}/01-new.md"


def test_next_after_implement_walks_the_tickets_in_order(root):
    issues = tickets(root, "01-a.md", "02-b.md", "03-notes.txt")
    r = go(root, "", prompts=[flow("implement", f"{issues}/01-a.md please, test-first")])
    assert (r["name"], r["kind"], r["fresh"]) == (NS + "implement", "next", True)
    assert (r["arg"], r["why"]) == (f"{issues}/02-b.md", "#02 is next")
    r = go(root, "", prompts=[flow("implement", f"{issues}/02-b.md")])
    assert (r["name"], r["arg"], r["fresh"]) == (NS + "retro", "", False)
    assert r["why"] == "look back: what would have made this easier"


def test_next_retro(root):
    r = go(root, "", prompts=[flow("diagnosing-bugs", "the empty TURNS tab")])
    assert (r["name"], r["kind"], r["auto"], r["fresh"]) == (NS + "retro", "next", False, False)
    assert r["why"] == "look back: what would have made this easier"


def test_next_only_after_a_turn_that_is_done(root):
    assert go(root, "", prompts=[GRILL], status="error") is None


@pytest.mark.parametrize("prompts", [["see /mattpocock-skills:grill-with-docs for details"],  # mentioned, not run
                                     [flow("research", "x")]])
def test_next_needs_a_flow_step_that_has_a_next(root, prompts):
    assert go(root, "", prompts=prompts) is None


# ── POST /local/route: the endpoint behind the SKILL ROUTER switch ────────────

def handler():
    h = dash.Handler.__new__(dash.Handler)
    box = {}
    h._json = lambda obj, code=200: box.update(obj=obj, code=code)
    return h, box


def post(monkeypatch, body, *, off=(), listed=CMDS):
    """The endpoint's answer with every switch on except the keys in `off`.
    `listed` ({name: description}) is what the project's `/` list holds."""
    monkeypatch.setattr(aifeatures, "enabled", lambda key: key not in off)
    monkeypatch.setattr(commands, "available", lambda project=None: [
        {"name": n, "description": d, "scope": "plugin"} for n, d in listed.items()])
    h, box = handler()
    h._post_api("/local/route", body)
    assert box["code"] == 200
    return box["obj"]


@pytest.fixture
def repo(tmp_path, monkeypatch):
    """A project the endpoint can resolve (it lives under BASE_PATH) that never ran
    Returns it as the dashboard names projects."""
    base = os.path.realpath(str(tmp_path))
    monkeypatch.setattr(config, "BASE_PATH", base)
    os.mkdir(os.path.join(base, "app"))
    return "/app"


def test_endpoint_routes_a_prompt(monkeypatch):
    got = post(monkeypatch, {"text": FEATURE, "first": True})["route"]
    assert (got["name"], got["desc"], got["auto"]) == (NS + "grill-with-docs", CMDS[NS + "grill-with-docs"], True)
    assert post(monkeypatch, {"text": FEATURE})["route"]["auto"] is False  # not a first prompt: a suggestion


def test_endpoint_reads_the_flow_the_last_turn_and_the_context_size(monkeypatch):
    body = {"text": "", "prompts": [GRILL], "last_status": "done"}
    assert post(monkeypatch, body)["route"]["name"] == NS + "to-spec"
    assert post(monkeypatch, {**body, "last_status": "error"}) == {"route": None}
    assert post(monkeypatch, {**body, "ctx_tokens": 162_000})["route"]["name"] == "compact"
    # prompts that are not strings are dropped
    assert post(monkeypatch, {**body, "prompts": [GRILL, None, 7]})["route"]["name"] == NS + "to-spec"


def test_endpoint_offers_only_what_the_project_lists(monkeypatch):
    assert post(monkeypatch, {"text": FEATURE}, listed={"compact": "x"}) == {"route": None}


def test_endpoint_lists_the_commands_for_the_resolved_project(monkeypatch, repo, tmp_path):
    asked = []

    def available(project=None):
        asked.append(project)
        return []
    monkeypatch.setattr(aifeatures, "enabled", lambda key: True)
    monkeypatch.setattr(commands, "available", available)
    h, _ = handler()
    h._post_api("/local/route", {"project": repo, "text": FEATURE})
    h._post_api("/local/route", {"project": "/elsewhere", "text": FEATURE})   # not a project here
    assert asked == [os.path.join(os.path.realpath(str(tmp_path)), "app"), None]


def test_endpoint_reads_the_sessions_own_checkout(monkeypatch, repo, tmp_path):
    # a worktree session's tickets, tracker and project skills are in its checkout, not the project's
    base = os.path.realpath(str(tmp_path))
    wt = os.path.join(base, ".worktrees", "app", "feat")
    os.makedirs(wt)
    listed, picked = [], []
    monkeypatch.setattr(aifeatures, "enabled", lambda key: True)
    monkeypatch.setattr(commands, "available", lambda project=None: listed.append(project) or [])
    monkeypatch.setattr(route, "pick", lambda text, **kw: picked.append(kw["root"]))
    h, _ = handler()
    for cwd in (wt, os.path.dirname(base), os.path.join(base, "gone"), None):  # inside; outside BASE_PATH; missing; none
        h._post_api("/local/route", {"project": repo, "cwd": cwd, "text": FEATURE})
    app = os.path.join(base, "app")
    assert listed == picked == [wt, app, app, app]


def test_router_off_routes_nothing(monkeypatch):
    assert post(monkeypatch, {"text": FEATURE, "first": True}, off=("router",)) == {"route": None}


def test_each_sub_switch_that_is_off_reaches_pick(monkeypatch):
    seen = []
    monkeypatch.setattr(route, "pick", lambda text, **kw: seen.append(kw["off"]))
    for sub in route.SUBS:
        post(monkeypatch, {"text": FEATURE}, off={sub})
    post(monkeypatch, {"text": FEATURE})
    assert seen == [frozenset({sub}) for sub in route.SUBS] + [frozenset()]


def test_the_tickets_switch_reaches_pick(monkeypatch):
    seen = []
    monkeypatch.setattr(route, "pick", lambda text, **kw: seen.append(kw["ticketruns"]))
    from bridge import flowsettings   # no flow in the session: BUILD's TICKETS (flow-gear 05)
    for on in (False, True):
        flowsettings.change({"flow": "build", "key": "tickets", "value": on})
        post(monkeypatch, {"text": FEATURE})
    assert seen == [False, True]


def test_the_sub_switches_pick_obeys_are_the_registered_ones():
    """A key in route.SUBS that aifeatures doesn't register would read as off for
    good, and the rule behind it would never fire."""
    subs = {f["key"] for f in aifeatures.FEATURES if f.get("parent") == "router"}
    # AUTO NEXT STEPS is paths' (the ghost shows either way), TICKETS a pick() argument of its own
    assert subs - {"nextstep", "ticketruns"} == set(route.SUBS)


def test_a_body_that_cannot_be_read_or_a_rule_that_raises_is_no_route(monkeypatch):
    assert post(monkeypatch, {"text": FEATURE, "prompts": 5}) == {"route": None}

    def boom(*args, **kwargs):
        raise RuntimeError("boom")
    monkeypatch.setattr(route, "pick", boom)
    assert post(monkeypatch, {"text": FEATURE}) == {"route": None}


# ── bridge/runner.py: the two run-time fixes every surface's turn picks up ─────

def test_grill_note_rides_every_run_only_while_grill_cards_is_on(monkeypatch):
    monkeypatch.setattr(aifeatures, "enabled", lambda key: key == "grillcards")
    prompt = runner._compose_system_prompt()
    assert runner._GRILL_NOTE in prompt
    assert prompt == runner._compose_system_prompt()    # constant per run: the prompt cache
    monkeypatch.setattr(aifeatures, "enabled", lambda key: False)
    assert runner._GRILL_NOTE not in runner._compose_system_prompt()


ATTACHED = "The user attached file(s); open them before responding: /u/a.png"


# Review Focus 1: the CLI runs a skill only when the prompt starts with its /name, so a leading command stays first.
@pytest.mark.parametrize("prompt, want", [
    ("hi", ATTACHED + "\n\nhi"),                                             # a plain prompt: the note first, as ever
    ("/mattpocock-skills:retro", "/mattpocock-skills:retro " + ATTACHED),    # a bare command has no args to trail
    ("/compact keep this\n\nand this",
     "/compact " + ATTACHED + "\n\nkeep this\n\nand this"),                  # the args stay as typed
    ("/compact\nkeep this", "/compact " + ATTACHED + "\n\nkeep this"),       # the command may end at a newline
])
def test_with_images_exact_shapes(prompt, want):
    assert runner._with_images(prompt, ["/u/a.png"]) == want


def test_with_images_without_files_returns_the_prompt_as_typed():
    prompt = "/mattpocock-skills:grill-with-docs add X"
    assert runner._with_images(prompt, []) == prompt


def test_the_spec_beside_the_tickets_is_no_ticket(root):
    # 01 and 02 are done and gone: the first ticket is named by its own number
    issues = tickets(root, "03-a.md", "04-b.md", "SPEC.md")
    r = go(root, "", prompts=[TICKETS])
    assert (r["arg"], r["why"]) == (f"{issues}/03-a.md", "#03 has no blockers")
    assert go(root, "", prompts=[flow("implement", f"{issues}/04-b.md")])["name"] == NS + "retro"


# --- REVIEW and AUDIT (ponytail's, bridge/paths.py): the path says what's next ----------

PONY = dict(CMDS, **{"ponytail:ponytail-review": "quality review", "ponytail:ponytail-audit": "quality audit"})


def test_a_pending_review_is_offered_where_the_prompts_would_offer_retro(root):
    r = route.pick("", prompts=[flow("implement", "x")], last_status="done", ctx_tokens=None, first=False,
                   cmds=PONY, root=root, flow_next=("ponytail-review", "the work on this path"))
    assert (r["name"], r["arg"], r["kind"], r["auto"]) == ("ponytail:ponytail-review", "the work on this path", "next", False)


def test_after_a_ponytail_step_the_path_names_the_next(root):
    prompts = [flow("implement", "x"), "/ponytail:ponytail-review the work on this path"]
    r = route.pick("", prompts=prompts, last_status="done", ctx_tokens=None, first=False, cmds=PONY, root=root,
                   flow_next=("retro", ""))
    assert r["name"] == NS + "retro"
    assert go(root, prompts=prompts, cmds=PONY) is None            # the prompts alone see no boundary there


def test_a_pending_matt_step_is_still_the_prompts_call_and_an_unlisted_review_is_none(root):
    r = route.pick("", prompts=[flow("diagnosing-bugs", "x")], last_status="done", ctx_tokens=None, first=False,
                   cmds=PONY, root=root, flow_next=("to-spec", ""))
    assert r["name"] == NS + "retro"                                  # _next's pick, not the hint
    r = route.pick("", prompts=[flow("implement", "x")], last_status="done", ctx_tokens=None, first=False,
                   cmds=CMDS, root=root, flow_next=("ponytail-review", ""))
    assert r is None                                                  # no ponytail listed, no review offered
