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

A device that changes how *it* gets in, through the node port (the peer server
sets X-Mystical-Via-Node; nothing else can, the dashboard is loopback behind its
token), has a minute to confirm it over the new network, or it is undone: changing
how a headless machine is reached from the device you reach it with must not be
able to lock you out. A device can't turn its own network off, lower its own level
or remove itself. A change made here, on this machine's own dashboard, is just made.

An older Mystical's page sends the machine-wide answers this had before each device
got its own (reach, level, managed), or opens pairing without saying what it grants.
Those are refused whole with a 409 that says so (STALE): applying one would reset
every device's choice at once.

The pairing code shows here and to an admin device through the node port (the
only level that reaches these routes): a machine with no screen has to show it
somewhere, and admin can change who gets in anyway.
"""

from __future__ import annotations

import re
from concurrent.futures import ThreadPoolExecutor

from bridge import node_client, node_peer, node_trust, store

STALE = (
    "this machine sets the network and access of each device now: update Mystical "
    "on the device you're using, or change it on that machine"
)


def revert_if_due() -> None:
    back = node_trust.revert_due()
    if back is not None:
        print("[nodes] a device's change to how it connects wasn't confirmed: put back")


def overview(via: "str | None") -> dict:
    from bridge import node_cloudflare

    st = node_trust.read()
    pairing = node_trust.pairing_state()
    is_open = node_trust.port_open()
    me = {
        "id": st["id"],
        "name": st["name"],
        "access": {
            **st["access"],
            # For an older page only, which draws one answer for all: what is open now.
            "reach": _open_word(),
            "level": "run",
            "managed": False,
        },
        "peers": [
            {
                **p,
                "manage": p["level"] == "admin",
                "owner_chats": node_trust.continues_own_chats(p),
                **({"you": True} if p["id"] == via else {}),
            }
            for p in node_trust.peers()
        ],
        "per_device": True,
        "addresses": node_trust.own_addresses(),
        "cloudflare": node_cloudflare.state(),
        "revert": node_trust.pending_revert(),
        "pairing": (
            {
                "until": pairing["until"],
                "code": _show(pairing["code"]),
                "id": pairing.get("id"),
                "network": pairing["network"],
                "level": pairing["level"],
                "kind": pairing.get("kind"),
            }
            if pairing
            else None
        ),
        "pairing_ended": node_trust.pairing_ended(),
    }
    try:
        me["fingerprint"] = (
            node_trust.own_fingerprint() if is_open else None
        )
    except (OSError, RuntimeError) as e:
        me["fingerprint"] = None
        me["cert_error"] = str(e)
    if is_open and (warn := node_trust.platform_warning()):
        me["warning"] = warn
    remotes = node_trust.remotes()
    if remotes:
        with ThreadPoolExecutor(max_workers=min(8, len(remotes))) as ex:
            ups = list(ex.map(lambda r: node_client.online(r["id"], told=True), remotes))
        # An answer just taken may have changed its name or level (node_client.learn).
        now = {r["id"]: r for r in node_trust.remotes()}
        for r, up in zip(remotes, ups):
            r.update(now.get(r["id"]) or {})
            r["online"] = up
            if not up and (why := node_client.refused(r["id"])):
                r["refused_why"], r["refused"] = why  # it answers, and says no
    return {
        "self": me,
        "remotes": remotes,
        "prefs": node_trust.prefs(),
        "via": bool(via),
    }


def _open_word() -> str:
    lan, ts = node_trust.route_open("lan"), node_trust.route_open("tailscale")
    return "both" if lan and ts else "lan" if lan else "tailscale" if ts else "off"


def image(node: str, sub: str) -> "tuple[bytes, str] | None":
    """A node's project logo or workspace picture (`project-mark/logo/<name>`,
    `workspaces/image/<name>`), as (bytes, type), or None. Only those two, by names
    that are the node's own content hashes, so nothing else of the node's comes back
    as an image here; the type comes from the name, never from the node's answer. The
    dashboard serves it like its own (_send_image: an SVG sandboxed, never sniffed):
    the node proxy's answers go out as text, which no <img> draws."""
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
    """One action. Returns (payload, status). `address` in it: the Cloudflare address
    of the invitation or device the action made one for, said this once."""
    from bridge import node_cloudflare

    a = str(body.get("action") or "")
    said: dict = {}
    try:
        if a == "rename":
            node_trust.set_name(body.get("name"))
        elif a == "access":
            new = body.get("access") or {}
            if not isinstance(new, dict):
                raise ValueError("access must be an object")
            if any(k in new for k in ("reach", "level", "managed")):
                return {"error": STALE}, 409
            node_trust.set_access(new, by=via)
        elif a == "confirm":
            if not node_trust.confirm_revert(via):
                return {"error": "nothing to confirm"}, 409
        elif a == "pairing_open":
            if "network" not in body:
                return {"error": STALE}, 409
            inv = node_trust.open_pairing(
                body["network"],
                body.get("level"),
                manage=body.get("manage") is True,
                kind="guest" if body.get("kind") == "guest" else "mine",
            )
            said = {"address": inv["address"]} if "address" in inv else {}
        elif a == "pairing_close":
            node_trust.close_pairing(str(body.get("id") or "") or None)
        elif a == "peer_access":
            pid = str(body.get("id") or "")
            now = node_trust.peer(pid)
            if not now:
                return {"error": "no such device"}, 404
            network = body.get("network")
            level = None
            if "level" in body or "manage" in body:
                manage = body.get("manage")
                level = body.get("level")
                if level is None and not manage and now["level"] != "admin":
                    pass  # it doesn't manage it already: its level stays
                else:
                    level = node_trust.grant(level, manage is True)
            if via and pid == via and (network == "off" or level not in (None, "admin")):
                raise ValueError(
                    "a device can't turn itself off or lower its own access from "
                    "itself: change it from this machine, or from another admin device"
                )
            if network == "cloudflare" and now["network"] != "cloudflare":
                said = {"address": node_cloudflare.allow(pid, level, by=via)}
            else:
                node_trust.set_peer_access(pid, network, level, by=via)
        elif a == "peer_address":
            pid = str(body.get("id") or "")
            if (node_trust.peer(pid) or {}).get("network") != "cloudflare":
                raise ValueError("that device isn't on Cloudflare")
            if via and pid == via:
                raise ValueError("a device can't replace its own address: do it on this machine")
            said = {"address": node_cloudflare.allow(pid)}
        elif a == "cloudflare":
            _cloudflare(body, via)
        elif a == "peers_off":
            if via:
                raise ValueError("turn every device off from the machine itself")
            node_trust.disable_all()
        elif a == "peer_level":  # an older page's: the level alone, its network stays
            pid = str(body.get("id") or "")
            if via and pid == via and body.get("level") != "admin":
                raise ValueError(
                    "a device can't lower its own access from itself: "
                    "change it from this machine, or from another admin device"
                )
            if not node_trust.set_peer_access(pid, level=str(body.get("level") or "")):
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
            at = _endpoint(str(body.get("host") or "").strip(), body.get("port"), body.get("transport"))
            got = node_client.pair(at["host"], at["port"], str(body.get("code") or ""),
                                   at["transport"], at["cf_route"])
            return {"paired": got, **overview(via)}, 200
        elif a == "remote_remove":
            if not node_trust.remove_remote(str(body.get("id") or "")):
                return {"error": "no such node"}, 404
        elif a == "remote_update":
            nid = str(body.get("id") or "")
            fields = {k: body[k] for k in ("name", "host", "port") if k in body}
            if "port" in fields:
                fields["port"] = int(fields["port"])
            if "host" in fields:
                fields["host"] = str(fields["host"]).strip()
                fields["transport"] = _transport(fields["host"])
            r = node_trust.remote(nid)
            if not r:
                return {"error": "no such node"}, 404
            if "host" in fields or "port" in fields:  # an older page's CONNECTION
                new = {**{k: r.get(k) for k in node_trust.ENDPOINT}, **fields}
                new.pop("name", None)
                why = _try(nid, new)
                if why:
                    _save_unanswered(nid, new, why)
            node_trust.update_remote(nid, **{k: v for k, v in fields.items() if k == "name"})
            node_client.forget(
                nid
            )  # asked again at its new address, not the last answer
        elif a == "remote_connection":
            if via:
                raise PermissionError("change it on the device itself")
            nid = str(body.get("id") or "")
            host = str(body.get("host") or "").strip()
            if body.get("back"):
                note = _go_back(nid)
            elif body.get("transport") == "cloudflare" and not host:
                note = connect_over(nid, "cloudflare", "", 0)
            else:
                note = connect_over(nid, **_endpoint(
                    host, body.get("port"), body.get("transport"),
                    known=(node_trust.remote(nid) or {}).get("cf_route")))
            return {"note": note, **overview(via)}, 200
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
    # A device removed, turned off or lowered loses the terminals it has open.
    node_peer.recheck()
    node_cloudflare.prune()
    return {**overview(via), **said}, 200


