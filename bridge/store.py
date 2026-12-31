"""SQLite-backed session store: the single source of truth for Claude
conversations (sessions -> turns -> events).

Stdlib only. One short-lived connection per operation (WAL + busy_timeout), so
it is safe to call from the bridge's many threads and both HTTP servers without a
shared-connection race. Multi-statement writes use an explicit BEGIN IMMEDIATE so
event sequence allocation is atomic. See
docs/superpowers/specs/unified-sessions-dashboard-design.md
"""

import json
import os
import secrets
import sqlite3
import time
import uuid
from contextlib import closing

from bridge import butler_quiet, config, imagesize, outcomes, sender

_SCHEMA = """
CREATE TABLE IF NOT EXISTS sessions (
  id                TEXT PRIMARY KEY,
  chat_id           INTEGER NOT NULL,
  project           TEXT NOT NULL,
  claude_session_id TEXT,
  title             TEXT,
  created           REAL NOT NULL,
  updated           REAL NOT NULL,
  archived          INTEGER NOT NULL DEFAULT 0,
  origin            TEXT,
  cwd               TEXT,
  permission_mode   TEXT,
  title_source      TEXT DEFAULT 'auto',
  fallback_policy   TEXT,
  goal              TEXT,
  council           TEXT,
  lifecycle         TEXT,
  fork_from         TEXT,
  ctx_tokens        INTEGER,
  autocompact       TEXT,
  model             TEXT,
  profile_id        TEXT,
  effort            TEXT,
  style             TEXT,
  agent_session_id  TEXT,
  job               TEXT,
  device            TEXT,
  team              TEXT,
  tg_thread         INTEGER
);
CREATE INDEX IF NOT EXISTS ix_sessions_proj
  ON sessions(chat_id, project, archived, updated);

CREATE TABLE IF NOT EXISTS turns (
  id          TEXT PRIMARY KEY,
  session_id  TEXT NOT NULL,
  seq         INTEGER NOT NULL,
  prompt      TEXT NOT NULL,
  attachments TEXT NOT NULL DEFAULT '[]',
  status      TEXT NOT NULL,
  cost        REAL,
  elapsed     INTEGER,
  started     REAL NOT NULL,
  model       TEXT,
  runtime     TEXT,
  sha         TEXT,
  tok_in      INTEGER,
  tok_out     INTEGER,
  tok_cache_w INTEGER,
  tok_cache_r INTEGER,
  effort      TEXT,
  permission_mode TEXT,
  sent_by     TEXT,
  sent_why    TEXT,
  follow      TEXT,
  said_at     REAL
);
CREATE INDEX IF NOT EXISTS ix_turns_session ON turns(session_id, seq);
CREATE INDEX IF NOT EXISTS ix_turns_status ON turns(status);
-- For what started since a day or a week ago. Those queries say CROSS JOIN: SQLite then starts from
-- the turns. Left to choose, it goes through every chat and reads all its turns for their dates.
CREATE INDEX IF NOT EXISTS ix_turns_started ON turns(started);
CREATE INDEX IF NOT EXISTS ix_sessions_csid ON sessions(claude_session_id);

CREATE TABLE IF NOT EXISTS shares (
  token       TEXT PRIMARY KEY,
  session_id  TEXT NOT NULL,
  created     REAL NOT NULL,
  expires     REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_shares_session ON shares(session_id);

CREATE TABLE IF NOT EXISTS hooks (
  token     TEXT PRIMARY KEY,
  label     TEXT NOT NULL,
  source    TEXT NOT NULL,
  secret    TEXT,
  created   REAL NOT NULL,
  last_seen REAL,
  hits      INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS hook_events (
  id       TEXT PRIMARY KEY,
  token    TEXT NOT NULL,
  source   TEXT NOT NULL,
  title    TEXT,
  url      TEXT,
  payload  TEXT NOT NULL,
  received REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_hook_events_recv ON hook_events(received);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS events (
  session_id  TEXT NOT NULL,
  turn_id     TEXT NOT NULL,
  seq         INTEGER NOT NULL,
  type        TEXT NOT NULL,
  payload     TEXT NOT NULL,
  ts          REAL NOT NULL,
  PRIMARY KEY (session_id, seq)
);

CREATE TABLE IF NOT EXISTS message_pins (
  session_id TEXT NOT NULL,
  turn_id    TEXT NOT NULL,
  seq        INTEGER NOT NULL,
  pinned     REAL NOT NULL,
  PRIMARY KEY (session_id, turn_id, seq)
);

CREATE TABLE IF NOT EXISTS notices (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  at       REAL NOT NULL,
  kind     TEXT NOT NULL,
  subject  TEXT NOT NULL,
  title    TEXT NOT NULL DEFAULT '',
  body     TEXT NOT NULL DEFAULT '',
  meta     TEXT NOT NULL DEFAULT '{}',
  read_at  REAL
);
CREATE INDEX IF NOT EXISTS ix_notices_at ON notices(at);
CREATE INDEX IF NOT EXISTS ix_notices_subject ON notices(subject, id);
CREATE TABLE IF NOT EXISTS channel_messages (
  id         TEXT PRIMARY KEY,
  chat       TEXT NOT NULL,
  sender     TEXT NOT NULL,
  recipient  TEXT NOT NULL,
  kind       TEXT NOT NULL,
  body       TEXT NOT NULL DEFAULT '',
  meta       TEXT NOT NULL DEFAULT '{}',
  state      TEXT NOT NULL DEFAULT 'queued',
  at         REAL NOT NULL,
  delivered_at REAL
);
CREATE INDEX IF NOT EXISTS ix_channel_chat ON channel_messages(chat, at);
CREATE TABLE IF NOT EXISTS agent_sessions (
  session_id TEXT NOT NULL,
  agent      TEXT NOT NULL,
  account    TEXT NOT NULL DEFAULT '',
  native_id  TEXT NOT NULL,
  PRIMARY KEY (session_id, agent, account)
);

-- A Butler chat's tasks (bridge/butler.py): what you asked it to get done, each
-- run in its own session (`session`), here or on a paired node (`node`).
CREATE TABLE IF NOT EXISTS butler_tasks (
  id       TEXT PRIMARY KEY,
  butler   TEXT NOT NULL,
  seq      INTEGER NOT NULL,
  title    TEXT NOT NULL,
  brief    TEXT NOT NULL DEFAULT '',
  project  TEXT,
  node     TEXT,
  flow     TEXT,
  after    TEXT,
  state    TEXT NOT NULL,
  session  TEXT,
  note     TEXT NOT NULL DEFAULT '',
  told     TEXT,
  cleared  INTEGER NOT NULL DEFAULT 0,
  created  REAL NOT NULL,
  started  REAL,
  updated  REAL NOT NULL,
  -- Private to bridge/butler_filing.py: who filed this attempt, for work that goes to another machine.
  filed    TEXT,
  -- Which attempt this is: a new one each time it is started again (butler.attempt_of).
  attempt  TEXT
);
CREATE INDEX IF NOT EXISTS ix_butler_tasks_butler ON butler_tasks(butler, seq);
CREATE INDEX IF NOT EXISTS ix_butler_tasks_session ON butler_tasks(session);

-- Requeuing starts a fresh session. The old attempt's reports and replies still belong to the task.
CREATE TABLE IF NOT EXISTS butler_attempts (
  session TEXT PRIMARY KEY, task TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_butler_attempts_task ON butler_attempts(task);
-- A Butler's named locks (bridge/butler_locks.py): the limits, one row per slot in use or place in
-- line (its id is the order), and what happened. No row in butler_locks, or cap NULL: no limit.
CREATE TABLE IF NOT EXISTS butler_locks (
  butler TEXT NOT NULL, name TEXT NOT NULL, cap INTEGER, note TEXT NOT NULL DEFAULT '', by TEXT,
  created REAL NOT NULL, updated REAL NOT NULL, PRIMARY KEY(butler, name)
);
CREATE TABLE IF NOT EXISTS butler_lock_slots (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  butler    TEXT NOT NULL,              -- '@<node>': a check here for a Butler on that machine
  name      TEXT NOT NULL,
  session   TEXT NOT NULL,
  task      TEXT,
  kind      TEXT NOT NULL,              -- manual (a turn's) | check (a process's)
  key       TEXT NOT NULL DEFAULT '',
  label     TEXT NOT NULL DEFAULT '',
  node      TEXT,
  turn      TEXT,
  boot      TEXT NOT NULL,
  pid       INTEGER,
  pid_start TEXT,
  state     TEXT NOT NULL,              -- waiting | offered | held
  asleep    INTEGER NOT NULL DEFAULT 0,
  since     REAL NOT NULL,
  granted   REAL,
  deadline  REAL,
  UNIQUE(session, name, kind, key)
);
CREATE INDEX IF NOT EXISTS ix_butler_lock_slots ON butler_lock_slots(butler, name, id);
CREATE TABLE IF NOT EXISTS butler_lock_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, butler TEXT NOT NULL, name TEXT NOT NULL, event TEXT NOT NULL,
  detail TEXT NOT NULL, at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_butler_lock_events ON butler_lock_events(butler, id);
-- On a paired machine: which device's Butler a session here works for (bridge/butler_locks_node.py), and
-- whether that Butler limits `tests`, as last heard.
CREATE TABLE IF NOT EXISTS butler_lock_hubs (
  session TEXT PRIMARY KEY, hub TEXT NOT NULL, capped INTEGER NOT NULL DEFAULT 1
);

-- A turn from a paired device's held message, or from what that one set going (bridge/run_target.py): where
-- it was shown to run, and for which device. What such a turn leaves for later names the turn.
CREATE TABLE IF NOT EXISTS held_turns (
  turn TEXT PRIMARY KEY, session TEXT NOT NULL, hold TEXT NOT NULL
);

-- Optional work a Butler proposed in its own project (bridge/butler_recs.py). Not a task: it takes no
-- place on the board until a person starts it, and `task` then names the one task it became. `note` is
-- the user's own words for that task, and `note_rev` counts its saves, so an old page can't undo a newer one.
CREATE TABLE IF NOT EXISTS butler_recs (
  id      TEXT PRIMARY KEY,
  butler  TEXT NOT NULL,
  turn    TEXT NOT NULL,
  n       INTEGER NOT NULL,
  key     TEXT NOT NULL,
  title   TEXT NOT NULL,
  brief   TEXT NOT NULL DEFAULT '',
  why     TEXT NOT NULL DEFAULT '',
  project TEXT,
  node    TEXT,
  flow    TEXT,
  after   TEXT,
  origin  TEXT,
  sources TEXT,
  state   TEXT NOT NULL,
  task    TEXT,
  told    INTEGER NOT NULL DEFAULT 1,
  note    TEXT NOT NULL DEFAULT '',
  note_rev INTEGER NOT NULL DEFAULT 0,
  created REAL NOT NULL,
  updated REAL NOT NULL,
  UNIQUE(butler, key)
);
CREATE INDEX IF NOT EXISTS ix_butler_recs ON butler_recs(butler, n);
CREATE TABLE IF NOT EXISTS butler_memory (
  id TEXT PRIMARY KEY, butler TEXT NOT NULL, task TEXT, topic TEXT NOT NULL,
  kind TEXT NOT NULL, source TEXT NOT NULL, quote TEXT NOT NULL, at REAL NOT NULL,
  replaces_id TEXT, UNIQUE(butler,source,topic,kind)
);
CREATE INDEX IF NOT EXISTS ix_butler_memory ON butler_memory(butler,at);
CREATE TABLE IF NOT EXISTS butler_seen (
  butler TEXT NOT NULL, session TEXT NOT NULL, seq INTEGER NOT NULL,
  PRIMARY KEY(butler, session, seq)
);
-- The model's inspection position is independent of the human's read receipts.
-- Each attempt starts with a new session, even for an old task.
CREATE TABLE IF NOT EXISTS butler_positions (
  butler TEXT NOT NULL, session TEXT NOT NULL, turn_seq INTEGER NOT NULL, event_seq INTEGER NOT NULL,
  PRIMARY KEY(butler, session)
);
-- Agent observations never participate in the owner's decision/permission ledger.
CREATE TABLE IF NOT EXISTS butler_notes (
  id TEXT PRIMARY KEY, butler TEXT NOT NULL, task TEXT, source TEXT NOT NULL,
  kind TEXT NOT NULL, quote TEXT NOT NULL, at REAL NOT NULL, replaces_id TEXT,
  UNIQUE(butler,source,kind,quote), UNIQUE(replaces_id)
);
CREATE INDEX IF NOT EXISTS ix_butler_notes ON butler_notes(butler,at);
-- What is owed on a board (bridge/butler_followups.py). `kind` is '' for a row that only holds what was
-- pressed on, or said about, a record another table keeps (its id is that record's).
CREATE TABLE IF NOT EXISTS butler_followups (
  butler TEXT NOT NULL, id TEXT NOT NULL, kind TEXT NOT NULL DEFAULT '', task TEXT,
  title TEXT NOT NULL DEFAULT '', why TEXT NOT NULL DEFAULT '', owes TEXT NOT NULL DEFAULT 'you',
  state TEXT, until REAL, result TEXT, acted REAL, created REAL NOT NULL,
  PRIMARY KEY(butler, id)
);
-- `record`: the butler_memory or butler_notes row that repeats this follow-up; else a passage of its own.
CREATE TABLE IF NOT EXISTS butler_followup_sources (
  id INTEGER PRIMARY KEY, butler TEXT NOT NULL, followup TEXT NOT NULL, source TEXT NOT NULL, task TEXT,
  quote TEXT NOT NULL, at REAL NOT NULL, by TEXT NOT NULL, record TEXT,
  UNIQUE(butler, followup, source, quote)
);
CREATE TABLE IF NOT EXISTS butler_followup_log (
  id INTEGER PRIMARY KEY, butler TEXT NOT NULL, followup TEXT NOT NULL, at REAL NOT NULL, act TEXT NOT NULL,
  text TEXT, until REAL
);
CREATE INDEX IF NOT EXISTS ix_butler_followup_log ON butler_followup_log(butler, followup, at);
CREATE TABLE IF NOT EXISTS butler_context (
  butler TEXT PRIMARY KEY, briefed INTEGER, at REAL, compactions INTEGER NOT NULL DEFAULT 0,
  last_compaction REAL, pending INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_butler_output ON events(session_id, type, seq);

-- A Butler's retrospectives (bridge/retro.py): one row per Retro press, one item per thing to
-- catch up on, answered one at a time and saved as you go; decisions made there, in a ledger.
CREATE TABLE IF NOT EXISTS retros (
  id       TEXT PRIMARY KEY,
  butler   TEXT NOT NULL,
  seq      INTEGER NOT NULL,
  since    REAL,
  scope    TEXT NOT NULL,
  state    TEXT NOT NULL,
  lede     TEXT NOT NULL DEFAULT '',
  note     TEXT NOT NULL DEFAULT '',
  result   TEXT,
  created  REAL NOT NULL,
  updated  REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_retros_butler ON retros(butler, seq);
CREATE TABLE IF NOT EXISTS retro_items (
  id          TEXT PRIMARY KEY,
  retro       TEXT NOT NULL,
  ord         INTEGER NOT NULL,
  section     TEXT NOT NULL,
  kind        TEXT NOT NULL,
  title       TEXT NOT NULL,
  body        TEXT NOT NULL DEFAULT '',
  why         TEXT NOT NULL DEFAULT '',
  ref         TEXT NOT NULL DEFAULT '{}',
  presets     TEXT NOT NULL DEFAULT '[]',
  embed       TEXT,
  source      TEXT NOT NULL,
  fact        TEXT,
  state       TEXT NOT NULL DEFAULT 'open',
  picks       TEXT NOT NULL DEFAULT '[]',
  none        INTEGER NOT NULL DEFAULT 0,
  reply       TEXT NOT NULL DEFAULT '',
  images      TEXT NOT NULL DEFAULT '[]',
  later_until TEXT,
  decision    TEXT,
  updated     REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_retro_items_retro ON retro_items(retro, ord);
CREATE TABLE IF NOT EXISTS retro_decisions (
  id      TEXT PRIMARY KEY,
  butler  TEXT NOT NULL,
  retro   TEXT,
  item    TEXT,
  text    TEXT NOT NULL,
  ref     TEXT NOT NULL DEFAULT '{}',
  at      REAL NOT NULL
);

-- What a paired device's submitted Retro is held to until its message starts, and how far that got
-- (bridge/retro_hold.py). `run`: the id of its turn, which starts with the retro's.
CREATE TABLE IF NOT EXISTS retro_holds (
  run    TEXT PRIMARY KEY,
  retro  TEXT NOT NULL,
  hold   TEXT NOT NULL,
  state  TEXT NOT NULL DEFAULT '',
  why    TEXT NOT NULL DEFAULT '',
  at     REAL NOT NULL
);

-- Seconds of voice input, one row per recording (bridge/dictation.py): what it was let in for,
-- what it still holds of that, what it used. Never a word or a sound of it.
CREATE TABLE IF NOT EXISTS dictation (
  id       TEXT PRIMARY KEY,
  started  REAL NOT NULL,
  day      TEXT NOT NULL,
  mode     TEXT NOT NULL,
  keyterms INTEGER NOT NULL DEFAULT 0,
  granted  REAL NOT NULL,
  held     REAL NOT NULL,
  used     REAL NOT NULL DEFAULT 0,
  clean_up INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_dictation_day ON dictation(day);

-- Voice messages the bot took (bridge/tgvoice.py), so that one Telegram gives twice runs once.
CREATE TABLE IF NOT EXISTS tg_voice (
  chat INTEGER NOT NULL,
  msg  INTEGER NOT NULL,
  at   REAL NOT NULL,
  done INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (chat, msg)
);

"""


