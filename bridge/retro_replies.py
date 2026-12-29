"""POST butler/retro/send and butler/retro/drop: submit or dismiss the exact Retro you were shown.

butler/retro/submit and dismiss act on whichever Retro is open. That does for the card on this
machine's own screen. A paired device's can be minutes old: the Retro replaced by the next one, a
draft changed on the dashboard, the review finished with more items. These two name the Butler, the
Retro and `exact` (retro.exact_of: all of its items and every draft in them) and refuse whatever moved,
before anything is sent.

`exact` is on GET butler/retro only while the Retro is open, on a machine that checks it, for a device
that may (offered). That is how a client learns this can be done. Paths of their own, as
butler/reply has (bridge/butler_replies.py): an older Mystical refuses them, where it would have ignored
new fields on butler/retro/submit and sent whatever was open.

A submit is claimed in one transaction (retro.submit), so a second tap, or the same one again after a
lost answer, gets the first one's receipt (`again`) and sends nothing. It is never carried on by
itself after a restart in the middle: `unfinished` says so.

A card in it is answered only as its own reply would be: the task, its running turn, the request,
its kind and all it asks (bridge/cardbind.py), by a device that may answer that task, read again right
before it. Nothing goes out when one of them is off at the start; one that goes in between is `missed`.

The pictures in the answers go as they were added or the send is refused (bridge/retro_pictures.py).
`outcome` says what came of it: `sent`, `incomplete` (a card was missed), or `uncertain` (saved, and the
Butler may not have been told).

A device's is recorded when this answers, and may still wait for the Butler. `delivery` says how far the
message got, each time it is asked; it starts where it was sent to, for that device, or fails and says why
(bridge/retro_hold.py). `told` is false and `outcome` `waiting` or `not_sent` while it hasn't gone.

`may` and `last` are butler_replies': who may (None: this machine's own surfaces), and one hop at most.
"""

from bridge import retro, store

FIELDS = ("butler", "retro", "exact")


def _no(code: str, why: str, status: int = 409) -> "tuple[dict, int]":
    return {"error": why, "code": code}, status


def post(s: dict, what: str, body: dict, may=None) -> "tuple[dict, int]":
    """`what`: send or drop."""
    from bridge import butler
    may = may or (lambda child: True)
    if not may(None):
        return _no("not_found", "not found", 404)
    for k in FIELDS:
        if not isinstance(body.get(k), str) or not body[k]:
            return _no("invalid", f"Missing `{k}`: copy it from the Retro.", 400)
    s = store.get_session(s["id"])
    if not butler.is_butler(s):
        return _no("changed", "This chat isn't a Butler.")
    there = butler._remote(s)  # noqa: SLF001
    if body["butler"] != (there[1] if there else s["id"]):
        return _no("changed", "That Retro is another Butler's. Read it again.")
    if there:
        if body.get("last"):
            return _no("far", "That Butler runs on a third machine: send its Retro from there.")
        return butler._forward(s, "POST", f"butler/retro/{what}",  # noqa: SLF001
                               {**{k: body[k] for k in FIELDS}, "last": True})
    try:
        if what == "send":
            return retro.submit(s, body["retro"], body["exact"], may, bool(body.get("last"))), 200
        return retro.dismiss(s, body["retro"], body["exact"], may), 200
    except retro.Refused as e:
        out, code = _no(e.code, str(e), {"not_found": 404, "nothing": 400}.get(e.code, 409))
        return {**out, **({"items": e.items} if e.items else {})}, code


def offered(view: dict, far: bool, may) -> dict:
    """A Retro for a paired device: `exact` only if it may send it, `answerable` only on a card it may
    answer. `far`: it is another machine's, which said so of its own tasks."""
    r = view.get("retro")
    if not isinstance(r, dict):
        return view
    ok = may(None)

    def item(i):
        if not isinstance(i, dict) or not i.get("answerable"):
            return i
        return {**i, "answerable": bool(ok and (far or may((i.get("ref") or {}).get("session"))))}
    return {**view, "retro": r if ok else {k: v for k, v in r.items() if k not in ("exact", "pictures", "delivery")},
            "items": [item(i) for i in view.get("items") or []]}
