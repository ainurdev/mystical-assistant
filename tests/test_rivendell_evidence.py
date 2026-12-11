"""Screenshots of an implementation's result on its PR and task (bridge/rivendell_evidence.py,
rivendell.Worker._attach_evidence)."""
import json
import os

from bridge import github, rivendell, rivendell_evidence, store  # conftest pins the env

store.init()

_INST = {"id": "i", "name": "i", "enable": True, "api_url": "http://rv", "token": "t", "ws_url": "",
         "model": "opus", "workdir": "", "review_timeout": 3600, "impl_timeout": 10800}
PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 32


def _shots(tmp_path, rid="r1", **files):
    d = tmp_path / ".mystical" / "evidence" / rid
    d.mkdir(parents=True, exist_ok=True)
    for name, data in files.items():
        (d / name.replace("__", ".")).write_bytes(data)
    return d


# --- the prompt ----------------------------------------------------------------

def test_the_note_names_its_folder_and_makes_it_git_ignored(tmp_path):
    text = rivendell_evidence.note(str(tmp_path), "r1")
    folder = tmp_path / ".mystical" / "evidence" / "r1"
    assert f"{folder}/" in text and folder.is_dir()
    assert (tmp_path / ".mystical" / ".gitignore").read_text() == "*\n"
    assert ".before.png" in text and ".after.png" in text
    assert "don't commit them" in text


def test_a_trusted_run_is_told_to_take_screenshots_before_the_operators_note(monkeypatch, tmp_path):
    w = rivendell.Worker(_INST)
    w._notes["r1"] = "Mind the footer."
    started = []
    monkeypatch.setattr(w, "_fetch_prompt", lambda kind_path, rid:
                        {"prompt": "Implement T26.", "repositoryFullName": "acme/app"})
    monkeypatch.setattr(w, "_find_checkout", lambda slug: str(tmp_path))
    monkeypatch.setattr(w, "_post_result", lambda *a: None)
    monkeypatch.setattr(w, "_start_run", lambda prompt, *a, **k: started.append(prompt))
    w._run_implementation("r1", "acme/app")
    p = started[0]
    assert p.index("goldfish") < p.index("Show the change") < p.index("Mind the footer.")


def test_a_locked_run_is_not_told_to_take_screenshots(monkeypatch, tmp_path):
    w = rivendell.Worker(_INST)
    started = []
    monkeypatch.setattr(w, "_fetch_prompt", lambda kind_path, rid:
                        {"prompt": "Implement T26.", "repositoryFullName": "acme/app", "untrusted": True})
    monkeypatch.setattr(w, "_find_checkout", lambda slug: str(tmp_path))
    monkeypatch.setattr(w, "_post_result", lambda *a: None)
    monkeypatch.setattr(w, "_start_run", lambda prompt, *a, **k: started.append(prompt))
    w._run_implementation("r1", "acme/app")
    assert "Show the change" not in started[0]


# --- reading the folder --------------------------------------------------------

def test_collect_takes_images_sorted_and_names_what_it_leaves(tmp_path):
    d = _shots(tmp_path, cart__after__png=PNG, cart__before__png=PNG, demo__webm=b"x", notes__txt=b"x")
    (d / "big.png").write_bytes(b"0" * (rivendell_evidence.MAX_BYTES + 1))
    os.symlink("/etc/hosts", d / "link.png")
    shots, skipped = rivendell_evidence.collect(str(tmp_path), "r1")
    assert [(n, m) for n, _, m in shots] == [("cart.after.png", "image/png"), ("cart.before.png", "image/png")]
    assert any(s.startswith("big.png: 11 MB") for s in skipped)
    assert any(s.startswith("demo.webm: a recording") for s in skipped)
    assert not any("link.png" in s or "notes.txt" in s for s in skipped)


def test_collect_without_a_folder_is_empty(tmp_path):
    assert rivendell_evidence.collect(str(tmp_path), "nope") == ([], [])


# --- the Markdown --------------------------------------------------------------

def test_a_before_and_after_make_one_row_and_a_lone_shot_stands_alone():
    sec = rivendell_evidence.section([("empty-cart.before.png", "u1"), ("empty-cart.after.png", "u2"),
                                      ("new_badge.png", "u3")], ["demo.webm: a recording"])
    assert "| ![empty cart, before](u1) | ![empty cart, after](u2) |" in sec
    assert "**new badge**\n\n![new badge](u3)" in sec
    assert "Not attached: demo.webm: a recording." in sec


def test_the_pr_section_is_replaced_not_stacked():
    body = rivendell_evidence.with_section("Did the thing.", "A")
    assert body.startswith("Did the thing.\n\n" + rivendell_evidence.OPEN)
    again = rivendell_evidence.with_section(body, "B")
    assert again.count(rivendell_evidence.OPEN) == 1 and "\nB\n" in again and "\nA\n" not in again
    assert again.startswith("Did the thing.")