# An idle connection, open as long as the process. Every call here opens the database, asks and
# closes. When that was the only connection, SQLite folded the write-ahead log into the file and
# deleted it, and the next call made it again: 66 logs in 12 s on a live bridge, a small read
# taking 2.4 ms for 0.6 and a write 4.8 ms for 0.4 (2026-12-30).
_held: "sqlite3.Connection | None" = None


def _connect() -> sqlite3.Connection:
    conn = sqlite3.connect(config.BRIDGE_DB, timeout=5.0)
    conn.row_factory = sqlite3.Row
    conn.isolation_level = None  # autocommit; manage transactions explicitly
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA busy_timeout=5000")
    conn.execute("PRAGMA synchronous=NORMAL")
    return conn


# A version from before `attempt` that runs on this file starts a task again and leaves it, so a board read before
# that would name the new attempt. The database does it here, as such a version can't. Only a retry sets the state
# to queued without a new `attempt`: a waiting task whose turn came keeps its `after`.
_NEXT_ATTEMPT = """
CREATE TRIGGER IF NOT EXISTS butler_next_attempt AFTER UPDATE OF state ON butler_tasks
WHEN NEW.state='queued' AND NEW.attempt IS OLD.attempt AND NOT (OLD.state='waiting' AND NEW.after IS OLD.after)
BEGIN
  UPDATE butler_tasks SET attempt=lower(hex(randomblob(16))) WHERE id=NEW.id;
END"""
# The same for words that set a done or failed task to work again: nothing else goes from there to running. Still
# the same attempt, so what is before the dot stays (butler._base).
_WOKEN_ATTEMPT = """
CREATE TRIGGER IF NOT EXISTS butler_woken_attempt AFTER UPDATE OF state ON butler_tasks
WHEN NEW.state='running' AND OLD.state IN ('done','failed') AND NEW.attempt IS OLD.attempt
BEGIN
  UPDATE butler_tasks SET attempt=substr(ifnull(NEW.attempt,NEW.id),1,instr(ifnull(NEW.attempt,NEW.id)||'.','.')-1)
    ||'.'||lower(hex(randomblob(16))) WHERE id=NEW.id;
END"""
# And for such words when a cancel came between their look at the task and this write: nothing else goes from cancelled
# to running. The task runs on, as that version left it. Under its old name, a Done from before would start what waits
# for it. A rule of its own: init() leaves one that is there as it is.
_UNCANCELLED_ATTEMPT = """
CREATE TRIGGER IF NOT EXISTS butler_uncancelled_attempt AFTER UPDATE OF state ON butler_tasks
WHEN NEW.state='running' AND OLD.state='cancelled' AND NEW.attempt IS OLD.attempt
BEGIN
  UPDATE butler_tasks SET attempt=substr(ifnull(NEW.attempt,NEW.id),1,instr(ifnull(NEW.attempt,NEW.id)||'.','.')-1)
    ||'.'||lower(hex(randomblob(16))) WHERE id=NEW.id;
END"""


def init() -> None:
    """Create the DB dir (0700), tables, and lock down file perms. Idempotent."""
    path = config.BRIDGE_DB
    d = os.path.dirname(path)
    if d:
        os.makedirs(d, mode=0o700, exist_ok=True)
        try:
            os.chmod(d, 0o700)
        except OSError:
            pass
    with closing(_connect()) as c:
        c.executescript(_SCHEMA)
        cols = {r["name"] for r in c.execute("PRAGMA table_info(butler_tasks)")}
        if "cleared" not in cols:
            c.execute("ALTER TABLE butler_tasks ADD COLUMN cleared INTEGER NOT NULL DEFAULT 0")
        if "filed" not in cols:         # stays empty for older rows: nothing says who filed them
            c.execute("ALTER TABLE butler_tasks ADD COLUMN filed TEXT")
        if "attempt" not in cols:       # empty until such a task is started again (butler.attempt_of)
            c.execute("ALTER TABLE butler_tasks ADD COLUMN attempt TEXT")
        c.execute(_NEXT_ATTEMPT)
        c.execute(_WOKEN_ATTEMPT)
        c.execute(_UNCANCELLED_ATTEMPT)
        # Migration for DBs created before turns.model existed (idempotent).
        cols = {r["name"] for r in c.execute("PRAGMA table_info(turns)").fetchall()}
        if "model" not in cols:
            c.execute("ALTER TABLE turns ADD COLUMN model TEXT")
        # Cross-surface continuity columns (idempotent; old DBs predate them).
        scols = {r["name"] for r in c.execute("PRAGMA table_info(sessions)").fetchall()}
        for col in ("origin", "cwd", "permission_mode"):
            if col not in scols:
                c.execute(f"ALTER TABLE sessions ADD COLUMN {col} TEXT")
        # Title provenance: 'auto' (first-prompt), 'subject' (LLM), 'manual'.
        if "title_source" not in scols:
            c.execute("ALTER TABLE sessions ADD COLUMN title_source TEXT DEFAULT 'auto'")
        # Fallback ladder: what to do when a turn dies on a usage limit
        # ('ask' | 'auto' | 'wait'; NULL = the configured default).
        if "fallback_policy" not in scols:
            c.execute("ALTER TABLE sessions ADD COLUMN fallback_policy TEXT")
        # Active goal as JSON {objective, state, iter}; NULL = no goal. One column
        # because the three fields are only ever read and written together.
        if "goal" not in scols:
            c.execute("ALTER TABLE sessions ADD COLUMN goal TEXT")
        # Council run as JSON (see bridge/council.py); NULL = never run.
        if "council" not in scols:
            c.execute("ALTER TABLE sessions ADD COLUMN council TEXT")
        # Why a session is hidden: done | abandoned | backlog (NULL = active).
        # Old rows carry archived=1 with no reason — backfill them as 'done'.
        if "lifecycle" not in scols:
            c.execute("ALTER TABLE sessions ADD COLUMN lifecycle TEXT")
            c.execute("UPDATE sessions SET lifecycle='done' WHERE archived=1")
        # A duplicated session carries its source's claude session id here instead
        # of in claude_session_id: its first run resumes that transcript with
        # --fork-session, so claude mints a fresh id and the original is never
        # written to. Cleared the moment a real id lands.
        if "fork_from" not in scols:
            c.execute("ALTER TABLE sessions ADD COLUMN fork_from TEXT")
        # Tools/MCP servers switched off for this session, as a JSON array of
        # claude deny rules ("Bash", "mcp__playwright"). NULL/[] = everything on.
        if "disabled_tools" not in scols:
            c.execute("ALTER TABLE sessions ADD COLUMN disabled_tools TEXT")
        # How full the context window was at the end of the last turn, so the
        # meter has a number before anything runs. NULL = never measured.
        if "ctx_tokens" not in scols:
            c.execute("ALTER TABLE sessions ADD COLUMN ctx_tokens INTEGER")
        # Window size at which claude auto-compacts this session ('auto' or a
        # token count); NULL = don't pass --autocompact, i.e. the CLI default.
        if "autocompact" not in scols:
            c.execute("ALTER TABLE sessions ADD COLUMN autocompact TEXT")
        # Where the session's shell actually is, when it has walked out of `cwd`
        # into one of the repo's worktrees (runner._note_work_cwd). NULL = it is
        # working in its own checkout, which is the normal case.
        if "work_cwd" not in scols:
            c.execute("ALTER TABLE sessions ADD COLUMN work_cwd TEXT")
        # The model last picked for this session, on any surface
        # (set_run_settings). NULL = never picked: a run passes no --model. Rows
        # from before the column take their latest turn that recorded one.
        if "model" not in scols:
            c.execute("ALTER TABLE sessions ADD COLUMN model TEXT")
            c.execute("UPDATE sessions SET model=(SELECT t.model FROM turns t "
                      "WHERE t.session_id=sessions.id AND t.model IS NOT NULL "
                      "ORDER BY t.seq DESC LIMIT 1)")
        # The profile this session is bound to (bridge/profiles.py) and its
        # hand-set effort. NULL = no profile / follow the profile. And a
        # non-Claude agent's own session id (bridge/acp.py), kept apart from
        # claude_session_id so the Claude-only readers (JSONL transcripts, the
        # subagent viewer, native scan, recovery) never follow it.
        for col in ("profile_id", "effort", "agent_session_id"):
            if col not in scols:
                c.execute(f"ALTER TABLE sessions ADD COLUMN {col} TEXT")
        # Its hand-set Output style (bridge/outputstyles.py), like effort: NULL =
        # follow the profile, and with none, pass no style at all.
        if "style" not in scols:
            c.execute("ALTER TABLE sessions ADD COLUMN style TEXT")
        # A plugin run's handle on the job that started it — "<instance id>:<request
        # id>" for a Rivendell request (bridge/rivendell.py Worker._track), the key a
        # queue-mode batch already tags its turns with. NULL = not a plugin run. It
        # is how a RIVENDELL card finds the session of a run that has ended, after a
        # restart too.
        if "ref" not in scols:
            c.execute("ALTER TABLE sessions ADD COLUMN ref TEXT")
        c.execute("CREATE INDEX IF NOT EXISTS ix_sessions_ref ON sessions(ref)")
        # What a Rivendell job was about (bridge/rivendell_jobs.py): its kind and the
        # facts Rivendell sent (PR, task, edition, links), as JSON. NULL = not one.
        if "job" not in scols:
            c.execute("ALTER TABLE sessions ADD COLUMN job TEXT")
        # A teammate's device run (bridge/device_view.py): who asked for what, as
        # JSON {request, instance, by, repo, sha, pr, task, outcome}. NULL = not one.
        if "device" not in scols:
            c.execute("ALTER TABLE sessions ADD COLUMN device TEXT")
        # Which machine runs this chat's turns (bridge/node_run.py), as JSON
        # {id, project: {node: rel}, remote: {node: its session id}}. NULL = here.
        if "node" not in scols:
            c.execute("ALTER TABLE sessions ADD COLUMN node TEXT")
        # A session a teammate sent (bridge/team.py): who, when, their note, as JSON
        # {share, instance, kind, from, note, sent, meta}. NULL = not one.
        if "team" not in scols:
            c.execute("ALTER TABLE sessions ADD COLUMN team TEXT")
        # A spin-off's way back (bridge/spinoffs.py): the chat whose card started it and the
        # source keys it came with, as JSON {session, keys}. NULL = not one.
        if "spun_from" not in scols:
            c.execute("ALTER TABLE sessions ADD COLUMN spun_from TEXT")
        # Its topic in a Telegram private chat with threads (bridge/tgtopics.py):
        # what the session sends goes there, what is written there runs in it.
        # NULL = none (threads off, or nothing sent about it yet).
        if "tg_thread" not in scols:
            c.execute("ALTER TABLE sessions ADD COLUMN tg_thread INTEGER")
        # A Butler chat (bridge/butler.py): JSON {since, by}. NULL = an ordinary chat.
        if "butler" not in scols:
            c.execute("ALTER TABLE sessions ADD COLUMN butler TEXT")
        c.execute("CREATE INDEX IF NOT EXISTS ix_sessions_tg_thread ON sessions(chat_id, tg_thread)")
        # Which runtime produced a turn (NULL = the default Claude account,
        # else 'claude:<slot>' or 'acp:<agent>').
        if "runtime" not in cols:
            c.execute("ALTER TABLE turns ADD COLUMN runtime TEXT")
        # Commit HEAD pointed at when the turn started, so a checkpoint can show
        # what the tree has drifted since. NULL = not a repo / predates this.
        if "sha" not in cols:
            c.execute("ALTER TABLE turns ADD COLUMN sha TEXT")
        # What this turn spent, in the only unit that is real on a subscription:
        # tokens. The four the API reports, summed across the turn's messages —
        # which is spend, as distinct from sessions.ctx_tokens, which is the last
        # message's window fill. NULL = the turn predates this / never reported.
        for col in ("tok_in", "tok_out", "tok_cache_w", "tok_cache_r"):
            if col not in cols:
                c.execute(f"ALTER TABLE turns ADD COLUMN {col} INTEGER")
        # The effort and permission mode the turn ran with, beside its model, for
        # the prompt plate. effort 'auto' = no --effort went; NULL = predates this.
        for col in ("effort", "permission_mode"):
            if col not in cols:
                c.execute(f"ALTER TABLE turns ADD COLUMN {col} TEXT")
        # Who sent the prompt when it wasn't typed in the dashboard: 'telegram',
        # 'miniapp', or 'mystical:<kind>' for the bridge's own prompts, with the
        # sender's one-line why. NULL = you, or a turn from before this.
        for col in ("sent_by", "sent_why"):
            if col not in cols:
                c.execute(f"ALTER TABLE turns ADD COLUMN {col} TEXT")
        # A turn running on another machine: where this machine's follow of it is
        # ({node, job, cursor}, bridge/node_run.py), so boot recovery can pick it up
        # again after a restart here. NULL = not one, or it ended.
        if "follow" not in cols:
            c.execute("ALTER TABLE turns ADD COLUMN follow TEXT")
        # When the bridge took the prompt in, which a queue can put well before `started`
        # (bridge/sender.py). NULL = a turn from before this, or nobody said: never guessed.
        if "said_at" not in cols:
            c.execute("ALTER TABLE turns ADD COLUMN said_at REAL")
        if "clean_up" not in {r["name"] for r in c.execute("PRAGMA table_info(dictation)")}:
            c.execute("ALTER TABLE dictation ADD COLUMN clean_up INTEGER NOT NULL DEFAULT 0")
        # (Old DBs may carry a dead last_auto_resume column from the retired
        # auto-resume cooldown — harmless, never read.)
        # Multi-agent chats (bridge/channel.py): a helper's link to its chat and
        # what it is, a chat's own limits, a provider switch waiting for its turn.
        cols = {r["name"] for r in c.execute("PRAGMA table_info(sessions)").fetchall()}
        for col in ("parent_session", "member", "chat_config", "handoff"):
            if col not in cols:
                c.execute(f"ALTER TABLE sessions ADD COLUMN {col} TEXT")
        c.execute("CREATE INDEX IF NOT EXISTS ix_sessions_parent ON sessions(parent_session)")
        # Your note on a Butler's recommendation (bridge/butler_recs.py): the table is a day older.
        cols = {r["name"] for r in c.execute("PRAGMA table_info(butler_recs)").fetchall()}
        for col, kind in (("note", "TEXT NOT NULL DEFAULT ''"), ("note_rev", "INTEGER NOT NULL DEFAULT 0")):
            if col not in cols:
                c.execute(f"ALTER TABLE butler_recs ADD COLUMN {col} {kind}")
        # Turns left 'running' at startup are orphaned (the bridge restarted). They
        # are claimed — flipped to 'error' AND returned for auto-resume — by
        # claim_orphaned_turns(), which the startup recovery step calls.
    global _held
    if _held is not None:
        _held.close()
    _held = sqlite3.connect(path, check_same_thread=False)
    _held.execute("SELECT 1 FROM sqlite_master").fetchall()   # it holds the log once it has read; all of it, so no read stays open
    for suffix in ("", "-wal", "-shm"):
        p = path + suffix
        if os.path.exists(p):
            try:
                os.chmod(p, 0o600)
            except OSError:
                pass


def _row(r) -> dict | None:
    return dict(r) if r is not None else None


# --- sessions ---------------------------------------------------------------