def _transport(host: str, said=None) -> str:
    """The network an address is on. `said`: the one the caller picked, which has to
    be that one: an address on another network is a mistake, not a fallback."""
    if not host:
        raise ValueError("an address is required")
    kind = node_trust.classify(host)
    if kind not in ("lan", "tailscale"):
        raise ValueError(
            "only local-network and Tailscale addresses, or a whole Cloudflare address "
            "(https://…), can be used"
        )
    if said in ("lan", "tailscale") and said != kind:
        raise ValueError(
            f"{host} isn't an address on {node_trust.NETWORK_WORDS[said]}"
        )
    return kind


def _endpoint(address: str, port, said=None, known: "str | None" = None) -> dict:
    """Where a typed address goes: {host, port, transport, cf_route}. A Cloudflare one is
    pasted whole (https://host/node/cf#…); its hostname alone will do for a node this
    machine has the rest for (`known`): the tunnel got a new name there."""
    if said != "cloudflare" and not address.lower().startswith("https://"):
        return {"host": address, "port": int(port or node_trust.DEFAULT_PORT),
                "transport": _transport(address, said), "cf_route": None}
    from bridge import node_cloudflare_client as cfc

    if said not in (None, "", "cloudflare"):
        raise ValueError(f"that is a Cloudflare address, not one on {node_trust.NETWORK_WORDS.get(said, said)}")
    if "#" in address:
        host, route = cfc.parse_address(address)
    else:
        host, route = cfc.clean_host(address.lower().removeprefix("https://").rstrip("/")), known
        if not route:
            raise ValueError("copy the whole address, to its end: the last part is this device's own")
    return {"host": host, "port": cfc.PORT, "transport": "cloudflare", "cf_route": route}


