"""What each provider's account has left, in one shape: its windows and its credits.

Before this only Claude had meters. Codex's driver did receive account/rateLimits
during a turn, but kept it beside the picker cache where nothing drew it, and a
sparse update (only rateLimitReachedType, no windows) overwrote the windows it had,
so the user learned their Codex workspace was out of credits from a failed turn.
Kimi had nothing at all.

The shape (meter()), the same for every provider:

  {"provider": "codex", "label": "Codex", "account": "", "who": "machine login",
   "available": True,                 # something was read
   "windows": [{"id", "name", "tag", "percent", "resets_at", "severity"}],
   "credits": {"has", "unlimited", "balance", "currency"} | None,
   "blocked": False,                  # a send would be refused now
   "reason": None,                    # why, in words, when blocked
   "resets_free": 0,                  # Codex's free rate-limit resets on the account
   "plan": "team", "read_at": epoch, "live": bool, "signed_out": bool, "error": str|None}

Only what the source reports: Claude's Max login reports no 5-hour window since
Claude Code 2.1.33x (get_usage five_hour null, no "session" limit, and a turn's
rate_limit_event names only seven_day; a Team login still gets one, read
2026-12-16), so its meter shows the week alone rather than an invented 5 h.

Where each reads from, never with a login token of ours (acp_agents rule 2):
  claude  bridge/usage.py: Claude Code's get_usage, kept CACHE_TTL, turns fill in.
  codex   `codex app-server` account/rateLimits/read (codex_app.read_limits), with
          no turn; a turn's account/rateLimits/updated merges in (note()).
  kimi    Kimi Code's own local server (`kimi web --no-open`), GET
          /api/v1/oauth/usage: its 5 h, 7 d and monthly quotas and the booster
          wallet. The CLI fetches with its own login; we only read the local
          server's bearer token it writes for its clients. Tried only when the
          login's home has a credentials file (looked at, never read).

Schedule: a read is kept TTL; an older one is served while a fresh one is read
behind (one at a time per account); a failed read waits RETRY before the next.
Nothing polls on its own: the dashboard asks on its interval and on focus.

Stdlib only. Nothing here may raise into a caller.
"""

import json
import os
import socket
import subprocess
import sys
import threading
import time
import urllib.request
from datetime import datetime, timezone

TTL = 300.0          # a reading this fresh is served as is
RETRY = 120.0        # a failed read waits this long before the next
KIMI_TIMEOUT = 25.0  # starting `kimi web` and one GET

_lock = threading.Lock()
_cache: dict = {}    # (agent, account) -> {"raw", "view", "ts", "next_try", "live_at"}
_behind: set = set()
_loaded = False


# --- small helpers -------------------------------------------------------------

def _iso(v) -> "str | None":
    """Epoch (s or ms) or ISO-8601 -> ISO-8601 UTC; None for neither."""
    if isinstance(v, (int, float)) and v:
        return datetime.fromtimestamp(float(v) / (1000.0 if v > 1e12 else 1.0), timezone.utc).isoformat()
    if isinstance(v, str) and v:
        try:
            return datetime.fromisoformat(v.replace("Z", "+00:00")).isoformat()
        except ValueError:
            return None
    return None


def _severity(percent: float) -> str:
    return "exceeded" if percent >= 100 else "critical" if percent >= 90 else "warning" if percent >= 75 else "normal"


def window(wid: str, name: str, tag: str, percent, resets_at=None, severity=None) -> dict:
    p = max(0, min(100, round(float(percent))))
    return {"id": wid, "name": name, "tag": tag, "percent": p, "resets_at": _iso(resets_at),
            "severity": severity or _severity(p)}


def _span(mins) -> tuple:
    """(name, tag) for a window of this many minutes."""
    if mins == 300:
        return "5-hour window", "5H"
    if mins == 10080:
        return "week", "WK"
    if isinstance(mins, int) and mins:
        if mins % 1440 == 0:
            return f"{mins // 1440}-day window", f"{mins // 1440}D"
        if mins % 60 == 0:
            return f"{mins // 60}-hour window", f"{mins // 60}H"
        return f"{mins}-minute window", f"{mins}M"
    return "window", "LIM"