def create_session(chat_id: int, project: str, *, session_id: str | None = None,
                   origin: str | None = None, cwd: str | None = None,
                   permission_mode: str | None = None,
                   profile_id: str | None = None) -> dict:
    sid = session_id or uuid.uuid4().hex
    now = time.time()
    with closing(_connect()) as c:
        c.execute(
            "INSERT INTO sessions(id,chat_id,project,claude_session_id,title,"
            "created,updated,archived,origin,cwd,permission_mode,profile_id) "
            "VALUES(?,?,?,?,?,?,?,0,?,?,?,?)",
            (sid, chat_id, project, None, None, now, now, origin, cwd,
             permission_mode, profile_id))
    return get_session(sid)


# A session row also says when its last prompt went in (`asked`, None before
# the first): `updated` moves again when the turn ends and when the scanner sees
# its JSONL, so a list that means "what you touched last" sorts by this.
_COLS = ("sessions.*, (SELECT MAX(turns.started) FROM turns WHERE turns.session_id=sessions.id) AS asked, "
         # How the newest turn ended, for ending(): its status, and whether a stop
         # closed it (runner adds `stopped` as the turn's last event). The last few
         # events by the primary key, so a long session costs no scan.
         "(SELECT t.status FROM turns t WHERE t.session_id=sessions.id ORDER BY t.seq DESC LIMIT 1) AS last_status, "
         "EXISTS(SELECT 1 FROM (SELECT type, turn_id FROM events e WHERE e.session_id=sessions.id "
         "ORDER BY e.seq DESC LIMIT 3) x WHERE x.type='stopped' AND x.turn_id="
         "(SELECT t.id FROM turns t WHERE t.session_id=sessions.id ORDER BY t.seq DESC LIMIT 1)) AS last_stopped")

# Outcome codes (bridge/outcomes.py) a row reads as "stopped": a stop, or the
# bridge going down mid-turn. `delivered` is an answer, so no ending; limit and
# credits own their states (parked, credits), so neither reads FAILED.
_STOP_CODES = {"stopped", "interrupted", "restarted"}
_NO_END_CODES = {"delivered", "limit", "credits"}


def ending(s: dict) -> "str | None":
    """How a session's newest turn ended, as its sidebar row shows it until the
    next turn: "failed", "interrupted" (a stop, yours or a restart's), or None
    (answered, running, or never run). Read off _COLS' two columns; only an error
    turn pays for its outcome, and those are few."""
    st = s.get("last_status")
    if st == "running" or st is None:
        return None
    if s.get("last_stopped"):
        return "interrupted"
    if st != "error":
        return None
    try:
        code = ((last_turn(s["id"]) or {}).get("outcome") or {}).get("code")
    except Exception:  # noqa: BLE001 - a list must still answer
        code = None
    if code in _NO_END_CODES:
        return None
    return "interrupted" if code in _STOP_CODES else "failed"


def get_session(session_id: str) -> dict | None:
    with closing(_connect()) as c:
        return _row(c.execute(f"SELECT {_COLS} FROM sessions WHERE id=?",
                              (session_id,)).fetchone())


def get_by_claude_session_id(claude_sid: str) -> dict | None:
    """Reverse lookup: the bridge session row carrying this Claude native UUID.
    The join from Claude's world back into ours (drives native-session dedup)."""
    with closing(_connect()) as c:
        return _row(c.execute(
            "SELECT * FROM sessions WHERE claude_session_id=? ORDER BY updated DESC LIMIT 1",
            (claude_sid,)).fetchone())


def upsert_native_session(claude_sid: str, chat_id: int, project: str, cwd: str, *,
                          title: str | None = None, updated: float | None = None,
                          origin: str = "vscode") -> dict:
    """Index a native (VSCode/terminal) Claude session by its UUID so it appears in
    the unified list and is resumable. The row id IS the native UUID. Dedups on
    claude_session_id: on re-scan it refreshes `updated` (monotonically) and
    backfills `cwd`, but preserves an existing title — and only ever rewrites an
    origin that is itself native, so a bridge-run session whose JSONL the scanner
    re-encounters is not reclassified.

    `project` is re-derived on every scan because it is a pure function of `cwd`
    (native.scan folds a worktree cwd into its parent repo), so rows indexed
    before that fold existed heal themselves instead of keeping a sidebar group
    per branch. Nothing lets you move a native row to another project by hand,
    so there is no human choice here to clobber. A cwd that no longer exists
    re-derives nothing: main_checkout can't fold a removed worktree, so it would
    re-file the row under a dir that's gone, and the lists hide those."""
    now = updated if updated is not None else time.time()
    existing = get_by_claude_session_id(claude_sid)
    with closing(_connect()) as c:
        if existing:
            # Refresh mtime/cwd; keep an existing human title but heal auto-titles
            # that captured a leading system tag (e.g. <ide_opened_file>…).
            # Origin heals within the native pair only, so rows indexed before the
            # scanner could tell VS Code from terminal pick up their real surface.
            c.execute(
                "UPDATE sessions SET updated=MAX(updated, ?), cwd=COALESCE(cwd, ?), "
                "project=?, "
                "title=CASE WHEN title IS NULL OR title='' OR title LIKE '<%' "
                "THEN ? ELSE title END, "
                "origin=CASE WHEN origin IN ('vscode','terminal') THEN ? ELSE origin END "
                "WHERE id=?",
                (now, cwd, project if os.path.isdir(cwd) else existing["project"],
                 title, origin, existing["id"]))
            return get_session(existing["id"])
        c.execute(
            "INSERT INTO sessions(id,chat_id,project,claude_session_id,title,"
            "created,updated,archived,origin,cwd,permission_mode) "
            "VALUES(?,?,?,?,?,?,?,0,?,?,?)",
            (claude_sid, chat_id, project, claude_sid, title, now, now, origin, cwd, None))
    return get_session(claude_sid)


# Sessions whose last message is older than this drop off the shared lists
# (sidebar + history) across every surface. Resuming/viewing a session by id is
# unaffected — the full transcript is always preserved.
LIST_MAX_AGE_SECS = 30 * 86400


def native_rows() -> "list[dict]":
    """Every native (VS Code/terminal) session's id, project and cwd, for
    native._heal_outside."""
    with closing(_connect()) as c:
        cur = c.execute("SELECT id, project, cwd FROM sessions WHERE origin IN ('vscode','terminal')")
        return [dict(r) for r in cur.fetchall()]


def set_native_project(session_id: str, project: str) -> None:
    """Relabel a native row's project (native._heal_outside); a bridge-run row is never touched."""
    with closing(_connect()) as c:
        c.execute("UPDATE sessions SET project=? WHERE id=? AND origin IN ('vscode','terminal')",
                  (project, session_id))


def remap_projects(fix) -> int:
    """Rewrite every session row's project key through fix(key) (bridge/rebase.py,
    when BASE_PATH moved). Returns how many rows changed."""
    with closing(_connect()) as c:
        keys = [r["project"] for r in c.execute("SELECT DISTINCT project FROM sessions")]
        n = 0
        for k in keys:
            to = fix(k)
            if to != k:
                n += c.execute("UPDATE sessions SET project=? WHERE project=?", (to, k)).rowcount
        return n


def list_sessions(chat_id: int, project: str, include_archived: bool = False,
                  max_age_secs: float | None = LIST_MAX_AGE_SECS, *, keep_butlers: bool = False) -> list[dict]:
    # A helper (bridge/channel.py) lists under its chat, never as a chat of its own.
    q = f"SELECT {_COLS} FROM sessions WHERE chat_id=? AND project=? AND parent_session IS NULL"
    params: list = [chat_id, project]
    if not include_archived:
        q += " AND archived=0"
    if max_age_secs is not None:
        q += " AND (updated >= ? OR butler IS NOT NULL)" if keep_butlers else " AND updated >= ?"
        params.append(time.time() - max_age_secs)
    q += " ORDER BY updated DESC"
    with closing(_connect()) as c:
        return [dict(r) for r in c.execute(q, params).fetchall()]


def latest_session(chat_id: int, project: str) -> dict | None:
    # Unfiltered: resuming a project must find its latest session even if idle.
    # Except a teammate's device run or a session a teammate sent: they are read
    # only (bridge/device_view.py, bridge/team.py), so the bot and a run sent with
    # no session never carry one on. Nor a ticket set's sessions (bridge/tickets.py):
    # each works one ticket or the merge, and while a set built your messages landed there.
    # Nor a chat a paired device runs here (origin node:<device>, bridge/node_run.py): the
    # bot's message would land in that device's chat, and its next turn would read it back.
    # Nor another machine's chat listed here (origin mirror:<node>, bridge/node_mirror.py):
    # the bot would run its message on that machine without anyone picking it.
    # Nor a Butler's task (origin butler, bridge/butler.py): your words go to the Butler, which
    # passes on what's for a task; a task starting must not take your next message.
    rows = list_sessions(chat_id, project, max_age_secs=None)
    return next((r for r in rows if not (r["origin"] or "").startswith(("device-run:", "team:", "ticket", "node:", "mirror:"))
                 and r["origin"] != "butler"), None)


def set_placeholder_title(session_id: str, title: str) -> None:
    """A name to show until the first turn, which the titler still replaces with the chat's subject
    (title_source stays 'auto'). A new Butler (bridge/butler.py) wears "Butler · <project>" until then."""
    with closing(_connect()) as c:
        c.execute("UPDATE sessions SET title=?, title_source='auto' WHERE id=?", (title[:60], session_id))


def sessions_with_node_like(fragment: str) -> list:
    """Sessions whose node meta mentions this id (bridge/node_mirror.py: a remote id's row here)."""
    if not fragment:
        return []
    with closing(_connect()) as c:
        rows = c.execute("SELECT * FROM sessions WHERE node LIKE ? LIMIT 20",
                         (f"%{fragment.replace('%', '').replace('_', '')}%",)).fetchall()
    return [dict(r) for r in rows]


def touch_session(session_id: str) -> None:
    """Make a chat the newest of its project: where the bot's next message goes (/butler)."""
    with closing(_connect()) as c:
        c.execute("UPDATE sessions SET updated=? WHERE id=?", (time.time(), session_id))


def projects_by_recency(chat_id: int) -> list[str]:
    """Every project key this chat has a session in, newest activity first,
    archived ones included (NEW PROJECT's path hints: a folder you worked in is
    one you may want again, and one you never did is "not added yet")."""
    with closing(_connect()) as c:
        return [r["project"] for r in c.execute(
            "SELECT project, MAX(updated) AS u FROM sessions WHERE chat_id=? "
            "GROUP BY project ORDER BY u DESC", (chat_id,))]


def list_sessions_all(chat_id: int, include_archived: bool = False,
                      max_age_secs: float | None = LIST_MAX_AGE_SECS, *, keep_butlers: bool = False) -> list[dict]:
    """Every session for a chat across all projects (dashboard sidebar tree)."""
    q = f"SELECT {_COLS} FROM sessions WHERE chat_id=? AND parent_session IS NULL"
    params: list = [chat_id]
    if not include_archived:
        q += " AND archived=0"
    if max_age_secs is not None:
        q += " AND (updated >= ? OR butler IS NOT NULL)" if keep_butlers else " AND updated >= ?"
        params.append(time.time() - max_age_secs)
    q += " ORDER BY project, updated DESC"
    with closing(_connect()) as c:
        return [dict(r) for r in c.execute(q, params).fetchall()]


def old_butler_tasks(chat_id: int, max_age_secs: float = LIST_MAX_AGE_SECS) -> list[dict]:
    """The task chats list_sessions_all's age cutoff dropped while their Butler, which outlives
    it, still lists: the dashboard nests them under that Butler in PROJECTS and shows them nowhere
    else. Archived chats, and those of an archived or former Butler, stay out. Another machine's
    (origin mirror:<node>) name their Butler in `node`, so the caller checks that one lists."""
    with closing(_connect()) as c:
        return [dict(r) for r in c.execute(
            f"SELECT {_COLS} FROM sessions WHERE chat_id=? AND parent_session IS NULL AND archived=0 "
            "AND updated < ? AND ((origin='butler' AND id IN (SELECT t.session FROM butler_tasks t "
            "JOIN sessions b ON b.id=t.butler WHERE b.archived=0 AND b.butler IS NOT NULL)) "
            "OR (origin LIKE 'mirror:%' AND node LIKE '%\"butler_of\"%')) ORDER BY updated DESC",
            (chat_id, time.time() - max_age_secs)).fetchall()]


def resolve_session(chat_id: int, project: str,
                    session_id: str | None = None) -> dict | None:
    """The non-creating half of ensure_session: a valid given id for this chat,
    else the latest for the project, else None. Lets a caller see which session a
    run WOULD resume without creating one (the relevance guardrail)."""
    if session_id:
        s = get_session(session_id)
        if s and s["chat_id"] == chat_id:
            return s
    return latest_session(chat_id, project)


def ensure_session(chat_id: int, project: str, session_id: str | None = None, *,
                   origin: str | None = None, cwd: str | None = None,
                   permission_mode: str | None = None,
                   profile_id: str | None = None) -> dict:
    """Resolve a session: a valid given id for this chat, else the latest for the
    project, else a fresh one. The origin/cwd/permission_mode/profile_id are
    applied ONLY when a new session is created (resuming an existing one leaves
    it untouched)."""
    return resolve_session(chat_id, project, session_id) or create_session(
        chat_id, project, origin=origin, cwd=cwd, permission_mode=permission_mode,
        profile_id=profile_id)


def set_claude_session_id(session_id: str, claude_sid: str | None) -> None:
    """Link a store row to its claude session. Clears fork_from: once a forked
    copy has its own id, the pending fork is spent, and leaving it set would make
    every later run re-fork off the original."""
    with closing(_connect()) as c:
        c.execute("UPDATE sessions SET claude_session_id=?, updated=?, "
                  "fork_from=NULL WHERE id=?",
                  (claude_sid, time.time(), session_id))


def set_permission_mode(session_id: str, mode: str | None) -> None:
    with closing(_connect()) as c:
        c.execute("UPDATE sessions SET permission_mode=? WHERE id=?", (mode, session_id))


def set_run_settings(session_id: str, model: "str | None" = None,
                     permission_mode: "str | None" = None) -> None:
    """Save a model and/or permission-mode pick to the session — the row every
    surface's next run reads (runner.start_streaming_job). None
    leaves that half alone; there is no clearing a pick. Only people's picks
    land here (the /run and settings routes): internal callers run their own
    values without writing them. Validated by the servers'
    normalize_model_effort / normalize_permission_mode, not here."""
    with closing(_connect()) as c:
        c.execute("UPDATE sessions SET model=COALESCE(?, model), "
                  "permission_mode=COALESCE(?, permission_mode) WHERE id=?",
                  (model, permission_mode, session_id))


_SESSION_FIELDS = {"model", "permission_mode", "effort", "style", "profile_id", "agent_session_id",
                   "chat_config", "handoff", "butler"}


def set_session_field(session_id: str, field: str, value: "str | None") -> None:
    """Write one run-setting column (or an agent turn's own session id), NULL
    included — set_run_settings can't clear, and a profiled session's NULL
    means 'follow the profile'."""
    if field not in _SESSION_FIELDS:
        raise ValueError(f"not a settable session field: {field}")
    with closing(_connect()) as c:
        c.execute(f"UPDATE sessions SET {field}=? WHERE id=?", (value, session_id))


def edit_butler(session_id: str, change) -> "dict | None":
    """Change a Butler's meta (the `butler` column) in one write lock, so a pin, a dismissal and
    a message arriving together each keep the others' keys. `change(meta)` edits the dict in
    place. Returns the meta as kept, or None when the chat is no Butler."""
    with closing(_connect()) as c:
        c.execute("BEGIN IMMEDIATE")
        r = c.execute("SELECT butler FROM sessions WHERE id=?", (session_id,)).fetchone()
        m = parse_json(r["butler"]) if r and r["butler"] else None
        if isinstance(m, dict):
            was = json.dumps(m)
            change(m)
            if json.dumps(m) != was:
                c.execute("UPDATE sessions SET butler=? WHERE id=?", (json.dumps(m), session_id))
        c.execute("COMMIT")
    return m if isinstance(m, dict) else None


def set_tg_thread(session_id: str, thread: "int | None") -> None:
    """The session's Telegram topic (bridge/tgtopics.py); None forgets it."""
    with closing(_connect()) as c:
        c.execute("UPDATE sessions SET tg_thread=? WHERE id=?", (thread, session_id))


def session_by_thread(chat_id: int, thread: int) -> "dict | None":
    """The session a Telegram topic belongs to, the newest if two ever share it."""
    with closing(_connect()) as c:
        return _row(c.execute("SELECT * FROM sessions WHERE chat_id=? AND tg_thread=? "
                              "ORDER BY updated DESC LIMIT 1", (chat_id, thread)).fetchone())