def _save_endpoint(node: str, at: dict, before: "dict | None" = None) -> None:
    node_trust.update_remote(node, **{k: at.get(k) for k in node_trust.ENDPOINT}, before=before)
    node_client.forget(node)


def _try(node: str, at: dict) -> str:
    """Save `at` if the paired machine answers there; else say why not, with nothing saved.
    Raises (495) when another machine answers there."""
    if at.get("cf_route"):
        from bridge import node_cloudflare_client

        node_cloudflare_client.forget(at["host"], at["cf_route"])  # asked for: tried now
    try:
        info = node_client.call_json(node, "GET", "/node/info", timeout=15 if at.get("cf_route") else 5, at=at)
        if info.get("id") != node:
            raise node_client.NodeError("another machine answers there", 495)
    except node_client.NodeError as e:
        if e.status == 495:
            raise
        return str(e) or "no answer"
    node_client.learn(node, info)
    _save_endpoint(node, at)
    return ""


def _save_unanswered(node: str, at: dict, why: str) -> str:
    """Save an address the node doesn't answer at. Only while it doesn't answer at the one it
    has either (it's asleep, or moved): a typo can't replace one that works. The last one that
    did is kept to go back to, which only someone does (_go_back): nothing here falls back."""
    here = node_client.online(node, max_age=0)
    r = node_trust.remote(node) or {}
    name = r.get("name") or "that machine"
    if here:
        raise ValueError(f"{name} doesn't answer at that address ({why}), and does at the one it has. Nothing was changed.")
    _save_endpoint(node, at, r.get("before") or {k: r.get(k) for k in node_trust.ENDPOINT})
    return (f"Saved, not connected: {name} answers neither there ({why}) nor at the address it had. "
            "Its row keeps that one, to go back to.")


def _go_back(node: str) -> str:
    r = node_trust.remote(node)
    if not r:
        raise node_client.NodeError("no such node", 404)
    if not r.get("before"):
        raise ValueError("it has no earlier address to go back to")
    _save_endpoint(node, r["before"])
    name = r.get("name") or "that machine"
    return f"{name} has its earlier address again" + (
        "." if node_client.online(node, max_age=0) else ", and doesn't answer there now.")


