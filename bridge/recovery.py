"""Startup recovery: resume turns a restart interrupted.

When the bridge is stopped/restarted mid-turn its Claude child dies with it and
the turn is left 'running' (the runner skips finish_turn once state.shutting_down
is set). On the next start we claim those orphaned turns and, for each resumable
one, resume its Claude session (--resume) with CLAUDE_CODE_RESUME_INTERRUPTED_TURN
set and no prompt at all: Claude Code carries the cut turn on by itself and
marks the re-run with resume_reason. The new turn row's prompt is CONTINUED, a
marker the dashboard draws as a seam between the two halves of the work, never
as words you typed. Claude Code declines some (cut more than 6 h ago, a turn
that hit --max-turns or ended on an MCP result); that turn then offers NUDGE,
today's "you were interrupted, continue", as a button. An agent turn (runtime acp:<id>, bridge/acp.py) resumes the
same way on the agent's own session (agent_session_id): the restart's kill
leaves it 'running' too (runner.AcpJob.add), and its run reopens that session
with session/resume or session/load. No cooldown: every boot-resume traces to a human restarting the
bridge, so it cannot self-loop — the crash-loop cap for resumes that keep dying
lives in the runner's mid-run auto-resume (runner.AUTO_RESUME_MAX).

A turn that had answered and only waited for a background command (runner.cut_wait)
has nothing to carry on, and its command died with the bridge. It is put back to
'done' and its chat gets a turn that says so (STOPPED). Before, it ended as done
with nobody told, and a Butler's task that had said "a background check wakes me"
never woke (2026-12-27).
"""

import sys
import threading

from bridge import config, ladder, node_run, notices, profiles, queue_manager, run_target, runner, store, telegram

NUDGE = (
    "⏮ You were interrupted mid-task by a bridge restart — not by the user. "
    "Review your recent transcript and continue exactly where you left off; "
    "finish the task you were doing. Don't start over.")
# The turn row's prompt for a native resume. Nothing is sent: the dashboard
# matches this exact text (lib/checkpoints.ts CONTINUED) to draw the seam.
CONTINUED = "⏮ Claude Code carried on the turn a bridge restart cut."
# A turn that had answered and waited on background work the restart stopped: its chat's next prompt.
STOPPED = (
    "⏮ Mystical restarted while you waited on background work, and the restart stopped it, so it won't "
    "wake you:\n{lines}\nCheck where things stand. If you still need it, start it again; if not, carry on "
    "without it. If nothing depended on it, say so in one line.")
# Only where wait_for exists: it is a Mystical tool behind the EXPERIMENTAL switch.
WAIT_FOR = " To wait only for time to pass, use wait_for kind=time: it survives a restart, a background command doesn't."


def _stopped(tasks: list) -> str:
    from bridge import experimental
    lines = "\n".join(f"- {t.get('text') or 'background command'}: `{(t.get('command') or '')[:400]}`"
                      + (" (it finished as Mystical went down: read its output first)"
                         if t.get("state") == "completed" else "") for t in tasks)
    return STOPPED.format(lines=lines) + (WAIT_FOR if experimental.enabled() else "")