def test_a_mark_quoted_in_the_text_is_not_the_section():
    # Found on PR #26: its description named the mark in prose ("between `<!-- mystical:evidence -->`
    # marks"), and a second run replaced everything from there to the section's end.
    body = rivendell_evidence.with_section(
        f"Puts it between `{rivendell_evidence.OPEN}` marks.\n\n## Tests\n- all green", "A")
    again = rivendell_evidence.with_section(body, "B")
    assert again.startswith(f"Puts it between `{rivendell_evidence.OPEN}` marks.\n\n## Tests\n- all green\n\n")
    assert "\nB\n" in again and "\nA\n" not in again


def test_update_pr_edits_the_body_through_gh(monkeypatch):
    calls, written = [], []

    def run(*args, **kw):
        calls.append(args[:3])
        if args[2] == "view":
            return 0, "Summary\n", ""
        written.append(open(args[args.index("--body-file") + 1]).read())
        return 0, "", ""
    monkeypatch.setattr(github, "_run", run)
    assert rivendell_evidence.update_pr("https://github.com/acme/app/pull/7", "SEC") == ""
    assert calls == [("gh", "pr", "view"), ("gh", "pr", "edit")]
    assert written[0].startswith("Summary\n\n" + rivendell_evidence.OPEN + "\nSEC\n")


def test_multipart_carries_the_file():
    body, ctype = rivendell_evidence.multipart("file", 'a"b.png', PNG, "image/png")
    boundary = ctype.split("boundary=")[1]
    assert body.startswith(f"--{boundary}\r\n".encode()) and body.endswith(f"--{boundary}--\r\n".encode())
    assert b'name="file"; filename="ab.png"' in body and PNG in body


# --- the worker ----------------------------------------------------------------

def _evidence_worker(monkeypatch, tmp_path, comment_fails=False):
    w = rivendell.Worker(_INST)
    sid = store.create_session(555, str(tmp_path))["id"]
    store.set_job(sid, {"kind": "impl", "task_id": "t1"})
    calls, uploads, prs = [], [], []

    def api(path, payload=None):
        calls.append((path, payload))
        if path.endswith("/comments") and comment_fails:
            raise OSError("down")
        return {"projectId": "b1"} if path == "/task-management/tasks/t1" else {}
    w._api = api
    w._api_upload = lambda path, body, ctype: uploads.append(path) or {"url": f"https://rv/i/{len(uploads)}"}
    monkeypatch.setattr(rivendell_evidence, "update_pr", lambda url, sec: prs.append((url, sec)) or "")
    return w, sid, calls, uploads, prs


def test_the_worker_puts_the_shots_on_the_pr_and_the_task(monkeypatch, tmp_path):
    _shots(tmp_path, cart__before__png=PNG, cart__after__png=PNG)
    w, sid, calls, uploads, prs = _evidence_worker(monkeypatch, tmp_path)
    text = "Done. https://github.com/acme/app/pull/7"
    assert w._attach_evidence(sid, str(tmp_path), "r1", text, "acme/app") == text
    assert uploads == ["/task-management/projects/b1/images"] * 2
    assert prs[0][0] == "https://github.com/acme/app/pull/7" and "| Before | After |" in prs[0][1]
    assert calls[-1] == ("/task-management/tasks/t1/comments", {"body": prs[0][1]})


def test_a_failed_comment_puts_the_shots_in_the_result(monkeypatch, tmp_path):
    _shots(tmp_path, cart__after__png=PNG)
    w, sid, _, _, _ = _evidence_worker(monkeypatch, tmp_path, comment_fails=True)
    out = w._attach_evidence(sid, str(tmp_path), "r1", "Done.", "acme/app")
    assert out.startswith("Done.\n\n### Screenshots") and "https://rv/i/1" in out


def test_no_shots_touch_nothing(monkeypatch, tmp_path):
    w, sid, calls, uploads, prs = _evidence_worker(monkeypatch, tmp_path)
    assert w._attach_evidence(sid, str(tmp_path), "r1", "Done.", "acme/app") == "Done."
    assert calls == uploads == prs == []


def test_a_failed_upload_never_fails_the_job(monkeypatch, tmp_path):
    _shots(tmp_path, cart__after__png=PNG)
    w, sid, _, _, prs = _evidence_worker(monkeypatch, tmp_path)

    def boom(*a):
        raise OSError("413")
    w._api_upload = boom
    out = w._attach_evidence(sid, str(tmp_path), "r1", "Done.", "acme/app")
    assert out == "Done.\n\nIts screenshots could not be attached: 413" and prs == []


def test_api_upload_posts_multipart_with_the_token(monkeypatch):
    w = rivendell.Worker(_INST)
    seen = {}

    class Resp:
        def __enter__(self): return self
        def __exit__(self, *a): return False
        def read(self): return json.dumps({"url": "https://rv/public/task-images/x"}).encode()

    def urlopen(req, timeout):
        seen.update(url=req.full_url, method=req.get_method(), auth=req.get_header("Authorization"),
                    ctype=req.get_header("Content-type"))
        return Resp()
    monkeypatch.setattr(rivendell.urllib.request, "urlopen", urlopen)
    assert w._api_upload("/task-management/projects/b1/images", b"x", "multipart/form-data; boundary=z") \
        == {"url": "https://rv/public/task-images/x"}
    assert seen["method"] == "POST" and seen["auth"] == "Bearer t" and seen["ctype"].startswith("multipart/")
    assert seen["url"].endswith("/task-management/projects/b1/images")
