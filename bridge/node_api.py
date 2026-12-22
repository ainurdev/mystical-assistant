"""Settings ▸ Nodes on the dashboard: this machine as a node, the nodes it
paired with, discovery, and the way through to another node's own API.

Routes (bridge/dashboard/server.py hands them here):
  GET  /local/nodes                 this machine (id, name, access, pairing, the
                                    devices paired with it) and the nodes it paired
                                    with, each with whether it answers now.
  GET  /local/nodes/projects        every online node's projects, for the sidebar
                                    and the device pickers.
  POST /local/nodes {action, ...}   see post() below.
  GET|POST /local/nodes/<id>/api/<path>
                                    that node's /local/<path>, through its node port
                                    (node_client, signed and pinned). The Settings
                                    page's node switcher and the model menu use it.

An access change that reaches this machine *through* the node port (the peer
server sets X-Mystical-Via-Node; nothing else can, the dashboard is loopback
behind its token) is undone after a minute unless that device confirms it
through the new connection: changing how a headless machine is reached from the
device you reach it with must not be able to lock you out. A change made here,
on this machine's own dashboard, is just made.

The pairing code shows here and to an admin device through the node port (the
only level that reaches these routes): a machine with no screen has to show it
somewhere, and admin can change who gets in anyway.
"""

from __future__ import annotations

import sys
from concurrent.futures import ThreadPoolExecutor

from bridge import node_client, node_lid, node_trust, store


def revert_if_due() -> None:
    back = node_trust.revert_due()
    if back is not None:
        print(
            f"[nodes] access change not confirmed in time: put back ({back['reach']})"
        )


def overview(via: "str | None") -> dict:
    st = node_trust.read()
    pairing = node_trust.pairing_state()
    me = {
        "id": st["id"],
        "name": st["name"],
        "access": dict(st["access"]),
        "peers": node_trust.peers(),
        "revert": node_trust.pending_revert(),
        "pairing": (
            {
                "until": pairing["until"],
                "code": _show(pairing["code"]),
            }
            if pairing
            else None
        ),
    }
    try:
        me["fingerprint"] = (
            node_trust.own_fingerprint() if st["access"]["reach"] != "off" else None
        )
    except (OSError, RuntimeError) as e:
        me["fingerprint"] = None
        me["cert_error"] = str(e)
    if st["access"]["reach"] != "off" and (warn := node_trust.platform_warning()):
        me["warning"] = warn
    if lid := _lid(st):
        me["lid"] = lid
    remotes = node_trust.remotes()
    if remotes:
        with ThreadPoolExecutor(max_workers=min(8, len(remotes))) as ex:
            ups = list(ex.map(lambda r: node_client.online(r["id"]), remotes))
        for r, up in zip(remotes, ups):
            r["online"] = up
            if not up and (why := node_client.refused(r["id"])):
                r["refused"] = why  # it removed this device: not "not answering"
    return {
        "self": me,
        "remotes": remotes,
        "prefs": node_trust.prefs(),
        "via": bool(via),
    }


def _lid(st: dict) -> "dict | None":
    """AWAKE WITH THE LID CLOSED, on a MacBook only (bridge/node_lid.py): the switch,
    whether the one-time step is in place, and how it stands now."""
    from bridge import node_peer

    if sys.platform != "darwin":
        return None
    root = node_lid.look()
    if not root["lid"]:
        return None
    live = node_peer.lid_state()
    return {
        "on": bool(st.get("lid")),
        "ready": node_lid.ready(),
        "power": "ac" if node_lid.on_power() else "battery",
        "closed": root["closed"],
        "lid_sleeps": root["lid_sleeps"],
        "sleep_off": root["sleep_off"],
        "held": bool(live.get("held")),
        "error": live.get("error") or None,
    }


def image(node: str, sub: str) -> "tuple[bytes, str] | None":
    """A node's project logo or workspace picture (`project-mark/logo/<name>`,
    `workspaces/image/<name>`), as (bytes, type), or None. Only those two, by names
    that are the node's own content hashes, so nothing else of the node's comes back
    as an image here; the type comes from the name, never from the node's answer. The
    dashboard serves it like its own (_send_image: an SVG sandboxed, never sniffed):
    the node proxy's answers go out as text, which no <img> draws."""
    import re

    from bridge import projectmarks, workspaces

    m = re.fullmatch(r"(project-mark/logo|workspaces/image)/([^/]+)", sub or "")
    if not m:
        return None
    name = m.group(2)
    pat = projectmarks._LOGO_RE if m.group(1) == "project-mark/logo" else workspaces._IMAGE_RE
    if not pat.match(name):
        return None
    status, data, _ = node_client.call(node, "GET", "/node/api/" + sub, timeout=15)
    if status != 200 or not data:
        return None
    return data, projectmarks.CTYPES[name.rsplit(".", 1)[1]]