def connect_over(
    node: str, transport: str, host: str, port: int, cf_route: "str | None" = None
) -> str:
    """Reach a paired node at another address, over another network if that's what it
    is: same pairing, same pinned certificate. Returns what to tell the user.

    The node decides what it lets in, so the order matters. Tried first: an address
    that answers is just saved, and one that doesn't never replaces one that does. When the node doesn't allow this network yet and this
    machine manages it, it is asked to over the connection that still works, then
    confirmed over the new one; if that fails the old address is put back, and the
    node undoes its side within a minute. Otherwise nothing changes here, because
    saving it would only break the connection there is.

    To Cloudflare, no `host` asks the node for an address, which it gives a device that
    manages it. A Cloudflare address is saved only once the paired machine answered at
    it: saved unanswered, every poll would hand its private part to whoever has it."""
    r = node_trust.remote(node)
    if not r:
        raise node_client.NodeError("no such node", 404)
    where = node_trust.NETWORK_WORDS[transport]
    name = r.get("name") or "that machine"
    new = {"host": host, "port": port, "transport": transport, "cf_route": cf_route}

    why = ""
    if host:
        why = _try(node, new)
        if not why:
            return f"Connected to {name} over {where}."
        if transport == "cloudflare":
            raise ValueError(f"{name} doesn't answer at that address: {why}. Nothing was changed.")
    # What it allows now, over the connection there is: changed there, it may differ
    # from what it last said.
    node_client.online(node, max_age=0)
    r = node_trust.remote(node) or r
    allows = r.get("network")
    if host and (allows is None or node_trust.network_covers(allows, transport)):
        # Allowed as far as is known: the machine is asleep, or the address is wrong.
        return _save_unanswered(node, new, why)
    if r.get("level") != "admin":
        if not host:
            raise ValueError(
                f"Paste the address {name} gives this device: on {name}, Settings ▸ Nodes ▸ "
                "Paired devices, pick Cloudflare Tunnel for it. Nothing was changed."
            )
        raise ValueError(
            f"{name} lets this device in only over {node_trust.network_words(allows)}. "
            f"Allow {where} for it there first (Settings ▸ Nodes ▸ Paired devices), "
            "then change it here. Nothing was changed."
        )
    if not host and r.get("transport") == "cloudflare":
        raise ValueError(f"This device already reaches {name} over Cloudflare.")
    try:
        got = node_client.api(
            node,
            "POST",
            "/local/nodes",
            {"action": "peer_access", "id": node_trust.node_id(), "network": transport},
        )
    except node_client.NodeError as e:
        raise ValueError(
            f"{name} has to allow {where} for this device first, and couldn't be asked "
            f"over the connection it has now ({e}). Nothing was changed."
        ) from e
    old = {k: r.get(k) for k in node_trust.ENDPOINT}
    try:
        if not host:
            new = _endpoint(str(got.get("address") or ""), None, "cloudflare")
        _save_endpoint(node, new, old)  # `old`: should Mystical end right here
        node_client.api(node, "POST", "/local/nodes", {"action": "confirm"})
    except (node_client.NodeError, ValueError) as e:
        _save_endpoint(node, old)
        raise ValueError(
            f"{name} didn't answer over {where} ({e}). Its old address is back here, "
            "and works again within a minute, when it undoes the change on its side."
        ) from e
    node_trust.update_remote(node, network=transport, before=None)
    return f"Connected to {name} over {where}. It now lets this device in only that way."


def _cloudflare(body: dict, via: "str | None") -> None:
    """Settings for Cloudflare Tunnel on this machine, and on or off. Turning it on is
    only ever this, said by someone: nothing else publishes a way in."""
    from bridge import node_cloudflare

    if via and (node_trust.peer(via) or {}).get("network") == "cloudflare":
        raise ValueError(
            "this device comes in through Cloudflare: change its tunnel from the machine "
            "itself, or over another network"
        )
    new = {k: body[k] for k in ("mode", "hostname", "port", "tunnel_id", "credentials_file") if k in body}
    if new:
        node_cloudflare.configure(**new)
    if body.get("on") is True:
        node_cloudflare.enable()
    elif body.get("on") is False:
        node_cloudflare.disable()


def stop_device_turns(dev_id: str) -> int:
    """Stop the turns a device that was just removed has running here. Removing it
    shuts its door, but a turn it started goes on running its agent on this
    machine's logins, with nobody left to answer its cards; the owner removing a
    guest means that ends too. Only turns in the chats it made here (origin
    node:<device>): one it sent in a chat of the owner's own goes on, like any other turn
    of that chat, and so do its shells (bridge/terminals.py), which only this machine
    and its admin devices can then see. Turning a device off stops none of them: it
    closes the door and the open terminal streams. Returns how many were stopped. Also called by the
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