def empty(provider: str, account: str = "", **kw) -> dict:
    from bridge import providers
    return {"provider": provider, "label": providers.get(provider).label or provider, "account": account or "",
            "who": "", "available": False, "windows": [], "credits": None, "blocked": False, "reason": None,
            "resets_free": 0, "plan": None, "read_at": None, "live": False, "signed_out": False,
            "error": None, **kw}


def _finish(m: dict) -> dict:
    """blocked and reason from the windows and credits, unless the source said so."""
    spent = [w for w in m["windows"] if w["percent"] >= 100]
    cr = m.get("credits")
    no_credits = isinstance(cr, dict) and not cr.get("has") and not cr.get("unlimited") and cr.get("required")
    if not m["blocked"] and (spent or no_credits):
        m["blocked"] = True
    if m["blocked"] and not m["reason"]:
        m["reason"] = (f"its {spent[0]['name']} is used up" if spent else "it has no credits left")
    return m


# --- Claude -------------------------------------------------------------------

def from_claude(meter: dict, slot=None, who: str = "") -> dict:
    """One Claude login's accounts.meter() (or usage.get_usage()) in the shared shape:
    every window get_usage reports, a model's own weekly cap included."""
    m = empty("claude", str(slot or ""), who=who)
    if not isinstance(meter, dict):
        return m
    if meter.get("five_hour"):
        b = meter["five_hour"]
        m["windows"].append(window("five_hour", "5-hour session", "5H", b.get("percent") or 0,
                                   b.get("resets_at"), b.get("severity")))
    if meter.get("seven_day"):
        b = meter["seven_day"]
        m["windows"].append(window("seven_day", "week, all models", "WK", b.get("percent") or 0,
                                   b.get("resets_at"), b.get("severity")))
    for lim in meter.get("limits") or []:
        model = ((lim.get("scope") or {}).get("model") or {}).get("display_name")
        if lim.get("kind") == "weekly_scoped" and model and isinstance(lim.get("percent"), (int, float)):
            m["windows"].append(window(f"week_{model.lower()}", f"week, {model} only", model[:5].upper(),
                                       lim["percent"], lim.get("resets_at"), lim.get("severity")))
    ex = meter.get("extra") or {}
    if ex.get("enabled"):
        m["credits"] = {"has": not ex.get("spent"), "unlimited": ex.get("limit") is None,
                        "balance": None, "used": ex.get("used"), "limit": ex.get("limit"),
                        "currency": ex.get("currency")}
    m["available"] = bool(m["windows"]) or bool(meter.get("available"))
    m["read_at"], m["live"] = meter.get("read_at"), bool(meter.get("live"))
    m["signed_out"] = meter.get("logged_in") is False
    # A model's own cap being spent blocks that model, not the login: only shared windows block.
    shared = [w for w in m["windows"] if w["id"] in ("five_hour", "seven_day")]
    spent = [w for w in shared if w["percent"] >= 100 or w["severity"] == "exceeded"]
    if spent or meter.get("status") == "rejected":
        m["blocked"] = True
        m["reason"] = f"its {spent[0]['name']} is used up" if spent else "Claude refused the last turn on a limit"
    return m


# --- Codex ----------------------------------------------------------------------

_REACHED = {
    "rate_limit_reached": "its rate limit is reached",
    "workspace_owner_credits_depleted": "the workspace is out of credits",
    "workspace_member_credits_depleted": "the workspace is out of credits (its owner can add more)",
    "workspace_owner_usage_limit_reached": "the workspace hit its usage limit",
    "workspace_member_usage_limit_reached": "the workspace hit its usage limit (its owner can raise it)",
}


def _merge(old: "dict | None", new: dict) -> dict:
    """A snapshot over the last one: a key the update leaves out or sends as null
    keeps its value (account/rateLimits/updated is sparse)."""
    out = dict(old or {})
    for k, v in (new or {}).items():
        if v is not None:
            out[k] = v
    return out


