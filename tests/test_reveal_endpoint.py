"""Right-click › Show in Finder (POST /local/files/reveal). The bridge points the OS
file manager at a path the browser sent, so the path is checked first: absolute, on
disk, and really inside the roots the dashboard already serves files from (BASE_PATH,
which holds UPLOAD_DIR). The command is an argv, never a shell, and on a Mac never
plain `open`, which would launch the file instead of showing it.
Run: python3 -m pytest tests/test_reveal_endpoint.py -q"""

import os
import subprocess
import sys
import tempfile


from bridge import config, startup
from bridge.dashboard import server as dash


def _file(*parts):
    p = os.path.join(*parts)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "wb") as f:
        f.write(b"x")
    return p


def test_a_file_folder_or_attachment_in_the_workspace_is_allowed():
    p = _file(config.BASE_PATH, "reveal_proj", "src", "a.ts")
    assert dash._reveal_target(p) == os.path.realpath(p)
    d = os.path.dirname(p)
    assert dash._reveal_target(d) == os.path.realpath(d)
    p = _file(config.UPLOAD_DIR, "reveal_job", "shot1.png")
    assert dash._reveal_target(p) == os.path.realpath(p)


def test_anything_else_is_refused(monkeypatch):
    for bad in (None, 3, ["/x"], "", "/a\x00b"):
        assert dash._reveal_target(bad) is None, bad
    _file(config.BASE_PATH, "reveal_rel", "a.ts")                   # relative, even where it resolves
    monkeypatch.chdir(config.BASE_PATH)
    assert dash._reveal_target("reveal_rel/a.ts") is None
    assert dash._reveal_target(os.path.join(config.BASE_PATH, "reveal_gone.png")) is None    # missing
    outside = tempfile.mkdtemp()                                    # a sibling of BASE_PATH
    assert dash._reveal_target(_file(outside, "x.txt")) is None
    sneaky = os.path.join(config.BASE_PATH, "..", os.path.basename(outside), "x.txt")
    assert os.path.exists(sneaky) and dash._reveal_target(sneaky) is None
    link = os.path.join(config.BASE_PATH, "reveal_link.txt")
    if not os.path.lexists(link):
        os.symlink(_file(tempfile.mkdtemp(), "x.txt"), link)
    assert dash._reveal_target(link) is None
    assert dash._reveal_target(_file(config.BASE_PATH + "-evil", "x.txt")) is None   # shares the prefix


def test_each_os_shows_it_in_its_file_manager(monkeypatch):
    """Mac selects it in Finder; Linux opens the containing folder; WSL selects it in
    Explorer by its Windows path."""
    monkeypatch.setattr(sys, "platform", "darwin")
    assert dash._reveal_argv("/w/a b.png") == ["open", "-R", "/w/a b.png"]
    monkeypatch.setattr(sys, "platform", "linux")
    monkeypatch.setattr(startup, "_wsl", lambda: False)
    assert dash._reveal_argv("/w/src/a.ts") == ["xdg-open", "/w/src"]
    monkeypatch.setattr(startup, "_wsl", lambda: True)
    win = r"\\wsl.localhost\Ubuntu\w\a b.png"
    asked = []
    monkeypatch.setattr(dash.subprocess, "run", lambda argv, **kw: asked.append(argv)
                        or subprocess.CompletedProcess(argv, 0, stdout=win + "\n", stderr=""))
    assert dash._reveal_argv("/w/a b.png") == ["/mnt/c/Windows/explorer.exe", "/select,", win]
    assert asked == [["wslpath", "-w", "/w/a b.png"]]


def _handler(monkeypatch):
    h = dash.Handler.__new__(dash.Handler)
    box = {"spawned": []}
    h._json = lambda obj, code=200: box.update(obj=obj, code=code)
    monkeypatch.setattr(dash.subprocess, "Popen",
                        lambda argv, **kw: box["spawned"].append((argv, kw)))
    return h, box


def test_the_route_starts_the_file_manager_without_a_shell_or_nothing(monkeypatch):
    p = _file(config.BASE_PATH, "reveal_route", "a.png")
    monkeypatch.setattr(sys, "platform", "darwin")
    marker = {"WSL_INTEROP": "/run/WSL/11_interop"}
    monkeypatch.setattr(dash.wsl, "windows_env", lambda env=None: marker)
    h, box = _handler(monkeypatch)
    h._post_api("/local/files/reveal", {"path": p})
    assert box["code"] == 200 and box["obj"] == {"ok": True}
    [(argv, kw)] = box["spawned"]
    assert argv == ["open", "-R", os.path.realpath(p)] and not kw.get("shell")
    assert kw["env"] is marker                          # Explorer in WSL needs a socket to Windows
    h, box = _handler(monkeypatch)                  # a refused path starts nothing
    h._post_api("/local/files/reveal", {"path": _file(tempfile.mkdtemp(), "x.png")})
    assert box["code"] == 404 and box["spawned"] == []