def _lid_set_up(via: "str | None") -> None:
    """Turning AWAKE WITH THE LID CLOSED on: the one-time step first, unless sudo
    already runs pmset without a password. It takes the Mac's own password, so it's
    asked for on this Mac's screen, never from another device, which can't see the
    prompt."""
    if sys.platform != "darwin" or not node_lid.look()["lid"]:
        raise ValueError("only a MacBook has a lid to keep awake")
    if node_lid.ready() and node_lid.verify()["ok"]:
        return
    if via:
        raise ValueError(
            "that takes that Mac's own password, once: on it, Settings ▸ Nodes, or "
            "mystical lid on in a terminal there"
        )
    got = node_lid.set_up_with_prompt()
    if not got["ok"]:
        raise ValueError(got["error"])


def _show(code: str) -> str:
    return "-".join(code[i : i + 4] for i in range(0, len(code), 4))


def projects() -> dict:
    """{node id: {name, online, projects, remotes(rel → git slug), names, hidden,
    marks}}. What the sidebar needs to list a node's projects the way that node does
    (web lib/nodescope): its names, what it hides, its logos (served through
    GET /local/nodes/<id>/image/..., image_route below)."""
    remotes = node_trust.remotes()

    def one(r):
        try:
            out = node_client.api(r["id"], "GET", "/local/projects", timeout=6)
        except node_client.NodeError as e:
            return r["id"], {
                "name": r.get("name"),
                "online": False,
                "error": str(e),
                "projects": [],
                "remotes": {},
                "names": {},
                "hidden": [],
                "marks": {},
            }
        return r["id"], {
            "name": r.get("name"),
            "online": True,
            "projects": list(out.get("projects") or []),
            "remotes": dict(out.get("remotes") or {}),
            "names": dict(out.get("names") or {}),
            "hidden": list(out.get("hidden") or []),
            "marks": dict(out.get("marks") or {}),
            # Its projects folder and home there, for a project's path (absent: older)
            "base": out.get("base"),
            "home": out.get("home"),
        }

    if not remotes:
        return {"nodes": {}}
    with ThreadPoolExecutor(max_workers=min(8, len(remotes))) as ex:
        return {"nodes": dict(ex.map(one, remotes))}


def post(body: dict, chat: int, via: "str | None") -> "tuple[dict, int]":
    """One action. Returns (payload, status)."""
    a = str(body.get("action") or "")
    try:
        if a == "rename":
            node_trust.set_name(body.get("name"))
        elif a == "access":
            new = body.get("access") or {}
            if not isinstance(new, dict):
                raise ValueError("access must be an object")
            before = node_trust.access()
            after = node_trust.set_access(new, keep_revert=bool(via))
            if via and after != before:
                node_trust.arm_revert(before, via)
        elif a == "confirm":
            if not node_trust.confirm_revert():
                return {"error": "nothing to confirm"}, 409
        elif a == "lid":
            on = bool(body.get("on"))
            if on:
                _lid_set_up(via)
            node_trust.set_lid_mode(on)
        elif a == "pairing_open":
            if node_trust.access()["reach"] == "off":
                raise ValueError("choose where this machine can be reached from first")
            node_trust.open_pairing("guest" if body.get("kind") == "guest" else "mine")
        elif a == "pairing_close":
            node_trust.close_pairing()
        elif a == "peer_level":
            pid = str(body.get("id") or "")
            if via and pid == via and body.get("level") != "admin":
                raise ValueError(
                    "a device can't lower its own access from itself: "
                    "change it from this machine, or from another admin device"
                )
            if not node_trust.set_peer_level(pid, str(body.get("level") or "")):
                return {"error": "no such device"}, 404
        elif a == "peer_remove":
            pid = str(body.get("id") or "")
            if via and pid == via:
                raise ValueError(
                    "a device can't unpair itself from here: remove the node on "
                    "that device instead"
                )
            if not node_trust.remove_peer(pid):
                return {"error": "no such device"}, 404
            stop_device_turns(pid)
        elif a == "discover":
            from bridge import node_discovery

            return {"found": node_discovery.discover()}, 200
        elif a == "pair":
            if via:
                raise ValueError("pair from the device itself")
            host = str(body.get("host") or "").strip()
            port = int(body.get("port") or node_trust.DEFAULT_PORT)
            transport = str(body.get("transport") or "")
            if transport not in ("lan", "tailscale"):
                transport = (
                    "tailscale" if node_trust.classify(host) == "tailscale" else "lan"
                )
            if not host:
                raise ValueError("an address is required")
            if node_trust.classify(host) not in ("lan", "tailscale"):
                raise ValueError(
                    "only local-network and Tailscale addresses can be paired"
                )
            got = node_client.pair(host, port, str(body.get("code") or ""), transport)
            return {"paired": got, **overview(via)}, 200
        elif a == "remote_remove":
            if not node_trust.remove_remote(str(body.get("id") or "")):
                return {"error": "no such node"}, 404
        elif a == "remote_update":
            nid = str(body.get("id") or "")
            fields = {k: body[k] for k in ("name", "host", "port") if k in body}
            if "port" in fields:
                fields["port"] = int(fields["port"])
            if "host" in fields and node_trust.classify(str(fields["host"])) not in (
                "lan",
                "tailscale",
            ):
                raise ValueError("only local-network and Tailscale addresses")
            if "host" in fields:
                fields["host"] = str(fields["host"]).strip()
                fields["transport"] = node_trust.classify(fields["host"])
            if not node_trust.update_remote(nid, **fields):
                return {"error": "no such node"}, 404
            node_client.forget(
                nid
            )  # asked again at its new address, not the last answer
        elif a == "pref":
            node = str(body.get("node") or "")
            if node and node != node_trust.node_id() and not node_trust.remote(node):
                raise ValueError("that node isn't paired")
            node_trust.set_pref(
                str(body.get("project") or ""),
                "" if node == node_trust.node_id() else node,
                str(body.get("node_project") or "") or None,
            )
        elif a == "session_node":
            from bridge import node_run, runner

            if via:
                # One hop: a device that reached this machine through its node port
                # doesn't get to send a chat on to the nodes *this* machine paired with.
                raise PermissionError("not through another node")
            sid = str(body.get("session_id") or "")
            s = store.get_session(sid)
            if not s or s["chat_id"] != chat:
                return {"error": "not found"}, 404
            if runner.live_job(sid):
                raise ValueError(
                    "this chat is running a turn: change the machine when it ends"
                )
            node_run.set_node(
                s,
                str(body.get("node") or ""),
                str(body.get("node_project") or "") or None,
            )
            return {"ok": True, "node": node_run.current(store.get_session(sid))}, 200
        else:
            return {"error": f"unknown action {a!r}"}, 400
    except PermissionError as e:
        return {"error": str(e)}, 403
    except node_client.NodeError as e:
        return {"error": str(e)}, 502
    except (ValueError, TypeError, KeyError, AttributeError) as e:
        # KeyError/AttributeError: a node that answered pairing with JSON of
        # another shape. An answer saying so, not a 500.
        return {"error": str(e) or "bad answer"}, 400
    return overview(via), 200