def from_codex(raw: dict, account: str = "", who: str = "") -> dict:
    """A GetAccountRateLimitsResponse (or the snapshots merged from a turn's updates)
    in the shared shape. Every bucket rateLimitsByLimitId names, its primary and
    secondary windows; the credits snapshot; the reset credits' count."""
    m = empty("codex", account, who=who, available=True)
    raw = raw or {}
    buckets = raw.get("rateLimitsByLimitId") or {}
    if not isinstance(buckets, dict) or not buckets:
        buckets = {"codex": raw.get("rateLimits") or {}}
    reached = None
    for lid, snap in buckets.items():
        if not isinstance(snap, dict):
            continue
        pre = "" if lid in ("codex", None) else f"{snap.get('limitName') or lid} "
        for slot in ("primary", "secondary"):
            w = snap.get(slot)
            if isinstance(w, dict) and isinstance(w.get("usedPercent"), (int, float)):
                name, tag = _span(w.get("windowDurationMins"))
                m["windows"].append(window(f"{lid}_{slot}", pre + name, tag, w["usedPercent"], w.get("resetsAt")))
        cr = snap.get("credits")
        if isinstance(cr, dict) and m["credits"] is None:
            m["credits"] = {"has": bool(cr.get("hasCredits")), "unlimited": bool(cr.get("unlimited")),
                            "balance": cr.get("balance"), "currency": None}
        reached = reached or snap.get("rateLimitReachedType")
        m["plan"] = m["plan"] or snap.get("planType")
    rc = raw.get("rateLimitResetCredits")
    if isinstance(rc, dict) and isinstance(rc.get("availableCount"), int):
        m["resets_free"] = rc["availableCount"]
    if reached:
        m["blocked"], m["reason"] = True, _REACHED.get(reached, str(reached).replace("_", " "))
    elif raw.get("ordinaryUsageAllowed") is False:
        m["blocked"] = True
    m["available"] = bool(m["windows"] or m["credits"] or reached)
    return _finish(m)


def _codex_read(account: str) -> dict:
    from bridge import acp_agents, codex_app
    p = acp_agents.preset("codex")
    if not p:
        return {"ok": False, "error": "no Codex preset"}
    return codex_app.read_limits(argv=acp_agents.argv(p), env=acp_agents.env_for(p, account or None))


# --- Kimi -----------------------------------------------------------------------

def kimi_home(account: str = "") -> str:
    from bridge import acp_agents
    a = acp_agents.account(account) if account else None
    if a and a.get("agent") == "kimi" and a.get("kind") in ("home", "key"):
        return acp_agents.home_dir(a["id"])
    return os.environ.get("KIMI_CODE_HOME") or os.path.expanduser("~/.kimi-code")


def kimi_signed_in(account: str = "") -> bool:
    """A login file exists in its home (looked at, never opened)."""
    d = os.path.join(kimi_home(account), "credentials")
    try:
        return any(n.endswith(".json") for n in os.listdir(d))
    except OSError:
        return False