def recover(*, run=None, notify=None) -> int:
    """Claim orphaned turns and auto-resume the resumable ones; returns the number
    resumed. Claiming always flips the orphans to 'error' (UI hygiene) even when
    auto-resume is off. `run`/`notify` are injectable for tests."""
    run = run or runner.start_streaming_job
    notify = notify or telegram.send

    from bridge import retro
    retro.recover()
    from bridge import check_waits
    check_waits.settle()                             # a cancelled task's wakes leave the queue and the lists first
    orphaned = store.claim_orphaned_turns()          # also flips them to 'error'
    # A turn another machine ran for a chat here kept running there through this
    # restart: follow it again (bridge/node_run.py reattach). Nothing runs here, so
    # not behind AUTO_RESUME.
    for t in orphaned:
        if (t["runtime"] or "").startswith("node:"):
            try:
                if node_run.reattach(t):
                    # A queued prompt sent it: it follows this turn, not sent again.
                    queue_manager.adopt(t["session_id"], t["turn_id"], t["turn_id"])
            except Exception as e:  # noqa: BLE001
                print(f"[recovery] reattach failed for {t['session_id']}: {e!r}", file=sys.stderr)
    waited = {}                                      # turn id -> the background work it had answered to wait for
    for t in orphaned:
        if not (t["runtime"] or "").startswith("node:"):
            tasks = runner.cut_wait(store.events_of_turn(t["session_id"], t["turn_id"]))
            if tasks:
                waited[t["turn_id"]] = tasks
                store.set_turn_done(t["turn_id"])
    from bridge import butler_locks
    if not config.AUTO_RESUME:
        butler_locks.boot()
        return 0

    resumed_sessions: set[str] = set()
    count = 0
    for t in orphaned:
        sid = t["session_id"]
        if sid in resumed_sessions:
            continue                                  # one in-flight turn per session
        if check_waits.cut_turn(t):
            continue                                  # its task was cancelled: stopped, not cut off
        if (t["runtime"] or "").startswith("node:"):
            # A turn another machine ran for this chat (bridge/node_run.py): followed
            # again above when it can be. Resuming it would send that node CONTINUED
            # as a prompt; one that couldn't be followed stays an error, and the next
            # turn there resumes the node's own session and sees what it did.
            continue
        if str((store.get_session(sid) or {}).get("origin") or "").startswith("node:"):
            # The other side of that: a turn a paired device sent here. The device
            # follows that job and no other (it read this restart as its turn's end),
            # so a resume would run unseen there, hold the chat's slot against its next
            # prompt and ping this machine's Telegram (runner._maybe_auto_resume, the same rule).
            continue
        agent = (t["runtime"] or "").startswith("acp:")
        if not (t["agent_session_id"] if agent else t["claude_session_id"]):
            continue                                  # died before init — nothing to resume
        if not config.is_owner(t["chat_id"]):
            continue
        if queue_manager.owns_session(sid):
            continue                                  # a Rivendell batch's queue resumes it, not a nudge
        if (store.parse_job((store.get_session(sid) or {}).get("job")) or {}).get("untrusted"):
            # A Rivendell run on a client's words (tools off, or locked down): a resume
            # here would run with every tool and the network. Its job ends with the claim.
            continue
        resumed_sessions.add(sid)
        try:
            # An agent turn: no slot or runtime from here, so the session's own
            # profile picks the agent and account, with its owner check (rule 6).
            # A Claude turn goes back to its login, unless a PROFILE pick made while
            # it ran moved the chat to another (profiles.resume_login).
            slot, runtime = (None, None) if agent else profiles.resume_login(
                store.get_session(sid), *ladder.same_agent(t["runtime"]))
            # model=None: the session's own, read when the run starts, so a pick
            # made while the turn ran (a live switch) survives the restart.
            # A Claude turn carries itself on (no prompt); an agent's gets the nudge; one
            # that had answered and only waited hears what the restart stopped.
            cut = waited.get(t["turn_id"])
            job = run(t["chat_id"], _stopped(cut) if cut else NUDGE if agent else CONTINUED, [], project=t["cwd"],
                      session_id=sid, model=None,
                      account_slot=slot, runtime=runtime,
                      **({"sent_by": "mystical:wait", "sent_why": "a restart stopped its background work",
                          # not a resume by its words, so it says itself whose turn it goes on from
                          **({"cause": t["turn_id"]} if run_target.held_by(t["turn_id"]) else {})} if cut
                         else {**({} if agent else {"native_resume": True}), **run_target.exact(t["turn_id"])}))
        except Exception as e:  # noqa: BLE001
            print(f"[recovery] resume failed for {sid}: {e}", file=sys.stderr)
            continue
        if job is None:
            continue                                  # session busy (shouldn't happen at boot)
        # A queued prompt sent the cut turn: it follows this run, or the queue would send it again.
        queue_manager.adopt(sid, t["turn_id"], getattr(job, "id", job))
        if run_target.not_resumed(job):
            continue                                  # refused: its turn says why
        count += 1
        notices.emit("resumed", sid, body="A restart stopped what it waited on. It has been told." if cut
                     else "A restart interrupted it. Resuming where it left off.")
        try:
            if notices.telegram_ok("resumed"):
                notify(t["chat_id"], "🔄 A restart stopped what this session waited on — it has been told." if cut
                       else "🔄 A restart interrupted this session — resuming where it left off.", silent=True)
        except Exception:  # noqa: BLE001
            pass
    butler_locks.boot()   # after the resumes: a turn carried on here keeps its slots, the rest go back
    try:
        from bridge import channel                    # lazy: channel reaches the runner
        channel.resume_pending()                      # channel messages a restart left undelivered
        from bridge import experimental, rules, timed_waits
        if experimental.enabled():
            check_waits.resume()                      # checks the restart cut: their chats hear there's no verdict
            timed_waits.resume()                      # and wait_for's watchers
            from bridge import butler
            # Butlers: start what was waiting to start, and hear about what moved while down. After
            # the resumes above, so a task carried on here reads as working, not as stopped.
            boot = threading.Timer(30.0, butler.boot)
            boot.daemon = True
            boot.start()
        rules.sync_agents()                           # Kimi's managed block matches the switch and the rules
    except Exception as e:  # noqa: BLE001
        print(f"[recovery] channel: {e}", file=sys.stderr)
    return count