def count_turns(session_id: str) -> int:
    with closing(_connect()) as c:
        return c.execute("SELECT COUNT(*) FROM turns WHERE session_id=?",
                         (session_id,)).fetchone()[0]


def tool_images_since(chat_id: int, t: float) -> list[tuple[str, str, float]]:
    """(session id, path, ts) for every picture a tool handed back since `t`
    in this chat: the `images` of its tool_done events, which is what the WORK
    zone shows. Only sessions with a turn started since `t` (or still running)
    are read, each through its own (session_id, seq) key, and of a day's thousands
    of tool results only the few that name pictures come out to be parsed."""
    pick = "SELECT t.session_id FROM turns t CROSS JOIN sessions s ON s.id=t.session_id WHERE s.chat_id=? AND "
    with closing(_connect()) as c:
        # ALL: to drop doubles itself SQLite walks every turn there is, in session order
        sids = {r[0] for r in c.execute(f"{pick} t.started>=? UNION ALL {pick} t.status='running'",
                                        (chat_id, t, chat_id))}
        rows = [(sid, r["payload"], r["ts"]) for sid in sids for r in c.execute(
            "SELECT payload, ts FROM events WHERE session_id=? AND type='tool_done' AND ts>=? "
            "AND instr(payload, '\"images\"')", (sid, t))]
    out = []
    for sid, payload, ts in rows:
        try:
            images = json.loads(payload).get("images") or []
        except (TypeError, ValueError, AttributeError):
            continue
        out += [(sid, p, ts) for p in images if isinstance(p, str)]
    return out


def projects_of(ids) -> dict[str, tuple[str, str]]:
    """{id: (project, session id)} for each turn or session id in `ids`; an
    upload folder is named for one or the other. A session's project is its
    main checkout's rel even while it runs in a worktree."""
    ids = [i for i in ids if isinstance(i, str)]
    out: dict[str, tuple[str, str]] = {}
    with closing(_connect()) as c:
        for i in range(0, len(ids), 500):   # under SQLite's old 999-parameter ceiling
            part = ids[i:i + 500]
            marks = ",".join("?" * len(part))
            for r in c.execute(f"SELECT id, project FROM sessions WHERE id IN ({marks})", part):
                out[r["id"]] = (r["project"], r["id"])
            for r in c.execute("SELECT t.id, s.project, s.id AS sid FROM turns t JOIN sessions s "
                               f"ON s.id=t.session_id WHERE t.id IN ({marks})", part):
                out[r["id"]] = (r["project"], r["sid"])
    return out


def titles_of(ids) -> "dict[str, str]":
    """{session id: its title now ("" while untitled)} for each id in `ids` that still exists.
    A link from something a chat made (a design board, a saved view) names the chat with it."""
    ids = list(dict.fromkeys(i for i in ids if isinstance(i, str) and i))
    out: dict[str, str] = {}
    with closing(_connect()) as c:
        for i in range(0, len(ids), 500):   # under SQLite's old 999-parameter ceiling
            part = ids[i:i + 500]
            marks = ",".join("?" * len(part))
            for r in c.execute(f"SELECT id, title FROM sessions WHERE id IN ({marks})", part):
                out[r["id"]] = r["title"] or ""
    return out


def data_events(session_id: str, types: tuple = ("data",)) -> "list[dict]":
    """A chat's events of `types`, oldest first, each with the seq that names it in the chat
    and when it landed: the views (show_data) and boards (show_design) a chat drew."""
    types = tuple(t for t in types if isinstance(t, str)) or ("data",)
    with closing(_connect()) as c:
        rows = c.execute(
            f"SELECT seq, turn_id, payload, ts FROM events WHERE session_id=? AND type IN ({','.join('?' * len(types))}) "
            "ORDER BY seq", (session_id, *types)).fetchall()
    out = []
    for r in rows:
        try:
            ev = json.loads(r["payload"])
        except (TypeError, ValueError):
            continue
        if isinstance(ev, dict):
            out.append({"seq": r["seq"], "turn": r["turn_id"], "ts": r["ts"], "ev": ev})
    return out


def profile_has_agent_session(pid: str) -> bool:
    """Has any session bound to this profile opened an agent session yet?"""
    with closing(_connect()) as c:
        return c.execute("SELECT 1 FROM sessions WHERE profile_id=? AND agent_session_id "
                         "IS NOT NULL LIMIT 1", (pid,)).fetchone() is not None


def unbind_profile(pid: str, model: "str | None", mode: "str | None",
                   effort: "str | None", style: "str | None", tools_json: "str | None",
                   clear: bool = False) -> None:
    """A deleted profile's sessions keep running what it gave them: each knob
    they never set by hand takes the profile's value, then the binding goes.
    clear (a non-Claude agent's profile): they fall back to Claude, where its
    ids mean nothing, so model, mode and effort go to NULL, hand-set ones too."""
    with closing(_connect()) as c:
        if clear:
            c.execute("UPDATE sessions SET model=NULL, permission_mode=NULL, effort=NULL, "
                      "disabled_tools=COALESCE(disabled_tools, ?), profile_id=NULL "
                      "WHERE profile_id=?", (tools_json, pid))
            return
        c.execute("UPDATE sessions SET model=COALESCE(model, ?), "
                  "permission_mode=COALESCE(permission_mode, ?), "
                  "effort=COALESCE(effort, ?), style=COALESCE(style, ?), "
                  "disabled_tools=COALESCE(disabled_tools, ?), profile_id=NULL "
                  "WHERE profile_id=?", (model, mode, effort, style, tools_json, pid))


def set_fallback_policy(session_id: str, policy: str | None) -> None:
    """What to do when this session's turn dies on a usage limit; None = the
    configured default. Validated by ladder.policy_for, not here."""
    with closing(_connect()) as c:
        c.execute("UPDATE sessions SET fallback_policy=? WHERE id=?",
                  (policy, session_id))


def set_ctx_tokens(session_id: str, tokens: "int | None") -> None:
    """How full the window was on this session's last measured request. Written
    once per turn, not once per message — see runner._run_streaming."""
    with closing(_connect()) as c:
        c.execute("UPDATE sessions SET ctx_tokens=? WHERE id=?",
                  (tokens, session_id))


def get_autocompact(session_id: str) -> "str | None":
    """This session's auto-compact window, or None to leave the CLI's default."""
    with closing(_connect()) as c:
        row = c.execute("SELECT autocompact FROM sessions WHERE id=?",
                        (session_id,)).fetchone()
    return (row["autocompact"] or None) if row else None


def set_autocompact(session_id: str, value: "str | None") -> None:
    """Validated by the servers' normalize_autocompact, not here."""
    with closing(_connect()) as c:
        c.execute("UPDATE sessions SET autocompact=? WHERE id=?",
                  (value, session_id))


def set_work_cwd(session_id: str, path: "str | None") -> None:
    """Record (or clear, with None) the worktree this session's shell moved into.
    Verified as a worktree of the session's repo by the caller — this only
    stores."""
    with closing(_connect()) as c:
        c.execute("UPDATE sessions SET work_cwd=? WHERE id=?", (path, session_id))


def rehome(session_id: str, project: str, cwd: str) -> None:
    """File a session under the tree it moved into once the dir it started in is
    gone: that tree becomes its project and cwd, and the detour ends."""
    with closing(_connect()) as c:
        c.execute("UPDATE sessions SET project=?, cwd=?, work_cwd=NULL WHERE id=?",
                  (project, cwd, session_id))


def set_ref(session_id: str, ref: str) -> None:
    """File a plugin run's session under the job that started it (see init)."""
    with closing(_connect()) as c:
        c.execute("UPDATE sessions SET ref=? WHERE id=?", (ref, session_id))


def set_job(session_id: str, job: dict) -> None:
    """File a Rivendell job's facts on its session (see init)."""
    with closing(_connect()) as c:
        c.execute("UPDATE sessions SET job=? WHERE id=?", (json.dumps(job), session_id))


def parse_job(raw: "str | None") -> dict | None:
    """A Rivendell session's stored job (set_job), or None for any other session."""
    return parse_goal(raw)    # the same rule as a goal's: a JSON object, else None


def rivendell_without_job() -> list[dict]:
    """The sessions with no job filed yet that may be Rivendell's (rivendell_jobs.
    backfill): a Rivendell origin or a folder only Rivendell's runs make (flagged
    `rivendell`), or a title that opens like a Rivendell prompt. Each comes with
    the prompt it started on and its last answer's text."""
    with closing(_connect()) as c:
        rows = c.execute(
            "SELECT s.id, s.ref, s.title, s.title_source, "
            "(s.origin LIKE 'rivendell%' OR s.project LIKE '/.bridge_uploads/meetings%' "
            " OR s.project LIKE '/.bridge_uploads/video%') AS rivendell, "
            "(SELECT t.prompt FROM turns t WHERE t.session_id=s.id ORDER BY t.seq LIMIT 1) AS prompt, "
            "(SELECT e.payload FROM events e WHERE e.session_id=s.id AND e.type='result' "
            " ORDER BY e.seq DESC LIMIT 1) AS result "
            "FROM sessions s WHERE s.job IS NULL AND (s.origin LIKE 'rivendell%' "
            # The folders only Rivendell's runs make (rivendell.py; dashboard lib/jobs).
            "OR s.project LIKE '/.bridge_uploads/meetings%' OR s.project LIKE '/.bridge_uploads/video%' "
            # …or a terminal-indexed run whose title is a Rivendell template's opening.
            "OR s.title LIKE 'You are %')").fetchall()
    out = []
    for r in rows:
        d = dict(r)
        try:
            d["result"] = (json.loads(d["result"]) or {}).get("result") if d["result"] else None
        except (ValueError, AttributeError):
            d["result"] = None
        out.append(d)
    return out
def set_device(session_id: str, meta: dict) -> None:
    """File a teammate's device run's facts on its session (see init)."""
    with closing(_connect()) as c:
        c.execute("UPDATE sessions SET device=? WHERE id=?", (json.dumps(meta), session_id))


def set_node(session_id: str, meta: "dict | None") -> None:
    """Where a chat's turns run (bridge/node_run.py); None = this machine."""
    with closing(_connect()) as c:
        c.execute("UPDATE sessions SET node=? WHERE id=?",
                  (json.dumps(meta) if meta else None, session_id))


def title_if_untitled(session_id: str, title: str) -> bool:
    """Name a session that has no title, leaving `updated` (and its place in the
    lists) alone. False when it had one."""
    if not title:
        return False
    with closing(_connect()) as c:
        n = c.execute("UPDATE sessions SET title=?, title_source='auto' WHERE id=? "
                      "AND (title IS NULL OR title='')", (title, session_id)).rowcount
    return bool(n)


def upsert_mirror(chat_id: int, sid: str, project: str, title: "str | None",
                  updated: float, created: float, meta: dict,
                  archived: bool = False) -> str:
    """A paired machine's chat, listed here (bridge/node_mirror.py): same id as
    there, origin mirror:<node>. "new", "changed" or "same"; "taken" when a chat
    of this machine's own has that id (never overwritten)."""
    node = str(meta.get("id") or "")
    with closing(_connect()) as c:
        c.execute("BEGIN IMMEDIATE")
        r = c.execute("SELECT origin, title, updated, project, archived FROM sessions "
                      "WHERE id=?", (sid,)).fetchone()
        if r is None:
            c.execute(
                "INSERT INTO sessions(id,chat_id,project,title,title_source,created,"
                "updated,archived,origin,node) VALUES(?,?,?,?,'mirror',?,?,?,?,?)",
                (sid, chat_id, project, title, created, updated, int(archived),
                 f"mirror:{node}", json.dumps(meta)))
            c.execute("COMMIT")
            return "new"
        if r["origin"] != f"mirror:{node}":
            c.execute("COMMIT")
            return "taken"
        if (r["title"], r["project"], bool(r["archived"])) == (
                title, project, bool(archived)) and float(r["updated"]) >= float(updated):
            c.execute("COMMIT")
            return "same"
        # `updated` only moves forward: a turn run from here moved it already.
        c.execute("UPDATE sessions SET title=?, project=?, archived=?, "
                  "updated=MAX(updated, ?) WHERE id=?",
                  (title, project, int(archived), updated, sid))
        c.execute("COMMIT")
        return "changed"


def mirror_turns(session_id: str, runtime: str, turns: list[dict], their_now: "float | None" = None) -> list[str]:
    """Add or update a mirrored chat's turns (bridge/node_mirror.py), as the machine
    that ran them reported them; returns the ids that are new here. `runtime` marks
    them as run there, so node_run.catch_up doesn't tell that machine its own turns.
    `their_now`: that machine's clock as it reported them, to place said_at on this one's."""
    new = []
    with closing(_connect()) as c:
        c.execute("BEGIN IMMEDIATE")
        for t in turns:
            tok = t.get("tokens") or {}
            have = c.execute("SELECT 1 FROM turns WHERE id=?", (t["id"],)).fetchone()
            if have:
                # The sender too: rows copied before it came along read as yours.
                c.execute("UPDATE turns SET status=?, cost=?, elapsed=?, sent_by=COALESCE(sent_by,?), "
                          "sent_why=COALESCE(sent_why,?), said_at=COALESCE(said_at,?) WHERE id=? AND session_id=?",
                          (t.get("status") or "done", t.get("cost"), t.get("elapsed"),
                           t.get("sent_by"), t.get("sent_why"), sender.here(t.get("said_at"), their_now),
                           t["id"], session_id))
                continue
            seq = c.execute("SELECT COALESCE(MAX(seq),-1)+1 AS n FROM turns WHERE "
                            "session_id=?", (session_id,)).fetchone()["n"]
            c.execute(
                "INSERT INTO turns(id,session_id,seq,prompt,attachments,status,cost,"
                "elapsed,started,model,runtime,tok_in,tok_out,tok_cache_w,tok_cache_r,"
                "effort,permission_mode,sent_by,sent_why,said_at) VALUES(?,?,?,?,'[]',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (t["id"], session_id, seq, t.get("prompt") or "",
                 t.get("status") or "done", t.get("cost"), t.get("elapsed"),
                 t.get("started") or time.time(), t.get("model"), runtime,
                 tok.get("in", t.get("tok_in")), tok.get("out", t.get("tok_out")),
                 tok.get("cache_w", t.get("tok_cache_w")),
                 tok.get("cache_r", t.get("tok_cache_r")),
                 t.get("effort"), t.get("permission_mode"), t.get("sent_by"), t.get("sent_why"),
                 sender.here(t.get("said_at"), their_now)))
            new.append(t["id"])
        c.execute("COMMIT")
    return new


def parse_device(raw: "str | None") -> dict | None:
    """A device run's stored facts (set_device), or None for any other session."""
    return parse_goal(raw)    # the same rule as a goal's: a JSON object, else None


def set_team(session_id: str, meta: dict) -> None:
    """File what a teammate's share was on the session it became (see init)."""
    with closing(_connect()) as c:
        c.execute("UPDATE sessions SET team=? WHERE id=?", (json.dumps(meta), session_id))


def parse_team(raw: "str | None") -> dict | None:
    """A received share's stored facts (set_team), or None for any other session."""
    return parse_goal(raw)


def set_spun_from(session_id: str, meta: dict) -> None:
    """File the chat a spin-off came from on it (see init)."""
    with closing(_connect()) as c:
        c.execute("UPDATE sessions SET spun_from=? WHERE id=?", (json.dumps(meta), session_id))


def spun_off_from(session_id: str) -> list:
    """The ids of every session spun off from `session_id` (its spun_from names it), oldest first."""
    with closing(_connect()) as c:
        return [r[0] for r in c.execute(
            "SELECT id FROM sessions WHERE spun_from IS NOT NULL AND json_extract(spun_from, '$.session')=? "
            "ORDER BY created", (session_id,)).fetchall()]


def delete_session(session_id: str) -> None:
    """A session and everything under it: its events, turns and shares, then the
    row. For a device run past its week (device_view.prune), whose view can hold
    the asker's code."""
    with closing(_connect()) as c:
        c.execute("BEGIN IMMEDIATE")
        for table in ("message_pins", "events", "turns", "shares", "agent_sessions"):
            c.execute(f"DELETE FROM {table} WHERE session_id=?", (session_id,))
        c.execute("DELETE FROM channel_messages WHERE chat=?", (session_id,))
        c.execute("DELETE FROM held_turns WHERE session=?", (session_id,))
        c.execute("DELETE FROM sessions WHERE id=?", (session_id,))
        c.execute("COMMIT")