def from_kimi(quota: dict, account: str = "", who: str = "") -> dict:
    """Kimi Code's managed quota ({usages: {limit5h, limit7d, monthTotal, monthCode},
    extraUsage}) — the CLI's own parse of /coding/v1/usages — in the shared shape."""
    m = empty("kimi", account, who=who, available=True)
    names = {"limit5h": ("5-hour window", "5H"), "limit7d": ("week", "WK"),
             "monthTotal": ("month", "MO"), "monthCode": ("month, coding", "MO·C")}
    for key, (name, tag) in names.items():
        e = ((quota or {}).get("usages") or {}).get(key)
        if isinstance(e, dict) and isinstance(e.get("usedRatio"), (int, float)):
            m["windows"].append(window(key, name, tag, float(e["usedRatio"]) * 100, e.get("resetAt")))
    w = (quota or {}).get("extraUsage")
    if isinstance(w, dict) and isinstance(w.get("balanceCents"), int):
        m["credits"] = {"has": w["balanceCents"] > 0, "unlimited": False,
                        "balance": f"{w['balanceCents'] / 100:.2f}", "currency": w.get("currency")}
    m["available"] = bool(m["windows"] or m["credits"])
    return _finish(m)


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _kimi_read(account: str) -> dict:
    """Start Kimi Code's local server on a free loopback port, ask it for the managed
    usage, stop it. Its bearer token is the one it writes to <home>/server.token for
    its own web UI, not a login token."""
    from bridge import acp_agents
    p = acp_agents.preset("kimi")
    if not p:
        return {"ok": False, "error": "no Kimi preset"}
    if not kimi_signed_in(account):
        return {"ok": False, "signed_out": True, "error": "not signed in"}
    env = acp_agents.env_for(p, account or None)
    home = kimi_home(account)
    env.setdefault("KIMI_CODE_HOME", home)
    port = _free_port()
    argv = [*acp_agents.argv(p)[:-1], "web", "--no-open", "--port", str(port)]
    proc = None
    try:
        proc = subprocess.Popen(argv, env=env, cwd=home, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                stderr=subprocess.DEVNULL, start_new_session=True)
        end = time.time() + KIMI_TIMEOUT
        last = "Kimi Code's server didn't start"
        while time.time() < end and proc.poll() is None:
            try:
                with open(os.path.join(home, "server.token"), encoding="utf-8") as f:
                    token = f.read().strip()
                req = urllib.request.Request(f"http://127.0.0.1:{port}/api/v1/oauth/usage",
                                             headers={"Authorization": f"Bearer {token}", "Accept": "application/json"})
                with urllib.request.urlopen(req, timeout=10) as r:
                    body = json.loads(r.read().decode("utf-8"))
                data = (body or {}).get("data") or {}
                if data.get("kind") == "ok":
                    return {"ok": True, "quota": data.get("quota") or {}}
                return {"ok": False, "error": str(data.get("message") or body.get("msg") or "no usage")[:300]}
            except (OSError, ValueError) as e:
                last = str(e)
                time.sleep(0.5)
        return {"ok": False, "error": last[:300]}
    except OSError as e:
        return {"ok": False, "error": str(e)[:300]}
    finally:
        if proc and proc.poll() is None:
            try:
                os.killpg(proc.pid, 15)
                proc.wait(5)
            except (OSError, subprocess.SubprocessError):
                try:
                    os.killpg(proc.pid, 9)
                except OSError:
                    pass


# --- the cache --------------------------------------------------------------------

def _file() -> str:
    from bridge import config
    return os.path.join(os.path.dirname(config.BRIDGE_DB), "agent_meters.json")


def _load() -> None:
    """Caller holds _lock. The last run's raw readings, so a restart shows numbers at once."""
    global _loaded
    if _loaded:
        return
    _loaded = True
    try:
        with open(_file(), encoding="utf-8") as f:
            saved = json.load(f)
    except (OSError, ValueError):
        return
    for k, e in (saved if isinstance(saved, dict) else {}).items():
        agent, _, acct = k.partition("|")
        if isinstance(e, dict) and isinstance(e.get("raw"), dict) and isinstance(e.get("ts"), (int, float)):
            _cache[(agent, acct)] = {"raw": e["raw"], "ts": e["ts"], "next_try": 0.0, "live_at": 0.0}


def _save() -> None:
    with _lock:
        out = {f"{a}|{b}": {"raw": e["raw"], "ts": e["ts"]} for (a, b), e in _cache.items() if e.get("raw")}
    try:
        os.makedirs(os.path.dirname(_file()), exist_ok=True)
        with open(_file() + ".tmp", "w", encoding="utf-8") as f:
            json.dump(out, f)
        os.replace(_file() + ".tmp", _file())
    except OSError:
        pass


_SHAPE = {"codex": from_codex, "kimi": from_kimi}
_READ = {"codex": _codex_read, "kimi": _kimi_read}


