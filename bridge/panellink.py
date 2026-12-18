"""Keeping the phone's way into the Mini App alive on a quick tunnel.

A quick tunnel (trycloudflare.com) gets a new random hostname every time it
opens: on each ⟳ and each time the client is reopened. Two things went wrong
with that on 2026-12-11:

- The client kept running after the laptop lost its network, but its hostname
  stopped answering. The keeper only checked that the process was alive, so it
  never reopened the tunnel, and the panel stayed dead until a restart.
  `answers()` checks the public address itself. `online()` makes sure a check
  that failed because this machine has no network doesn't count against the
  tunnel.
- The bot's menu button moved to the new address, but Telegram on the phone
  kept showing the old one until the chat was closed and reopened, and every
  "Open Panel" button in older messages still pointed at a dead hostname.
  `announce()` posts one silent message with a button on the new address, and
  deletes the one it posted for the previous address, so the newest working
  button is always at the bottom of the chat.

While no tunnel comes up, `down()` says why, once per reason: a line in the log,
a MINI APP DOWN notice in the dashboard's bell, and (on the machine that answers
the bot) one silent message in the chat. The next `announce()` deletes that
message and posts the Open Panel button, even on an address that hasn't changed
(a Funnel address never does).

Why not a named tunnel? It fixes the hostname for good (bridge/tunnel.py) but
needs a Cloudflare login and a domain. This is for installs that use quick
tunnels. A URL that is already announced (always the case with a named tunnel)
posts nothing.
"""

import json
import os
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from bridge import config, notices
from bridge.telegram import panel_kb, send, tg

_STATE = os.path.join(os.path.dirname(config.BRIDGE_DB), "panel_link.json")
# Somewhere that answers whenever this machine can reach Cloudflare at all.
_PROBE = "https://www.cloudflare.com/cdn-cgi/trace"


def _get(url: str, timeout: float) -> "int | None":
    """HTTP status of a GET, or None when nothing answered."""
    try:
        with urlopen(Request(url, headers={"User-Agent": "mystical-panel-check"}), timeout=timeout) as r:
            return r.status
    except HTTPError as e:
        return e.code
    except Exception:  # noqa: BLE001 — DNS, refused, timeout, TLS: all "no answer"
        return None


def answers(url: str, timeout: float = 15) -> bool:
    """The panel answers at its public address. A 5xx counts as dead: Cloudflare
    sends 502/530 for a tunnel whose client is gone."""
    code = _get(url.rstrip("/") + "/", timeout)
    return code is not None and code < 500


def online(timeout: float = 10) -> bool:
    """This machine can reach Cloudflare: a failed `answers()` is the tunnel's fault."""
    return _get(_PROBE, timeout) is not None


def _load() -> dict:
    try:
        with open(_STATE) as f:
            got = json.load(f)
        return got if isinstance(got, dict) else {}
    except (OSError, ValueError):
        return {}


def _save(got: dict) -> None:
    try:
        with open(_STATE, "w") as f:
            json.dump(got, f)
    except OSError:
        pass


def _delete(msgs: "dict | None") -> None:
    for chat, mid in (msgs or {}).items():
        tg("deleteMessage", chat_id=int(chat), message_id=mid)


def announce(url: str) -> None:
    """Post a silent "Open Panel" button on `url` to every allowed chat, once per
    address and once after each outage, and delete the one posted before."""
    if not url or not config.ALLOWED_CHAT_IDS:
        return
    last = _load()
    if last.get("url") == url and not last.get("down"):
        return
    _delete(last.get("down_msgs"))
    msgs = {}
    for chat in config.ALLOWED_CHAT_IDS:
        old = (last.get("msgs") or {}).get(str(chat))
        if old:
            tg("deleteMessage", chat_id=chat, message_id=old)
        kb = panel_kb(chat)
        if not kb:
            continue
        text = ("🛠 The Mini App is back. Use this button to open it." if last.get("url") == url
                else "🛠 The Mini App has a new address. Use this button to open it.")
        sent = send(chat, text,
                    {"inline_keyboard": [[{**kb["inline_keyboard"][0][0], "web_app": {"url": url}}]]},
                    silent=True)
        if isinstance(sent, dict) and sent.get("message_id"):
            msgs[str(chat)] = sent["message_id"]
    _save({"url": url, "msgs": msgs})


def down(reason: str, *, tell: bool) -> None:
    """The Mini App's tunnel didn't come up, for `reason`. Said once per reason: in
    the log, in the bell, and with `tell` (this machine answers the bot) as one
    silent chat message that replaces the last one about it."""
    reason = reason or "The Mini App's tunnel didn't come up."
    last = _load()
    if last.get("down") == reason:
        return
    print(f"⚠️  Mini App offline: {reason}")
    notices.emit("panel_down", "miniapp", title="Mini App", body=reason)
    _delete(last.get("down_msgs"))
    msgs = {}
    if tell:
        for chat in config.ALLOWED_CHAT_IDS:
            sent = send(chat, f"🛠 The Mini App is offline. {reason}\n\n"
                              "The dashboard on the computer still works.",
                        markdown=False, silent=True)
            if isinstance(sent, dict) and sent.get("message_id"):
                msgs[str(chat)] = sent["message_id"]
    _save({**last, "down": reason, "down_msgs": msgs})