def sessions_for_refs(refs: list[str]) -> dict[str, str]:
    """ref -> the newest session filed under it. A request run again (a catch-up
    after a restart re-claims it) gets a second session; the newest is the one
    whose work the request now shows.
    ponytail: one IN (…) bind per ref — a tab lists one repo's open tasks, far
    under SQLite's variable limit; chunk it if a caller ever passes thousands."""
    if not refs:
        return {}
    with closing(_connect()) as c:
        rows = c.execute(
            f"SELECT ref, id FROM sessions WHERE ref IN ({','.join('?' * len(refs))}) "
            "ORDER BY created, rowid", list(refs)).fetchall()
    return {r["ref"]: r["id"] for r in rows}


def parse_goal(raw: "str | None") -> dict | None:
    """The stored goal JSON as {objective, state, iter}, or None. Shared with the
    session-brief serializer, which already holds the row and shouldn't re-query."""
    if not raw:
        return None
    try:
        g = json.loads(raw)
    except ValueError:
        return None                # hand-edited or truncated JSON — no goal
    return g if isinstance(g, dict) else None


def parse_str_list(raw: "str | None") -> list[str]:
    """A stored JSON array as a list of strings; anything malformed reads as []."""
    if not raw:
        return []
    try:
        v = json.loads(raw)
    except ValueError:
        return []
    return [t for t in v if isinstance(t, str)] if isinstance(v, list) else []


# --- shares -----------------------------------------------------------------
# A share is a read-only view of one session at an unguessable URL, good until
# it expires. The token IS the authorisation, so it never appears in a list the
# dashboard shows to anyone but its owner, and every read re-checks the clock.

SHARE_MAX_DAYS = 7


def create_share(session_id: str, days: int = 7) -> dict:
    """Mint a share for `session_id`. Days is clamped to 1..7 — a link that
    outlives your memory of making it is the one that leaks."""
    days = max(1, min(SHARE_MAX_DAYS, int(days or 7)))
    now = time.time()
    row = {"token": secrets.token_urlsafe(24), "session_id": session_id,
           "created": now, "expires": now + days * 86400}
    with closing(_connect()) as c:
        c.execute("INSERT INTO shares(token,session_id,created,expires) "
                  "VALUES(?,?,?,?)",
                  (row["token"], session_id, row["created"], row["expires"]))
    return row


def get_share(token: str) -> "dict | None":
    """The live share for `token`, or None when it's unknown or expired. Expiry
    is enforced here rather than by a sweeper, so a link dies on time even if
    nothing has pruned the table."""
    if not token:
        return None
    with closing(_connect()) as c:
        r = c.execute("SELECT * FROM shares WHERE token=?", (token,)).fetchone()
    if r is None or r["expires"] <= time.time():
        return None
    return dict(r)


def list_shares(session_id: str) -> list[dict]:
    """Live shares for a session, newest first."""
    with closing(_connect()) as c:
        rows = c.execute(
            "SELECT * FROM shares WHERE session_id=? AND expires>? "
            "ORDER BY created DESC", (session_id, time.time())).fetchall()
    return [dict(r) for r in rows]


def revoke_shares(session_id: str) -> int:
    """Kill every share for a session. Returns how many were live."""
    live = len(list_shares(session_id))
    with closing(_connect()) as c:
        c.execute("DELETE FROM shares WHERE session_id=?", (session_id,))
    return live


def prune_shares() -> int:
    """Drop expired rows. Housekeeping only — get_share already refuses them."""
    with closing(_connect()) as c:
        cur = c.execute("DELETE FROM shares WHERE expires<=?", (time.time(),))
    return cur.rowcount or 0




DEFAULT_TOOLS_KEY = "default_disabled_tools"


def default_disabled_tools() -> list[str]:
    """Deny rules a session starts with, until it's configured its own.

    Editable from the Tools modal (SAVE AS DEFAULT); config.MCP_SERVERS only
    seeds it the first time, so changing the default never needs a restart.

    Why there is a default at all: the configured MCP servers carry ~263k
    tokens of tool schemas — more than the whole 200k window — and Claude Code
    only *sometimes* loads them lazily. A session that draws the eager path is
    born over the limit and cannot recover ("Prompt is too long", then
    autocompact thrashing forever, because compaction shrinks the conversation
    and never the system prompt). Denying a server by bare name keeps its
    schemas out either way."""
    from bridge import toolsets  # local: toolsets imports runner
    stored = get_setting(DEFAULT_TOOLS_KEY)
    if stored is not None:
        return parse_str_list(stored)
    allowed = {s.strip() for s in config.MCP_SERVERS.split(",") if s.strip()}
    return sorted(s["rule"] for s in toolsets.servers() if s["name"] not in allowed)


def parse_disabled_tools(raw: "str | None") -> list[str]:
    """Deny rules for a session (see bridge/toolsets.py), from the stored column.

    NULL means never configured, and falls back to default_disabled_tools().
    A stored "[]" is a real choice (everything on) and is honoured — including
    by the run itself, which no longer re-denies on top."""
    return default_disabled_tools() if raw is None else parse_str_list(raw)


# --- notices (bridge/notices.py owns what they mean) -----------------------------

def add_notice(kind: str, subject: str, title: str, body: str, meta: dict) -> int:
    with closing(_connect()) as c:
        return c.execute(
            "INSERT INTO notices(at,kind,subject,title,body,meta) VALUES(?,?,?,?,?,?)",
            (time.time(), kind, subject, title, body, json.dumps(meta))).lastrowid


def list_notices(since_ts: float, limit: int, kinds: tuple = ()) -> list[dict]:
    """Newest first, `meta` decoded (a row that won't decode reads as {}); `kinds`
    narrows it to those."""
    only = f" AND kind IN ({','.join('?' * len(kinds))})" if kinds else ""
    with closing(_connect()) as c:
        rows = c.execute(f"SELECT * FROM notices WHERE at>=?{only} ORDER BY id DESC LIMIT ?",
                         (since_ts, *kinds, limit)).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        try:
            meta = json.loads(d["meta"] or "{}")
        except ValueError:
            meta = {}
        d["meta"] = meta if isinstance(meta, dict) else {}
        out.append(d)
    return out


def mark_notices_read(ids: "list[int] | None") -> int:
    """Mark these unread notices read (None: every unread one). How many changed."""
    with closing(_connect()) as c:
        if ids is None:
            return c.execute("UPDATE notices SET read_at=? WHERE read_at IS NULL",
                             (time.time(),)).rowcount
        if not ids:
            return 0
        q = ",".join("?" * len(ids))
        return c.execute(f"UPDATE notices SET read_at=? WHERE read_at IS NULL AND id IN ({q})",
                         (time.time(), *ids)).rowcount


def update_notice(nid: int, title: str, body: str, meta: dict) -> bool:
    """Rewrite a row's words in place: its id, time and read mark stay, so it is
    not news again. False when the row is gone."""
    with closing(_connect()) as c:
        return c.execute("UPDATE notices SET title=?, body=?, meta=? WHERE id=?",
                         (title, body, json.dumps(meta), nid)).rowcount > 0


def delete_notice(nid: int) -> None:
    with closing(_connect()) as c:
        c.execute("DELETE FROM notices WHERE id=?", (nid,))


def prune_notices(before_ts: float, keep: tuple = ()) -> None:
    """Drop rows older than before_ts, except those of the `keep` kinds."""
    spare = f" AND kind NOT IN ({','.join('?' * len(keep))})" if keep else ""
    with closing(_connect()) as c:
        c.execute(f"DELETE FROM notices WHERE at<?{spare}", (before_ts, *keep))


def get_setting(key: str) -> "str | None":
    with closing(_connect()) as c:
        row = c.execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()
    return row["value"] if row else None


def set_setting(key: str, value: "str | None") -> None:
    """None deletes the key, which is how a setting goes back to its config default."""
    with closing(_connect()) as c:
        if value is None:
            c.execute("DELETE FROM settings WHERE key=?", (key,))
        else:
            c.execute("INSERT INTO settings(key, value) VALUES(?, ?) "
                      "ON CONFLICT(key) DO UPDATE SET value=excluded.value", (key, value))


def get_disabled_tools(session_id: str) -> list[str]:
    """Deny rules switched on for this session (see bridge/toolsets.py)."""
    with closing(_connect()) as c:
        row = c.execute("SELECT disabled_tools FROM sessions WHERE id=?",
                        (session_id,)).fetchone()
    return parse_disabled_tools(row["disabled_tools"]) if row else []


def set_disabled_tools(session_id: str, rules: list[str]) -> None:
    # Always a JSON list, never NULL: "[]" has to mean "user switched everything
    # on" and stay distinguishable from the never-configured default above.
    with closing(_connect()) as c:
        c.execute("UPDATE sessions SET disabled_tools=? WHERE id=?",
                  (json.dumps(rules), session_id))


def get_goal(session_id: str) -> dict | None:
    """This session's goal as {objective, state, iter}, or None if it has none."""
    with closing(_connect()) as c:
        row = c.execute("SELECT goal FROM sessions WHERE id=?",
                        (session_id,)).fetchone()
    return parse_goal(row["goal"]) if row else None


def set_goal(session_id: str, goal: dict | None) -> None:
    """Replace this session's goal; None clears it."""
    with closing(_connect()) as c:
        c.execute("UPDATE sessions SET goal=? WHERE id=?",
                  (json.dumps(goal) if goal else None, session_id))


def get_council(session_id: str) -> dict | None:
    """This session's council run state, or None if it has none."""
    with closing(_connect()) as c:
        row = c.execute("SELECT council FROM sessions WHERE id=?",
                        (session_id,)).fetchone()
    return parse_goal(row["council"]) if row else None


def set_council(session_id: str, council: dict | None) -> None:
    """Replace this session's council state; None clears it."""
    with closing(_connect()) as c:
        c.execute("UPDATE sessions SET council=? WHERE id=?",
                  (json.dumps(council) if council else None, session_id))


def set_cwd(session_id: str, cwd: str | None) -> None:
    with closing(_connect()) as c:
        c.execute("UPDATE sessions SET cwd=? WHERE id=?", (cwd, session_id))


def set_origin(session_id: str, origin: str | None) -> None:
    with closing(_connect()) as c:
        c.execute("UPDATE sessions SET origin=? WHERE id=?", (origin, session_id))


def set_subject_title(session_id: str, title: str) -> None:
    """Replace an auto (first-prompt) title with an LLM-generated subject, marking
    it 'subject'. No-op once the title is already a subject or a manual rename — so
    we never regenerate and never clobber a name the user chose."""
    with closing(_connect()) as c:
        c.execute("UPDATE sessions SET title=?, title_source='subject' "
                  "WHERE id=? AND title_source='auto'", (title, session_id))


def rename(session_id: str, title: str) -> None:
    with closing(_connect()) as c:
        c.execute("UPDATE sessions SET title=?, title_source='manual' WHERE id=?",
                  (title, session_id))


LIFECYCLES = ("done", "abandoned", "backlog")   # NULL = still active


def archive(session_id: str, archived: bool = True) -> None:
    """Hide/unhide a session. Keeps `lifecycle` in step so the two can't drift:
    archiving with no stated reason reads as 'done', un-archiving clears it."""
    with closing(_connect()) as c:
        c.execute(
            "UPDATE sessions SET archived=?, updated=?, "
            "lifecycle=CASE WHEN ?=1 THEN COALESCE(lifecycle,'done') ELSE NULL END "
            "WHERE id=? OR parent_session=?",   # a chat's helpers go with it
            (1 if archived else 0, time.time(), 1 if archived else 0, session_id, session_id))


def archive_unused(session_id: str) -> bool:
    """archive(), only for a session with no turn and no helper; says whether it did. One
    statement, so a turn that starts meanwhile is seen or comes after."""
    with closing(_connect()) as c:
        return c.execute(
            "UPDATE sessions SET archived=1, updated=?, lifecycle=COALESCE(lifecycle,'done') WHERE id=? "
            "AND NOT EXISTS (SELECT 1 FROM turns WHERE session_id=sessions.id) "
            "AND NOT EXISTS (SELECT 1 FROM sessions h WHERE h.parent_session=sessions.id)",
            (time.time(), session_id)).rowcount > 0


def latest_turn_id(session_id: str) -> "str | None":
    with closing(_connect()) as c:
        row = c.execute("SELECT id FROM turns WHERE session_id=? "
                        "ORDER BY seq DESC LIMIT 1", (session_id,)).fetchone()
    return row["id"] if row else None


def newest_turns(session_id: str, n: int) -> list:
    """How the session's newest turns stand, newest first (bridge/only_if.py)."""
    with closing(_connect()) as c:
        return [dict(r) for r in c.execute("SELECT id, seq, status, started, elapsed FROM turns WHERE session_id=? "
                                           "ORDER BY seq DESC LIMIT ?", (session_id, n))]


def turn_at(session_id: str, at: "float | None") -> "str | None":
    """The turn this chat was in, or had just ended, at that time."""
    with closing(_connect()) as c:
        row = c.execute("SELECT id FROM turns WHERE session_id=? AND started<=? ORDER BY seq DESC LIMIT 1",
                        (session_id, at or 0)).fetchone()
    return row["id"] if row else None


def set_held_turn(turn_id: str, session_id: str, hold: dict) -> None:
    with closing(_connect()) as c:
        c.execute("INSERT OR REPLACE INTO held_turns(turn,session,hold) VALUES(?,?,?)",
                  (turn_id, session_id, json.dumps(hold)))


def held_turn(turn_id: "str | None") -> "dict | None":
    """Where that turn is held to (bridge/run_target.py), or None for any other turn."""
    if not turn_id:
        return None
    with closing(_connect()) as c:
        row = c.execute("SELECT hold FROM held_turns WHERE turn=?", (turn_id,)).fetchone()
    return json.loads(row["hold"]) if row else None


def held_cut(session_id: str) -> "str | None":
    """The newest held turn that no finished turn came after: one a resume may be about."""
    with closing(_connect()) as c:
        row = c.execute(
            "SELECT t.id FROM turns t JOIN held_turns h ON h.turn=t.id WHERE t.session_id=? AND t.status<>'done' "
            "AND t.seq > COALESCE((SELECT MAX(seq) FROM turns WHERE session_id=? AND status='done'), -1) "
            "ORDER BY t.seq DESC LIMIT 1", (session_id, session_id)).fetchone()
    return row["id"] if row else None


def running_turn_id(session_id: str) -> "str | None":
    with closing(_connect()) as c:
        row = c.execute("SELECT id FROM turns WHERE session_id=? AND status='running' "
                        "ORDER BY seq DESC LIMIT 1", (session_id,)).fetchone()
    return row["id"] if row else None


def turn_prompt(turn_id: str) -> "str | None":
    with closing(_connect()) as c:
        row = c.execute("SELECT prompt FROM turns WHERE id=?", (turn_id,)).fetchone()
    return row["prompt"] if row else None


def recent_turns(session_id: str, limit: int) -> list[dict]:
    """The session's newest turns, newest first: id, prompt and who sent it."""
    with closing(_connect()) as c:
        return [dict(r) for r in c.execute("SELECT id, prompt, sent_by FROM turns WHERE session_id=? "
                                           "ORDER BY seq DESC LIMIT ?", (session_id, limit))]


def audit_turns(since: float) -> list[dict]:
    """Turns started since `since` sent as /ponytail-audit, newest first, with their
    session's checkout and title (paths reuses another chat's audit)."""
    with closing(_connect()) as c:
        return [dict(r) for r in c.execute(
            "SELECT t.id, t.session_id, t.prompt, t.status, t.started, t.sha, s.cwd, s.title "
            "FROM turns t JOIN sessions s ON s.id=t.session_id WHERE t.started>=? AND "
            "t.prompt LIKE '%ponytail-audit%' ORDER BY t.started DESC", (since,))]


def set_lifecycle(session_id: str, state: str | None) -> None:
    """Move a session to done/abandoned/backlog, or None to make it active again.
    `archived` is the derived 'hidden' flag — every existing query and the
    sessions index already filter on it, so nothing downstream learns a column.
    Validated by the callers against LIFECYCLES."""
    with closing(_connect()) as c:
        c.execute("UPDATE sessions SET lifecycle=?, archived=?, updated=? WHERE id=?",
                  (state, 0 if state is None else 1, time.time(), session_id))


# --- turns + events ---------------------------------------------------------

def recent_prompts(session_id: str, limit: int) -> list[str]:
    """The session's most recent user prompts, newest first. Empty when it has no
    turns yet — which is also how callers ask "does this session have history?"."""
    with closing(_connect()) as c:
        rows = c.execute("SELECT prompt FROM turns WHERE session_id=? "
                         "ORDER BY seq DESC LIMIT ?", (session_id, limit)).fetchall()
    return [r["prompt"] or "" for r in rows]