def _view(agent: str, account: str, e: "dict | None", who: str) -> dict:
    if not e or not e.get("raw"):
        m = empty(agent, account, who=who)
        if e:
            m["signed_out"], m["error"] = bool(e.get("signed_out")), e.get("error")
        return m
    m = _SHAPE[agent](e["raw"], account, who)
    live_at = e.get("live_at") or 0.0
    m["read_at"] = max(e.get("ts") or 0.0, live_at) or None
    m["live"] = time.time() - live_at < 180
    m["error"] = e.get("error")
    return m


def read_now(agent: str, account: str = "") -> dict:
    """Read this account's meter now (blocking), keep it, and return the view."""
    got = _READ[agent](account)
    now = time.time()
    with _lock:
        _load()
        e = _cache.setdefault((agent, account), {"raw": None, "ts": 0.0, "next_try": 0.0, "live_at": 0.0})
        if got.get("ok"):
            raw = got.get("limits") if agent == "codex" else got.get("quota")
            e.update(raw=raw or {}, ts=now, next_try=0.0, error=None, signed_out=False)
        else:
            e.update(next_try=now + RETRY, error=got.get("error"), signed_out=bool(got.get("signed_out")))
    if got.get("ok"):
        _save()
    with _lock:
        return _view(agent, account, _cache.get((agent, account)), "")


def _behind_read(agent: str, account: str) -> None:
    try:
        read_now(agent, account)
    except Exception as ex:  # noqa: BLE001 - a meter never raises
        print(f"[provider_usage] {agent}: {ex!r}", file=sys.stderr)
    finally:
        with _lock:
            _behind.discard((agent, account))


def meter(agent: str, account: str = "", who: str = "", max_age: float = TTL) -> dict:
    """This agent account's meter from the cache; an old or missing one is read
    behind (one read at a time per account, a failed one retried after RETRY).
    max_age=0 reads now and waits for it (Check now)."""
    account = account or ""
    if agent not in _READ:
        return empty(agent, account, who=who)
    if max_age == 0:
        m = read_now(agent, account)
        m["who"] = who
        return m
    now = time.time()
    with _lock:
        _load()
        e = _cache.get((agent, account))
        stale = not e or not e.get("ts") or now - e["ts"] >= max_age
        start = stale and (not e or now >= e.get("next_try", 0.0)) and (agent, account) not in _behind
        if start:
            _behind.add((agent, account))
        view = _view(agent, account, e, who)
    if start:
        threading.Thread(target=_behind_read, args=(agent, account), daemon=True, name="agent-meter").start()
    view["reading"] = start or (agent, account) in _behind
    return view


def note(agent: str, account: str, snapshot: dict) -> None:
    """A running turn's reading (Codex's account/rateLimits/updated), merged over the
    last one: a sparse update keeps the windows it doesn't mention."""
    if agent not in _SHAPE or not isinstance(snapshot, dict):
        return
    account = account or ""
    with _lock:
        _load()
        e = _cache.setdefault((agent, account), {"raw": None, "ts": 0.0, "next_try": 0.0, "live_at": 0.0})
        raw = dict(e.get("raw") or {})
        merged = _merge(raw.get("rateLimits"), snapshot)
        raw["rateLimits"] = merged
        by = dict(raw.get("rateLimitsByLimitId") or {})
        lid = snapshot.get("limitId") or merged.get("limitId") or "codex"
        by[lid] = _merge(by.get(lid), snapshot)
        raw["rateLimitsByLimitId"] = by
        if snapshot.get("rateLimitReachedType") is None and "rateLimitReachedType" in snapshot:
            # An update that says "not reached" clears it (null is meaningful here).
            merged.pop("rateLimitReachedType", None)
            by[lid].pop("rateLimitReachedType", None)
        e.update(raw=raw, live_at=time.time())
    _save()


def cached(agent: str, account: str = "") -> "dict | None":
    """The last view without reading anything; None when nothing was ever read."""
    with _lock:
        _load()
        e = _cache.get((agent, account or ""))
        return _view(agent, account or "", e, "") if e and e.get("raw") else None


# --- every account -------------------------------------------------------------------