def stop_device_turns(dev_id: str) -> int:
    """Stop the turns a device that was just removed has running here. Removing it
    shuts its door, but a turn it started goes on running its agent on this
    machine's logins, with nobody left to answer its cards; the owner removing a
    guest means that ends too. Returns how many were stopped. Also called by the
    node port's supervisor for a device gone from nodes.json some other way
    (`mystical access reset` in a terminal)."""
    from bridge import runner

    with runner._jobs_lock:  # noqa: SLF001 — the job table, read once
        jobs = list(runner._jobs.values())  # noqa: SLF001
    n = 0
    for j in jobs:
        if not j.store_session_id or not (j.status == "running" or j.bg_waiting()):
            continue
        if j.interrupted:
            continue  # being stopped already (REMOVE here, then the supervisor's look)
        s = store.get_session(j.store_session_id) or {}
        if s.get("origin") == f"node:{dev_id}" and j.interrupt():
            n += 1
    if n:
        print(f"[nodes] stopped {n} turn(s) of the device just removed")
    return n


def create_remote_session(chat: int, body: dict) -> "dict | None":
    """POST /local/sessions for a chat that runs on another node: either the
    caller named one (`node`), or its project has an "always run on" pick.
    Returns the new row, or None to make a local session as before."""
    from bridge import node_run

    project = str(body.get("project") or "").strip()
    node = str(body.get("node") or "")
    rel = str(body.get("node_project") or "") or None
    me = node_trust.node_id()
    # A worktree or a branch session (BRANCHES, a failed push's new session) names a
    # checkout on this machine: the "always run on" pick doesn't move it elsewhere.
    local_checkout = bool(
        str(body.get("cwd") or "").strip() or str(body.get("branch") or "").strip()
    )
    if "node" not in body and not local_checkout:
        pref = node_trust.prefs().get(project)
        if isinstance(pref, dict) and node_trust.remote(pref.get("node") or ""):
            node, rel = pref["node"], pref.get("project") or rel
    if node_run.is_remote_project(project):
        pn, prel = node_run.split_remote_project(project)
        if not node or node == me:
            node = pn
        if node != pn and not rel:
            # The key names the first node that has it; another node that has it too
            # (the sidebar merges them by GitHub remote) comes with its own path there
            # (the DEVICE pick's node_project, or the "always run on" pick's).
            raise ValueError("this project is only on another machine")
        rel = rel or prel
    if not node or node == me:
        return None
    if not node_trust.remote(node):
        raise ValueError("that node isn't paired")
    s = store.create_session(
        chat,
        project,
        origin="dashboard",
        cwd=None,
        permission_mode=None,
        profile_id=None,
    )
    node_run.set_node(s, node, rel or project)
    return store.get_session(s["id"])