def prompt_history(limit: int = 200) -> list[str]:
    """Recent prompts across every session, newest first, one row per distinct
    text. Deliberately not per-session: what you reach for with Ctrl+R is usually
    a prompt you wrote in another session, not the one you're already in."""
    with closing(_connect()) as c:
        rows = c.execute(
            "SELECT prompt, MAX(started) AS last FROM turns "
            "WHERE prompt IS NOT NULL AND TRIM(prompt) <> '' "
            "GROUP BY prompt ORDER BY last DESC LIMIT ?", (limit,)).fetchall()
    return [r["prompt"] for r in rows]


def start_turn(session_id: str, turn_id: str, prompt: str,
               attachments: list[str] | None, model: str | None = None,
               runtime: str | None = None, sha: str | None = None,
               effort: str | None = None, permission_mode: str | None = None,
               sent_by: str | None = None, sent_why: str | None = None,
               said_at: "float | str | None" = sender.NOW) -> None:
    now = time.time()
    said_at = sender.stamp(said_at)
    with closing(_connect()) as c:
        c.execute("BEGIN IMMEDIATE")
        seq = c.execute("SELECT COALESCE(MAX(seq),-1)+1 AS n FROM turns WHERE session_id=?",
                        (session_id,)).fetchone()["n"]
        c.execute(
            "INSERT INTO turns(id,session_id,seq,prompt,attachments,status,cost,"
            "elapsed,started,model,runtime,sha,effort,permission_mode,sent_by,sent_why,said_at) "
            "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (turn_id, session_id, seq, prompt, json.dumps(attachments or []),
             "running", None, None, now, model, runtime, sha or None, effort,
             permission_mode, sent_by, sent_why, said_at))
        c.execute("UPDATE sessions SET updated=? WHERE id=?", (now, session_id))
        cur = c.execute("SELECT title FROM sessions WHERE id=?", (session_id,)).fetchone()
        if cur is not None and not cur["title"]:
            # paths.NO_PATH is the bridge's order, not the user's words: never the name.
            title = prompt.strip().removeprefix("No path for this message.").strip()
            c.execute("UPDATE sessions SET title=?, title_source='auto' WHERE id=?",
                      (title[:60] or "New chat", session_id))
        c.execute("COMMIT")


def append_event(session_id: str, turn_id: str, ev: dict, ts: "float | None" = None) -> int:
    """Append one compact event; returns its session-level seq (atomic).

    An event that carries pictures (a figure, a tool's screenshots) also gets each
    one's [w, h] as `sizes`, read off the files now while they're surely there, so a
    page holds the picture's box before it loads (bridge/imagesize).

    `ts`: when it happened, for one that comes in late. A Butler's card is stored once: from
    another machine it can come both with its turn and on its own (bridge/butler_activity.py)."""
    if isinstance(ev.get("images"), list) and ev["images"] and "sizes" not in ev:
        sizes = imagesize.sizes_of(ev["images"])
        if sizes:
            ev["sizes"] = sizes        # in place: a caller that streams the event live sends them too
    with closing(_connect()) as c:
        c.execute("BEGIN IMMEDIATE")
        if ev.get("type") == "butler_activity" and (had := _activity_seq(c, session_id, ev.get("id"))) is not None:
            c.execute("COMMIT")
            return had
        seq = c.execute("SELECT COALESCE(MAX(seq),-1)+1 AS n FROM events WHERE session_id=?",
                        (session_id,)).fetchone()["n"]
        c.execute("INSERT INTO events(session_id,turn_id,seq,type,payload,ts) "
                  "VALUES(?,?,?,?,?,?)",
                  (session_id, turn_id, seq, ev.get("type", ""), json.dumps(ev), ts or time.time()))
        c.execute("COMMIT")
    return seq


def amend_card(session_id: str, turn_id: str, request_id: str, change) -> None:
    """A stored permission event, with what was learned of it since: `change` gives the new
    one. In place, never a second event: a follow counts a turn's events to know where it is."""
    with closing(_connect()) as c:
        c.execute("BEGIN IMMEDIATE")
        for r in c.execute("SELECT seq,payload FROM events WHERE session_id=? AND turn_id=? AND type='permission'",
                           (session_id, turn_id)).fetchall():
            ev = parse_json(r["payload"])
            if ev.get("request_id") == request_id and (new := change(ev)) != ev:
                c.execute("UPDATE events SET payload=? WHERE session_id=? AND seq=?", (json.dumps(new), session_id, r["seq"]))
        c.execute("COMMIT")


def _activity_seq(c, session_id: str, card: "str | None") -> "int | None":
    """Where a chat has a Butler's card, by the card's own id."""
    return next((r["seq"] for r in c.execute(
        "SELECT seq,payload FROM events WHERE session_id=? AND type='butler_activity' AND payload LIKE ?",
        (session_id, f"%{card}%")) if parse_json(r["payload"]).get("id") == card), None) if card else None


def activity(session_id: str, cursor: int, limit: int) -> list:
    """A Butler chat's own cards from `cursor` on, each with its seq, turn and time."""
    with closing(_connect()) as c:
        return [{**parse_json(r["payload"]), "seq": r["seq"], "turn": r["turn_id"], "at": r["ts"]} for r in c.execute(
            "SELECT seq,turn_id,payload,ts FROM events WHERE session_id=? AND type='butler_activity' AND seq>=? "
            "ORDER BY seq LIMIT ?", (session_id, cursor, limit))]


def place_activity(session_id: str, ev: dict) -> "str | None":
    """The turn here that a Butler's card from another machine belongs to: the last one begun
    before it. None when the chat has that card already (node_mirror)."""
    with closing(_connect()) as c:
        if _activity_seq(c, session_id, ev.get("id")) is not None:
            return None
        row = c.execute("SELECT id FROM turns WHERE session_id=? ORDER BY started<=? DESC, seq DESC LIMIT 1",
                        (session_id, ev.get("at") or time.time())).fetchone()
    return row["id"] if row else None


def set_turn_tokens(turn_id: str, tokens: "dict | None") -> None:
    """What this turn spent: the four API counters, summed over its messages.
    None (or a call that never happens) leaves the columns NULL, which reads as
    "unknown" rather than "free" — a turn from before this was recorded must not
    render as zero."""
    if not tokens:
        return
    with closing(_connect()) as c:
        c.execute("UPDATE turns SET tok_in=?, tok_out=?, tok_cache_w=?, "
                  "tok_cache_r=? WHERE id=?",
                  (int(tokens.get("in") or 0), int(tokens.get("out") or 0),
                   int(tokens.get("cache_w") or 0), int(tokens.get("cache_r") or 0),
                   turn_id))


def finish_turn(turn_id: str, status: str, cost: float | None, elapsed: int | None) -> None:
    with closing(_connect()) as c:
        c.execute("UPDATE turns SET status=?, cost=?, elapsed=? WHERE id=?",
                  (status, cost, elapsed, turn_id))


def import_transcript(session_id: str, turns: list[dict], events: list[dict]) -> bool:
    """Bulk-load a translated transcript (turns + events) into the store. Used to
    ADOPT a native session on its first bridge continuation, so its full prior
    history renders from the store alongside new turns. Idempotent: a no-op (and
    returns False) if the session already has turns."""
    with closing(_connect()) as c:
        c.execute("BEGIN IMMEDIATE")
        have = c.execute("SELECT COUNT(*) n FROM turns WHERE session_id=?",
                         (session_id,)).fetchone()["n"]
        if have:
            c.execute("COMMIT")
            return False
        # executemany: a teammate's whole session can be tens of thousands of events
        # (bridge/team.py), and this holds the write lock while it runs.
        c.executemany(
            "INSERT INTO turns(id,session_id,seq,prompt,attachments,status,cost,"
            "elapsed,started,model,tok_in,tok_out,tok_cache_w,tok_cache_r) "
            "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            [(t["id"], session_id, t["seq"], t.get("prompt", ""),
              json.dumps(t.get("attachments") or []), t.get("status", "done"),
              t.get("cost"), t.get("elapsed"), t.get("started") or time.time(),
              t.get("model"),
              # NULL, not 0, when the transcript never reported usage.
              (t.get("tokens") or {}).get("in"), (t.get("tokens") or {}).get("out"),
              (t.get("tokens") or {}).get("cache_w"), (t.get("tokens") or {}).get("cache_r"))
             for t in turns])
        c.executemany(
            "INSERT INTO events(session_id,turn_id,seq,type,payload,ts) VALUES(?,?,?,?,?,?)",
            [(session_id, e["turn_id"], e["seq"], e.get("type", ""),
              json.dumps({k: v for k, v in e.items() if k not in ("seq", "turn_id")}),
              e.get("ts") or time.time()) for e in events])
        c.execute("COMMIT")
    return True


def _node_copy(raw: "str | None") -> "str | None":
    """A copy's `node` (bridge/node_run.py): the machine it runs on and its path there,
    never the source's sessions on the nodes. Its first turn on one makes its own and
    is told the whole chat; without the column a chat on a node would come back here,
    where a project only the node has can't run, and where nothing tells it what ran
    there."""
    try:
        m = json.loads(raw) if raw else None
    except ValueError:
        return None
    if not isinstance(m, dict):
        return None
    return json.dumps({**m, "remote": {}})


def duplicate(session_id: str) -> dict | None:
    """Copy a session — row, turns and events — into a new one. Returns the copy.

    The copy takes the source's claude session id as `fork_from` rather than as
    its own: its first run resumes that transcript with --fork-session, so claude
    mints a fresh id and the original is never appended to. Goal and lifecycle are
    deliberately NOT copied — a copy is a fresh line of work, not a second session
    racing the same objective. Its profile comes along; an agent's own session id
    never does, so a copy of an agent session opens a fresh one (fork_from is
    Claude's, and empty for it)."""
    src = get_session(session_id)
    if not src:
        return None
    title = (src.get("title") or "session")[:52] + " (copy)"
    copy = create_session(
        src["chat_id"], src["project"], origin=src.get("origin"),
        cwd=src.get("cwd"), permission_mode=src.get("permission_mode"),
        profile_id=src.get("profile_id"))
    now = time.time()
    with closing(_connect()) as c:
        c.execute("BEGIN IMMEDIATE")
        c.execute("UPDATE sessions SET title=?, title_source=?, fork_from=?, "
                  "fallback_policy=?, model=?, effort=?, style=?, node=?, updated=? WHERE id=?",
                  (title, "manual", src.get("claude_session_id"),
                   src.get("fallback_policy"), src.get("model"), src.get("effort"),
                   src.get("style"), _node_copy(src.get("node")), now, copy["id"]))
        if (parse_job(src.get("job")) or {}).get("untrusted"):
            # A Rivendell run on a client's words: its copy holds the same text, so it runs locked too.
            c.execute("UPDATE sessions SET job=? WHERE id=?", (json.dumps({"untrusted": True}), copy["id"]))
        # New turn ids so the two sessions' turns never collide; events follow
        # their turn through the same map.
        idmap = {}
        for t in c.execute("SELECT * FROM turns WHERE session_id=? ORDER BY seq",
                           (session_id,)).fetchall():
            idmap[t["id"]] = uuid.uuid4().hex
            c.execute(
                "INSERT INTO turns(id,session_id,seq,prompt,attachments,status,cost,"
                "elapsed,started,model,runtime,sha,effort,permission_mode,sent_by,sent_why,said_at) "
                "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (idmap[t["id"]], copy["id"], t["seq"], t["prompt"], t["attachments"],
                 t["status"], t["cost"], t["elapsed"], t["started"], t["model"],
                 t["runtime"], t["sha"], t["effort"], t["permission_mode"],
                 t["sent_by"], t["sent_why"], t["said_at"]))
        for e in c.execute("SELECT * FROM events WHERE session_id=? ORDER BY seq",
                           (session_id,)).fetchall():
            c.execute("INSERT INTO events(session_id,turn_id,seq,type,payload,ts) "
                      "VALUES(?,?,?,?,?,?)",
                      (copy["id"], idmap.get(e["turn_id"], e["turn_id"]), e["seq"],
                       e["type"], e["payload"], e["ts"]))
        c.execute("COMMIT")
    return get_session(copy["id"])


def copy_turns(src_id: str, dst_id: str, rewrite: "tuple[str, str] | None" = None) -> dict:
    """Copy one session's turns and events into another, each turn under a new id
    (turn ids are the rows' keys, and name the turn's upload folder). `rewrite`
    (old, new) is replaced in the events' payloads: the folder their pictures were
    linked into. Returns {old turn id: new}. Used by CONTINUE HERE (bridge/team.py),
    whose copy is an ordinary session of yours, so no claude id comes along."""
    with closing(_connect()) as c:
        c.execute("BEGIN IMMEDIATE")
        turns = c.execute("SELECT * FROM turns WHERE session_id=? ORDER BY seq", (src_id,)).fetchall()
        events = c.execute("SELECT * FROM events WHERE session_id=? ORDER BY seq", (src_id,)).fetchall()
        idmap = {t["id"]: uuid.uuid4().hex for t in turns}
        c.executemany(
            "INSERT INTO turns(id,session_id,seq,prompt,attachments,status,cost,elapsed,started,"
            "model,runtime,sha,effort,permission_mode,sent_by,sent_why,said_at) "
            "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            [(idmap[t["id"]], dst_id, t["seq"], t["prompt"], t["attachments"], t["status"], t["cost"],
              t["elapsed"], t["started"], t["model"], t["runtime"], t["sha"], t["effort"],
              t["permission_mode"], t["sent_by"], t["sent_why"], t["said_at"]) for t in turns])
        old, new = rewrite or ("", "")
        c.executemany(
            "INSERT INTO events(session_id,turn_id,seq,type,payload,ts) VALUES(?,?,?,?,?,?)",
            [(dst_id, idmap.get(e["turn_id"], e["turn_id"]), e["seq"], e["type"],
              e["payload"].replace(old, new) if old else e["payload"], e["ts"]) for e in events])
        c.execute("COMMIT")
    return idmap


def turn_statuses(session_id: str) -> "list[tuple[int, str]]":
    """(seq, status) of each of a session's turns, oldest first: what a transcript would
    say about them, without reading its events."""
    with closing(_connect()) as c:
        return [(r["seq"], r["status"]) for r in c.execute(
            "SELECT seq, status FROM turns WHERE session_id=? ORDER BY seq", (session_id,))]


def relocate(session_id: str, new_cwd: str, project: "str | None" = None) -> int:
    """Point a session at a different directory and rewrite the old path wherever
    it appears in prompts and event payloads, so the model never sees the move.
    `project` moves it to that project too (MOVE TO PROJECT, for a session whose
    project folder is gone).

    Returns the number of rows rewritten. Plain string substitution on the old cwd
    — the paths in a transcript are literal, and anything cleverer would have to
    understand every tool's payload shape."""
    src = get_session(session_id)
    if not src:
        return 0
    old = (src.get("cwd") or "").rstrip("/")
    new = new_cwd.rstrip("/")
    with closing(_connect()) as c:
        c.execute("BEGIN IMMEDIATE")
        # work_cwd goes too: it named a detour from the *old* checkout.
        c.execute("UPDATE sessions SET cwd=?, work_cwd=NULL, project=COALESCE(?, project), updated=? "
                  "WHERE id=?", (new, project, time.time(), session_id))
        n = 0
        # No old cwd, or a no-op move: retarget the session and stop. Substituting
        # an empty string would splice `new` between every character.
        if old and old != new:
            for tbl, col in (("turns", "prompt"), ("events", "payload")):
                cur = c.execute(
                    f"UPDATE {tbl} SET {col}=REPLACE({col}, ?, ?) "
                    f"WHERE session_id=? AND instr({col}, ?) > 0",
                    (old, new, session_id, old))
                n += cur.rowcount
        c.execute("COMMIT")
    return n