def _agent_accounts(agent: str) -> list:
    """(account id, who) for each account of this agent: the machine login, then each one added."""
    from bridge import acp_agents
    rows = [("", "machine login")]
    rows += [(a["id"], a.get("label") or a["id"]) for a in acp_agents.accounts(agent)]
    return rows


def _installed(agent: str) -> bool:
    from bridge import acp_agents
    p = acp_agents.preset(agent)
    return bool(p and acp_agents._resolve(p["cmd"][0]))


def all_meters(max_age: float = TTL, claude_rows: "list | None" = None) -> list:
    """Every provider's accounts in the shared shape, Claude's logins first.
    claude_rows: accounts.with_meters() if the caller already has it."""
    from bridge import accounts
    out = []
    try:
        rows = claude_rows if claude_rows is not None else accounts.with_meters(max_age)
        for a in rows:
            if a.get("disabled"):
                continue
            out.append(from_claude({**a, "available": a.get("left") is not None}, a["slot"],
                                   a.get("alias") or a.get("email") or f"account {a['slot']}"))
    except Exception as ex:  # noqa: BLE001 - one provider never hides another
        print(f"[provider_usage] claude: {ex!r}", file=sys.stderr)
    for agent in ("codex", "kimi"):
        try:
            if not _installed(agent):
                continue
            for acct, who in _agent_accounts(agent):
                if agent == "kimi" and not kimi_signed_in(acct):
                    out.append(empty(agent, acct, who=who, signed_out=True))
                    continue
                out.append(meter(agent, acct, who, max_age))
        except Exception as ex:  # noqa: BLE001
            print(f"[provider_usage] {agent}: {ex!r}", file=sys.stderr)
    return out


# --- a refused turn, in words ------------------------------------------------------------

def _when(iso: "str | None") -> str:
    if not iso:
        return ""
    try:
        t = datetime.fromisoformat(iso).timestamp()
    except ValueError:
        return ""
    left = t - time.time()
    if left <= 0:
        return " (it should have reset by now)"
    h, mnt = int(left // 3600), int(left % 3600 // 60)
    span = f"{h // 24}d {h % 24}h" if h >= 24 else f"{h}h {mnt}m" if h else f"{mnt}m"
    return f" at {datetime.fromtimestamp(t).strftime('%a %H:%M')} (in {span})"


def explain(agent: str, account: str, raw_error: str) -> str:
    """A provider's refusal on credits or limits, in plain words, with when it
    comes back from the last meter reading. The provider's own words follow."""
    from bridge import providers
    label = providers.get(agent).label or agent
    m = cached(agent, account) or empty(agent, account)
    spent = sorted((w for w in m["windows"] if w["percent"] >= 100),
                   key=lambda w: w["resets_at"] or "9999")
    why = m.get("reason") or ("it's out of credits" if "credit" in (raw_error or "").lower()
                              else "it hit a usage limit")
    lines = [f"⛽ {label} is out of usage on this account: {why}."]
    if spent:
        last = max(spent, key=lambda w: w["resets_at"] or "")
        lines.append(f"Its {last['name']} resets{_when(last['resets_at'])}." if len(spent) == 1 else
                     "Used up: " + ", ".join(f"{w['name']} (resets{_when(w['resets_at'])})" for w in spent) + ".")
    if m.get("resets_free"):
        lines.append(f"The account has {m['resets_free']} free limit reset{'s' if m['resets_free'] > 1 else ''} "
                     f"you can use in {label} itself.")
    lines.append("Switch this chat to another provider or profile, or wait for the reset.")
    if raw_error:
        lines.append(f"{label} said: {raw_error.strip()[:300]}")
    return "\n".join(lines)


_QUOTA_WORDS = ("out of credits", "usage limit", "rate limit", "credits depleted", "quota",
                "insufficient credits", "exceeded your current", "limit reached")


def is_quota_error(text: "str | None") -> bool:
    from bridge import limits
    t = (text or "").lower()
    if "not your usage limit" in t:
        return False
    return limits.is_limit_error(text) or limits.is_credits_error(text) or any(w in t for w in _QUOTA_WORDS)