def history(chat_id: int, include_archived: bool = False,
            max_age_secs: float | None = LIST_MAX_AGE_SECS) -> list[dict]:
    """Per-repo session rollup: one row per session with aggregates joined from
    its turns — turn_count, total_elapsed, total_tokens, last_activity, and the
    distinct models used. Newest activity first.

    Time and tokens rather than dollars: 9f612a4 removed the dollar readouts
    because the CLI prices these runs off API list rates while they go through a
    subscription. total_tokens is NULL, not 0, when no turn ever reported usage —
    a session that predates the columns is unknown, not free.

    Each row also carries the session's raw run-setting columns; the routes
    serve profiles.history(), which turns them into what a run would get, as a
    brief does: a session opened from here — archived, or past the session
    list's age — is seeded from that row, and its composer loads them."""
    q = ("SELECT s.id, s.title, s.project, s.origin, s.created, s.updated, s.archived, "
         "s.lifecycle, s.model, s.permission_mode, s.effort, s.style, s.profile_id, s.disabled_tools, "
         "COUNT(t.id) AS turn_count, "
         "COALESCE(SUM(t.elapsed), 0) AS total_elapsed, "
         "SUM(COALESCE(t.tok_in,0) + COALESCE(t.tok_out,0) "
         "  + COALESCE(t.tok_cache_w,0) + COALESCE(t.tok_cache_r,0)) "
         "  FILTER (WHERE t.tok_in IS NOT NULL OR t.tok_out IS NOT NULL "
         "     OR t.tok_cache_w IS NOT NULL OR t.tok_cache_r IS NOT NULL) "
         "  AS total_tokens, "
         "COALESCE(MAX(t.started), s.updated) AS last_activity, "
         "GROUP_CONCAT(DISTINCT t.model) AS models "
         "FROM sessions s LEFT JOIN turns t ON t.session_id = s.id "
         "WHERE s.chat_id=? AND s.parent_session IS NULL")
    params: list = [chat_id]
    if not include_archived:
        q += " AND s.archived=0"
    if max_age_secs is not None:
        q += " AND s.updated >= ?"
        params.append(time.time() - max_age_secs)
    q += " GROUP BY s.id ORDER BY last_activity DESC"
    rows = []
    with closing(_connect()) as c:
        for r in c.execute(q, params).fetchall():
            d = dict(r)
            d["models"] = sorted(m for m in (d.pop("models") or "").split(",") if m)
            rows.append(d)
    return rows


def today(chat_id: int, since: float) -> dict:
    """What this chat has spent since `since` (local midnight, computed by the
    caller — the DB stores epoch seconds and knows nothing about timezones).

    Tokens and turns, not dollars: 9f612a4 took the dollar readouts out because
    the CLI prices these runs at API list rate while they go through a
    subscription. `cost` is summed anyway for the callers that run on a real
    API key, where the number means something; it is NULL when no turn in the
    window reported one, which is not the same as $0.00."""
    with closing(_connect()) as c:
        r = c.execute(
            "SELECT COUNT(t.id) AS turns, "
            "COALESCE(SUM(COALESCE(t.tok_in,0) + COALESCE(t.tok_out,0) "
            "  + COALESCE(t.tok_cache_w,0) + COALESCE(t.tok_cache_r,0)), 0) AS tokens, "
            "SUM(t.cost) AS cost "
            "FROM turns t CROSS JOIN sessions s ON s.id = t.session_id "
            "WHERE s.chat_id=? AND t.started >= ?", (chat_id, since)).fetchone()
    return {"turns": r["turns"], "tokens": r["tokens"], "cost": r["cost"]}


def job_spend(session_id: str) -> "dict | None":
    """What one job's run spent, for the report Rivendell keeps per job: the
    four token counters and the CLI's cost, summed over the session's turns and
    its helpers' (sessions whose parent_session is it — their spend is the job's
    too). Each sum is NULL when no turn reported that counter: unknown, not
    free, as in history(). `cost` is the CLI's total_cost_usd, the API list
    price of the tokens, so on a subscription it is an equivalent, not a bill.
    None when no turn ran."""
    with closing(_connect()) as c:
        r = c.execute(
            "SELECT COUNT(t.id) AS turns, SUM(t.tok_in) AS tok_in, SUM(t.tok_out) AS tok_out, "
            "SUM(t.tok_cache_w) AS tok_cache_w, SUM(t.tok_cache_r) AS tok_cache_r, "
            "SUM(t.cost) AS cost "
            "FROM turns t JOIN sessions s ON s.id = t.session_id "
            "WHERE s.id=? OR s.parent_session=?", (session_id, session_id)).fetchone()
    return dict(r) if r["turns"] else None


def week_failures(chat_id: int, since: float, until: float) -> list[dict]:
    """Every failed turn in [since, until) with its outcome, for the weekly
    report. Signals are gathered per session so the events read stays on the
    (session_id, seq) primary key — `turn_id` has no index of its own, and a week
    of failures spans few enough sessions for that to be a handful of lookups."""
    with closing(_connect()) as c:
        rows = [dict(r) for r in c.execute(
            "SELECT t.*, s.project FROM turns t JOIN sessions s ON s.id = t.session_id "
            "WHERE s.chat_id=? AND t.status='error' AND t.started >= ? AND t.started < ?",
            (chat_id, since, until)).fetchall()]
        by_session: dict = {}
        for t in rows:
            by_session.setdefault(t["session_id"], set()).add(t["id"])
        signals = {}
        for sid, ids in by_session.items():
            signals.update(_outcome_signals(c, sid, ids))
    out = []
    for t in rows:
        o = outcomes.outcome(t, signals.get(t["id"], {}))
        if o:
            out.append({"project": t["project"], "started": t["started"], **o})
    return out


def day_tool_events(chat_id: int, since: float, until: float = float("inf")) -> list[dict]:
    """Every `tool` and `tool_done` event in [since, until) in one chat's sessions,
    oldest first, each with its session's project: what wins.py reads a day's
    wins from. Narrowed through sessions.updated first (indexed with chat_id),
    since events carry no index on ts and the table runs to six figures."""
    with closing(_connect()) as c:
        rows = c.execute(
            "SELECT e.session_id, e.turn_id, e.type, e.payload, e.ts, s.project "
            "FROM events e JOIN sessions s ON s.id = e.session_id "
            "WHERE s.chat_id=? AND s.updated >= ? AND e.ts >= ? AND e.ts < ? "
            "AND e.type IN ('tool','tool_done') ORDER BY e.ts, e.seq",
            (chat_id, since, since, until)).fetchall()
    return [dict(r) for r in rows]


def day_turn_spans(chat_id: int, since: float, until: float = float("inf")) -> list[dict]:
    """Start and wall seconds of one chat's turns started in [since, until), with
    their project: the stretches wins.py calls work. A turn still running has
    no elapsed yet; the caller reaches it to now."""
    with closing(_connect()) as c:
        rows = c.execute(
            "SELECT t.started, t.elapsed, s.project FROM turns t "
            "CROSS JOIN sessions s ON s.id = t.session_id "
            "WHERE s.chat_id=? AND t.started >= ? AND t.started < ? ORDER BY t.started",
            (chat_id, since, until)).fetchall()
    return [dict(r) for r in rows]


def week_by_project(chat_id: int, since: float, until: float) -> list[dict]:
    """Per-project aggregates over turns started in [since, until): sessions
    touched (not created — an old session worked on this week counts), turns,
    wall seconds, the four token counters and models used. Each token column is
    a bare SUM, so it is NULL when no turn in the window ever reported that
    counter — unknown, not free, same semantics as history()."""
    with closing(_connect()) as c:
        rows = c.execute(
            "SELECT s.project, COUNT(DISTINCT s.id) AS sessions, "
            "COUNT(t.id) AS turns, COALESCE(SUM(t.elapsed), 0) AS elapsed, "
            "SUM(t.tok_in) AS tok_in, SUM(t.tok_out) AS tok_out, "
            "SUM(t.tok_cache_w) AS tok_cache_w, SUM(t.tok_cache_r) AS tok_cache_r, "
            "GROUP_CONCAT(DISTINCT t.model) AS models "
            "FROM turns t CROSS JOIN sessions s ON s.id = t.session_id "
            "WHERE s.chat_id=? AND t.started >= ? AND t.started < ? "
            "GROUP BY s.project ORDER BY elapsed DESC",
            (chat_id, since, until)).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        d["models"] = sorted(m for m in (d.pop("models") or "").split(",") if m)
        out.append(d)
    return out


def week_by_day(chat_id: int, since: float, until: float) -> list[dict]:
    """Turns and wall seconds per local calendar day; only days with activity.
    'localtime' matches the /local/today convention — the DB stores epoch
    seconds and the buckets have to agree with the user's midnight."""
    with closing(_connect()) as c:
        return [dict(r) for r in c.execute(
            "SELECT date(t.started, 'unixepoch', 'localtime') AS day, "
            "COUNT(t.id) AS turns, COALESCE(SUM(t.elapsed), 0) AS elapsed "
            "FROM turns t CROSS JOIN sessions s ON s.id = t.session_id "
            "WHERE s.chat_id=? AND t.started >= ? AND t.started < ? "
            "GROUP BY day ORDER BY day", (chat_id, since, until)).fetchall()]


def week_by_hour(chat_id: int, since: float, until: float) -> list[list[int]]:
    """Turn counts as a 7x24 grid: rows Monday..Sunday, columns local hour.
    Local time for the same reason as week_by_day."""
    grid = [[0] * 24 for _ in range(7)]
    with closing(_connect()) as c:
        for r in c.execute(
                "SELECT CAST(strftime('%w', t.started, 'unixepoch', 'localtime') AS INT) AS wd, "
                "CAST(strftime('%H', t.started, 'unixepoch', 'localtime') AS INT) AS hr, "
                "COUNT(t.id) AS n "
                "FROM turns t CROSS JOIN sessions s ON s.id = t.session_id "
                "WHERE s.chat_id=? AND t.started >= ? AND t.started < ? "
                "GROUP BY wd, hr", (chat_id, since, until)):
            grid[(r["wd"] + 6) % 7][r["hr"]] = r["n"]  # SQLite Sunday=0 -> row 6
    return grid


def turn_metrics(session_id: str) -> list[dict]:
    """Per-turn status, wall time and token spend — the numbers a breakdown adds
    up. Ordered by seq so a caller can attribute per turn as well as per session."""
    with closing(_connect()) as c:
        return [dict(r) for r in c.execute(
            "SELECT id, seq, status, elapsed, started, tok_in, tok_out, tok_cache_w, "
            "tok_cache_r FROM turns WHERE session_id=? ORDER BY seq",
            (session_id,)).fetchall()]


_EDITS = ("Edit", "Write", "MultiEdit", "NotebookEdit")


def first_turn_metrics(session_id: str) -> "dict | None":
    """A session's first turn as a Savers trial scores it (bridge/savers.py):
    whether it errored, its tokens, and the tool calls it made before its first
    edit (None when it never edited). None until that turn has finished."""
    with closing(_connect()) as c:
        t = c.execute("SELECT id, status, tok_in, tok_out, tok_cache_w, tok_cache_r FROM turns "
                      "WHERE session_id=? ORDER BY seq LIMIT 1", (session_id,)).fetchone()
        if t is None or t["status"] == "running":
            return None
        rows = c.execute("SELECT payload FROM events WHERE session_id=? AND turn_id=? "
                         "AND type='tool' ORDER BY seq",
                         (session_id, t["id"])).fetchall()
    before, edited = 0, False
    for r in rows:
        try:
            p = json.loads(r["payload"])
        except (TypeError, ValueError):
            continue
        if not edited:
            edited = p.get("name") in _EDITS
            before += 0 if edited else 1
    toks = [t[k] for k in ("tok_in", "tok_out", "tok_cache_w", "tok_cache_r")]
    return {"error": t["status"] == "error",
            "tokens": sum(x or 0 for x in toks) if any(x is not None for x in toks) else None,
            "tools_before_edit": before if edited else None}


def last_turn(session_id: str) -> "dict | None":
    """A session's newest turn and how it ended: `result`, the text of its last
    result event ("" when none came), and `outcome` (bridge/outcomes.py) when it
    failed. For a readout that wants one run's ending without paying for its
    whole transcript — a RIVENDELL card reads it on every poll."""
    with closing(_connect()) as c:
        t = _row(c.execute("SELECT * FROM turns WHERE session_id=? ORDER BY seq DESC LIMIT 1",
                           (session_id,)).fetchone())
        if t is None:
            return None
        r = c.execute("SELECT payload FROM events WHERE session_id=? AND turn_id=? "
                      "AND type='result' ORDER BY seq DESC LIMIT 1",
                      (session_id, t["id"])).fetchone()
        sig = _outcome_signals(c, session_id, {t["id"]}) if t["status"] == "error" else {}
    t["result"] = str(json.loads(r["payload"]).get("result") or "") if r else ""
    t["outcome"] = outcomes.outcome(t, sig[t["id"]]) if sig else None
    return t


def timed_events(session_id: str) -> list[dict]:
    """Every event that carries a duration, with the ts it ended at: `tool` (to
    name a call), `tool_done` (ms) and `thinking` (ms). The rows a wall-clock
    attribution is reconstructed from."""
    with closing(_connect()) as c:
        rows = c.execute(
            "SELECT type, payload, ts FROM events WHERE session_id=? "
            "AND type IN ('tool','tool_done','thinking') ORDER BY seq",
            (session_id,)).fetchall()
    out = []
    for r in rows:
        try:
            payload = json.loads(r["payload"])
        except (TypeError, ValueError):
            continue
        if isinstance(payload, dict):
            out.append({"type": r["type"], "ts": r["ts"], **payload})
    return out


def running_session_ids(chat_id: int) -> list[str]:
    """Session ids (for this chat) with an in-flight turn — drives the dashboard's
    'running' badge. A running turn means a live bridge job (orphans are reset to
    'error' on startup, and the per-session run lock forbids two turns on one
    session)."""
    with closing(_connect()) as c:
        rows = c.execute(
            "SELECT DISTINCT t.session_id FROM turns t "
            "JOIN sessions s ON s.id=t.session_id "
            "WHERE s.chat_id=? AND t.status='running'", (chat_id,)).fetchall()
    return [r["session_id"] for r in rows]


def running_in(path: str) -> bool:
    """Whether a running turn works inside `path`: in its session's checkout, or in
    the worktree its shell moved into (work_cwd). The dashboard won't remove a
    worktree out from under one."""
    want = os.path.realpath(path).rstrip(os.sep) + os.sep
    with closing(_connect()) as c:
        rows = c.execute("SELECT s.cwd, s.work_cwd FROM turns t JOIN sessions s ON s.id=t.session_id "
                         "WHERE t.status='running'").fetchall()
    return any((os.path.realpath(p).rstrip(os.sep) + os.sep).startswith(want)
               for r in rows for p in (r["cwd"], r["work_cwd"]) if p)


def claim_orphaned_turns() -> list[dict]:
    """Turns left 'running' at startup were orphaned by a restart: a run whose
    Claude child died while the bridge was going down skips finish_turn
    (runner._restart_killed), and a bridge killed outright never got to it.
    Atomically flip them to 'error' and return them joined to their session, so
    the recovery step can resume each on its own Claude session. Idempotent: a
    second call returns []. A teammate's device run is left alone: its helper
    outlives the bridge, device_side takes it back or device_view.orphans ends it,
    and resuming it would run it on this account. A session a teammate sent
    (bridge/team.py) is never resumed either, for that last reason."""
    with closing(_connect()) as c:
        c.execute("BEGIN IMMEDIATE")
        rows = c.execute(
            "SELECT t.id AS turn_id, t.session_id, t.prompt, t.model, t.runtime, t.follow, t.sent_by, t.started, "
            "s.chat_id, s.cwd, s.project, s.claude_session_id, s.agent_session_id "
            "FROM turns t JOIN sessions s ON s.id=t.session_id "
            "WHERE t.status='running' AND COALESCE(s.origin, '') NOT LIKE 'device-run:%' "
            "AND COALESCE(s.origin, '') NOT LIKE 'team:%'").fetchall()
        c.execute("UPDATE turns SET status='error' WHERE status='running' AND session_id NOT IN "
                  "(SELECT id FROM sessions WHERE origin LIKE 'device-run:%')")
        c.execute("COMMIT")
    return [dict(r) for r in rows]


def set_turn_follow(turn_id: str, follow: "dict | None") -> None:
    """Where this machine's follow of a turn on another machine is; None forgets it."""
    with closing(_connect()) as c:
        c.execute("UPDATE turns SET follow=? WHERE id=?",
                  (json.dumps(follow) if follow else None, turn_id))


def turn_session(turn_id: str) -> "str | None":
    """The session a turn row belongs to, or None when there's no such turn."""
    with closing(_connect()) as c:
        row = c.execute("SELECT session_id FROM turns WHERE id=?", (turn_id,)).fetchone()
    return row["session_id"] if row else None


def set_turn_done(turn_id: str) -> None:
    """A claimed orphan that had answered (recovery.py): its cost and time stay as they are."""
    with closing(_connect()) as c:
        c.execute("UPDATE turns SET status='done' WHERE id=?", (turn_id,))


def set_turn_running(turn_id: str) -> None:
    """A copied turn another machine still runs, followed live from here (node_run.adopt)."""
    with closing(_connect()) as c:
        c.execute("UPDATE turns SET status='running' WHERE id=?", (turn_id,))


def reopen_turn(turn_id: str) -> bool:
    """Put a turn claim_orphaned_turns flipped to 'error' back to 'running': a turn on
    another machine that boot recovery follows again (node_run.reattach)."""
    with closing(_connect()) as c:
        return c.execute("UPDATE turns SET status='running' WHERE id=? AND status='error'",
                         (turn_id,)).rowcount > 0


def _outcome_signals(c, session_id: str, turn_ids: set) -> dict:
    """What the events say about each failed turn, for outcomes.outcome(). Read
    by session rather than by `turn_id IN (…)` so the query takes one bind param
    and can never hit SQLite's variable limit; the events table is keyed on
    session_id, so it is the same index either way. The failed turns are named by a
    subquery: without it one old failure read every answer of the chat on every poll."""
    sig = {t: {"errors": [], "has_text": False, "stopped": False,
               "has_result": False, "result_empty": False, "result_text": "",
               "credits": False}
           for t in turn_ids}
    for r in c.execute(
            "SELECT turn_id,type,payload FROM events WHERE session_id=? AND "
            "type IN ('error','stopped','result','text','ratelimit') AND turn_id IN "
            "(SELECT id FROM turns WHERE session_id=? AND status='error') ORDER BY seq", (session_id, session_id)):
        s = sig.get(r["turn_id"])
        if s is None:
            continue
        if r["type"] == "text":
            s["has_text"] = True
        elif r["type"] == "ratelimit":
            s["credits"] = json.loads(r["payload"]).get("error_code") == "credits_required"
        elif r["type"] == "stopped":
            s["stopped"] = True
        elif r["type"] == "error":
            s["errors"].append(json.loads(r["payload"]).get("message") or "")
        else:
            res = str(json.loads(r["payload"]).get("result") or "")
            s["has_result"] = True
            s["result_empty"] = not res.strip()
            # Only the head: outcomes reads this to spot a failure that rode the
            # result string, and those are one-liners.
            s["result_text"] = res[:300]
    return sig


def attachment_paths(turn: str, filenames: str) -> list[str]:
    """The journal stores bare filenames. Each turn has its own upload directory,
    so a transcript and a pin can resolve the same files after a restart."""
    return [os.path.join(config.UPLOAD_DIR, turn, os.path.basename(n)) for n in json.loads(filenames)]


def session_start_preamble(ev: dict) -> bool:
    """A SessionStart hook that ran clean: a plugin's preamble (superpowers, Postman, a
    bare `{}`), the same in every chat and already in the model's context. The runner
    doesn't journal one (runner._hook_log) and transcript() leaves out those stored
    before it stopped: as rows, every chat opened on three of them. One that failed
    is not a preamble and still shows."""
    return (ev.get("type") == "log" and ev.get("src") == "hook" and not ev.get("error")
            and str(ev.get("label") or "").startswith("SessionStart"))


def _with_outcomes(c, session_id: str, turns: list) -> list:
    """Turn rows as a transcript hands them out: attachments as paths, and why a failed one
    failed (bridge/outcomes.py). Derived on every read, including the incremental ones — a
    badge must not blink out when a poll re-sends the turn rows against a narrower event window."""
    failed = {t["id"] for t in turns if t["status"] == "error"}
    signals = _outcome_signals(c, session_id, failed) if failed else {}
    for t in turns:
        t["attachments"] = attachment_paths(t["id"], t["attachments"])
        if t["id"] in signals:
            t["outcome"] = outcomes.outcome(t, signals[t["id"]])
    return turns


def _event(r) -> dict:
    # `at`: when it landed, so a surface can show a turn-relative clock against turns.started.
    return {**json.loads(r["payload"]), "seq": r["seq"], "turn_id": r["turn_id"], "at": r["ts"]}


def transcript(session_id: str, cursor: int = 0) -> dict:
    """Session + its turns + events with seq >= cursor. `next_cursor` is the seq
    to pass next time to get only newer events. SessionStart preambles are left
    out (session_start_preamble); the cursor still moves past them."""
    with closing(_connect()) as c:
        s = _row(c.execute("SELECT * FROM sessions WHERE id=?", (session_id,)).fetchone())
        turns = [dict(r) for r in c.execute(
            "SELECT * FROM turns WHERE session_id=? ORDER BY seq", (session_id,)).fetchall()]
        evrows = c.execute(
            "SELECT seq,turn_id,payload,ts FROM events WHERE session_id=? AND seq>=? ORDER BY seq",
            (session_id, cursor)).fetchall()
        _with_outcomes(c, session_id, turns)
    events = [e for e in map(_event, evrows) if not session_start_preamble(e)]
    # From the rows read, not the events kept: a poll whose newest row was left out
    # would otherwise read it again on every poll.
    next_cursor = (evrows[-1]["seq"] + 1) if evrows else cursor
    return {"session": s, "turns": turns, "events": events, "next_cursor": next_cursor}


PROMPT_HEAD = 300       # of a check-in's prompt, which no chat draws (transcript_index)
PROMPT_WHOLE = 10       # the newest turns keep theirs


def transcript_index(session_id: str, cursor: int = 0, *, have: "int | None" = None) -> dict:
    """transcript() without the weight: an event is only {type, seq, turn_id, at}, but for the
    ones whose payload decides what a page holds (a Butler's cards, a log that may be a
    preamble). Pick from it, then load those with event_payloads.

    `have`: for a client that knows a prompt may come cut (server.transcript_for, `lean`). A
    Butler's check-in carries kilobytes of prompt that no chat draws, and a long one has over a
    thousand: such a prompt comes as its head with `prompt_cut`, whole from prompts(). Turns with
    seq <= have come with none, the client holds them; -1 = it holds nothing yet."""
    with closing(_connect()) as c:
        s = _row(c.execute("SELECT * FROM sessions WHERE id=?", (session_id,)).fetchone())
        if have is None:
            rows = c.execute("SELECT * FROM turns WHERE session_id=? ORDER BY seq", (session_id,))
        else:
            cols = [d[0] for d in c.execute("SELECT * FROM turns LIMIT 0").description
                    if d[0] not in ("prompt", "session_id", "follow", "said_at")]
            cut = (f"sent_by='{butler_quiet.FOLLOW_SENT_BY}' AND length(prompt)>{PROMPT_HEAD} AND seq<="
                   f"(SELECT MAX(seq) FROM turns WHERE session_id=:s)-{PROMPT_WHOLE}")
            rows = c.execute(
                f"SELECT {','.join(cols)}, CASE WHEN seq<=:have THEN '' WHEN {cut} THEN substr(prompt,1,{PROMPT_HEAD}) "
                f"ELSE prompt END AS prompt, CASE WHEN seq>:have AND {cut} THEN 1 END AS prompt_cut "
                "FROM turns WHERE session_id=:s ORDER BY seq", {"s": session_id, "have": have})
        turns = [dict(r) for r in rows]
        for t in turns:
            if not t.get("prompt_cut", 1):
                del t["prompt_cut"]
        evrows = c.execute(
            "SELECT seq,turn_id,type,ts,CASE WHEN type IN ('log','butler_activity') THEN payload END AS payload "
            "FROM events WHERE session_id=? AND seq>=? ORDER BY seq", (session_id, cursor)).fetchall()
        _with_outcomes(c, session_id, turns)
    events = []
    for r in evrows:
        e = _event(r) if r["payload"] else {"type": r["type"], "seq": r["seq"], "turn_id": r["turn_id"], "at": r["ts"]}
        if not session_start_preamble(e):
            events.append(e)
    return {"session": s, "turns": turns, "events": events,
            "next_cursor": (evrows[-1]["seq"] + 1) if evrows else cursor}


def event_payloads(session_id: str, seqs) -> dict:
    """seq -> the whole event, for these seqs."""
    seqs, out = sorted(seqs), {}
    with closing(_connect()) as c:
        for i in range(0, len(seqs), 500):          # under SQLite's variable limit
            part = seqs[i:i + 500]
            for r in c.execute("SELECT seq,turn_id,payload,ts FROM events WHERE session_id=? AND seq IN "
                               f"({','.join('?' * len(part))})", (session_id, *part)):
                out[r["seq"]] = _event(r)
    return out


def turn_events_before(session_id: str, turn_ids: list, seq: int) -> list:
    """These turns' events from before `seq`, for a client that was told a turn was quiet and
    left out (transcript_page.quiet_turns) and now gets more of it."""
    with closing(_connect()) as c:
        return [_event(r) for tid in turn_ids for r in c.execute(
            "SELECT seq,turn_id,payload,ts FROM events WHERE session_id=? AND seq<? AND turn_id=? ORDER BY seq",
            (session_id, seq, tid)).fetchall()]


def prompts(session_id: str) -> dict:
    """Turn id -> its whole prompt, for the ones transcript_index cuts."""
    with closing(_connect()) as c:
        return {r["id"]: r["prompt"] for r in c.execute(
            "SELECT id,prompt FROM turns WHERE session_id=? AND sent_by=? AND length(prompt)>?",
            (session_id, butler_quiet.FOLLOW_SENT_BY, PROMPT_HEAD))}

# ---------------------------------------------------------------------------
# Multi-agent chats (bridge/channel.py, bridge/handoff.py)
# ---------------------------------------------------------------------------

def butler_rec_task(rid: str) -> "str | None":
    """The task a Butler's recommendation became (bridge/butler_recs.py), or None."""
    with closing(_connect()) as c:
        r = c.execute("SELECT task FROM butler_recs WHERE id=?", (rid,)).fetchone()
    return r["task"] if r else None


def parse_json(raw: "str | None") -> dict:
    """A JSON object column; {} for anything else."""
    try:
        v = json.loads(raw) if raw else {}
    except (ValueError, TypeError):
        return {}
    return v if isinstance(v, dict) else {}


def parse_member(raw: "str | None") -> "dict | None":
    return parse_json(raw) or None


def create_member(chat: dict, *, name: str, cwd: str, profile_id: "str | None",
                  permission_mode: "str | None", member: dict) -> dict:
    """A helper's session under `chat`: a real session, in the same project and
    chat, that the lists leave out. Its title is what the sidebar calls it."""
    s = create_session(chat["chat_id"], chat["project"], origin="helper", cwd=cwd,
                       permission_mode=permission_mode, profile_id=profile_id)
    with closing(_connect()) as c:
        c.execute("UPDATE sessions SET parent_session=?, member=?, title=?, title_source='manual' "
                  "WHERE id=?", (chat["id"], json.dumps(member), name, s["id"]))
    return get_session(s["id"])


def members_of(chat_id: str) -> list:
    """The helpers of a chat, oldest first."""
    with closing(_connect()) as c:
        rows = c.execute(f"SELECT {_COLS} FROM sessions WHERE parent_session=? ORDER BY created",
                         (chat_id,)).fetchall()
    return [dict(r) for r in rows]


def member_counts(ids: list) -> dict:
    """chat id -> how many helpers it has, for a list of chats."""
    if not ids:
        return {}
    marks = ",".join("?" * len(ids))
    with closing(_connect()) as c:
        rows = c.execute(f"SELECT parent_session, COUNT(*) AS n FROM sessions "
                         f"WHERE parent_session IN ({marks}) GROUP BY parent_session", ids).fetchall()
    return {r["parent_session"]: r["n"] for r in rows}


def pane_sessions(chat_id: int, ids: list) -> dict:
    """The ids that can be a pane of a Main-area split (bridge/tabs.py) → is it a
    helper. A session as tab_sessions takes it, or a helper of one: a helper sits
    in its session's split, and goes when that session does."""
    if not ids:
        return {}
    marks = ",".join("?" * len(ids))
    with closing(_connect()) as c:
        rows = c.execute(f"SELECT s.id, s.parent_session FROM sessions s "
                         f"LEFT JOIN sessions p ON p.id = s.parent_session "
                         f"WHERE s.id IN ({marks}) AND s.chat_id=? AND s.archived=0 AND "
                         f"(s.parent_session IS NULL OR (p.archived=0 AND p.parent_session IS NULL))",
                         (*ids, chat_id)).fetchall()
    return {r["id"]: r["parent_session"] is not None for r in rows}


def tab_sessions(chat_id: int, ids: list) -> set:
    """The ids that can hold a Main-area tab (bridge/tabs.py): this chat's own
    sessions that exist, aren't a helper, and aren't hidden (archived, done,
    abandoned, backlog all set `archived`)."""
    if not ids:
        return set()
    marks = ",".join("?" * len(ids))
    with closing(_connect()) as c:
        rows = c.execute(f"SELECT id FROM sessions WHERE id IN ({marks}) AND chat_id=? "
                         f"AND archived=0 AND parent_session IS NULL", (*ids, chat_id)).fetchall()
    return {r["id"] for r in rows}


def helper_parents(ids: list) -> dict:
    """helper session id -> (its chat's id, the helper's name), for the ids that are helpers."""
    if not ids:
        return {}
    marks = ",".join("?" * len(ids))
    with closing(_connect()) as c:
        rows = c.execute(f"SELECT id, parent_session, title FROM sessions "
                         f"WHERE id IN ({marks}) AND parent_session IS NOT NULL", list(ids)).fetchall()
    return {r["id"]: (r["parent_session"], r["title"] or "helper") for r in rows}


def set_member(session_id: str, member: dict) -> None:
    with closing(_connect()) as c:
        c.execute("UPDATE sessions SET member=? WHERE id=?", (json.dumps(member), session_id))


def add_channel_message(msg: dict) -> None:
    with closing(_connect()) as c:
        c.execute("INSERT INTO channel_messages(id,chat,sender,recipient,kind,body,meta,state,at) "
                  "VALUES(?,?,?,?,?,?,?,?,?)",
                  (msg["id"], msg["chat"], msg["sender"], msg["recipient"], msg["kind"],
                   msg.get("body") or "", json.dumps(msg.get("meta") or {}), msg["state"], msg["at"]))


def set_channel_state(mid: str, state: str, delivered_at: "float | None" = None) -> None:
    with closing(_connect()) as c:
        c.execute("UPDATE channel_messages SET state=?, delivered_at=COALESCE(?, delivered_at) "
                  "WHERE id=?", (state, delivered_at, mid))


def channel_state(mid: str) -> "str | None":
    with closing(_connect()) as c:
        row = c.execute("SELECT state FROM channel_messages WHERE id=?", (mid,)).fetchone()
    return row["state"] if row else None


def set_channel_body(mid: str, body: str) -> None:
    with closing(_connect()) as c:
        c.execute("UPDATE channel_messages SET body=? WHERE id=?", (body, mid))


def _channel_row(r) -> dict:
    d = dict(r)
    d["meta"] = parse_json(d.get("meta"))
    return d


def channel_messages(chat: str, limit: int = 200, states: tuple = ()) -> list:
    """A chat's channel, oldest first: its newest `limit`."""
    q = "SELECT * FROM channel_messages WHERE chat=?"
    params: list = [chat]
    if states:
        q += f" AND state IN ({','.join('?' * len(states))})"
        params += list(states)
    q += " ORDER BY at DESC, rowid DESC LIMIT ?"
    with closing(_connect()) as c:
        rows = c.execute(q, params + [limit]).fetchall()
    return [_channel_row(r) for r in reversed(rows)]


def waiting_channel_chats() -> list:
    """Chats holding a message still to deliver: boot's catch-up."""
    with closing(_connect()) as c:
        return [r["chat"] for r in c.execute(
            "SELECT DISTINCT chat FROM channel_messages WHERE state='queued'").fetchall()]


def set_native_id(session_id: str, agent: str, account: str, native_id: str) -> None:
    with closing(_connect()) as c:
        c.execute("INSERT OR REPLACE INTO agent_sessions(session_id,agent,account,native_id) "
                  "VALUES(?,?,?,?)", (session_id, agent, account or "", native_id))


def native_id(session_id: str, agent: str, account: str) -> "str | None":
    with closing(_connect()) as c:
        r = c.execute("SELECT native_id FROM agent_sessions WHERE session_id=? AND agent=? AND account=?",
                      (session_id, agent, account or "")).fetchone()
    return r["native_id"] if r else None


def turns_of(session_id: str) -> list:
    """A session's turns, oldest first, with what a history needs."""
    with closing(_connect()) as c:
        return [dict(r) for r in c.execute(
            "SELECT id, seq, prompt, status, started, runtime, model, permission_mode, sent_by FROM turns "
            "WHERE session_id=? ORDER BY started, seq", (session_id,)).fetchall()]


def events_of_turn(session_id: str, turn_id: str) -> list:
    with closing(_connect()) as c:
        rows = c.execute("SELECT type, payload FROM events WHERE session_id=? AND turn_id=? "
                         "ORDER BY seq", (session_id, turn_id)).fetchall()
    out = []
    for r in rows:
        try:
            out.append({**json.loads(r["payload"]), "type": r["type"]})
        except (ValueError, TypeError):
            pass
    return out
