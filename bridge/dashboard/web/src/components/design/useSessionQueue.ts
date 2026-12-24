import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  api, queueStream,
  type QueueSnapshot,
} from "../../api";
import { inRunOrder } from "../../lib/queuerow";
import type { EditApi } from "../../lib/queueedit";
import { shown, takes } from "../../lib/queuesnap";

const EMPTY: QueueSnapshot = { session_id: "", seq: 0, paused: false, items: [] };

export interface EnqueueInput {
  text: string;
  prompt: string;
  images?: string[];
  sel?: { tag: string; label: string }[];
  width?: number;
  project?: string;
  effort?: string;
  // Only with a kind's preset: a plain prompt runs on the session's model and mode when it starts.
  model?: string;
  permission_mode?: string;
  // The flow this prompt starts when it runs, and who picked it (bridge/paths.py start_flow).
  flow?: string;
  by?: "you" | "guess";
  bold?: boolean; // BOLD lit with DESIGN: the flow's design step is a Bold run
}

/** Live view of a session's server-side prompt queue, plus the ops to mutate it.
 * The server returns the fresh snapshot from every op and pushes changes over SSE,
 * so we just adopt whatever the server reports (newest revision wins). */
export function useSessionQueue(sessionId: string | null) {
  const [last, setLast] = useState<QueueSnapshot>(EMPTY);
  const snap = shown(last, sessionId, EMPTY);   // the draw that switches chats still holds the other's
  const lastRef = useRef<QueueSnapshot>(EMPTY);
  const openRef = useRef(sessionId);
  openRef.current = sessionId;

  // A reply is judged by the chat open when it lands, not when it was asked for (lib/queuesnap).
  const apply = useCallback((s: QueueSnapshot) => {
    if (!takes(lastRef.current, s, openRef.current)) return;
    lastRef.current = s;
    setLast(s);
  }, []);

  useEffect(() => {
    lastRef.current = EMPTY;
    setLast(EMPTY);
    if (!sessionId) return;
    let live = true;
    api.queue(sessionId).then((s) => { if (live) apply(s); }).catch(() => {});
    const stop = queueStream(sessionId, (s) => { if (live) apply(s); });
    return () => { live = false; stop(); };
  }, [sessionId, apply]);

  const run = useCallback((p: Promise<QueueSnapshot>) => { p.then(apply).catch(() => {}); }, [apply]);

  // `session` targets a session other than the open one — a prompt always
  // belongs to the session it was written in, even if you switched away while
  // it was in flight. `apply` drops snapshots for other sessions, so a foreign
  // enqueue can't clobber the open session's view. Resolves false when the
  // prompt didn't get into the queue, so the caller can keep it.
  const enqueue = useCallback((input: EnqueueInput, session?: string): Promise<boolean> => {
    const target = session ?? sessionId;
    if (!target) return Promise.resolve(false);
    return api.queueEnqueue({ session_id: target, surface: "dashboard", ...input })
      .then((s) => { apply(s); return true; }, () => false);
  }, [sessionId, apply]);

  // The row editor's side of the queue (lib/queueedit). It names its session, since a save can
  // answer after you switched chats, and it rejects: the words you typed are its to keep.
  const editing = useMemo((): EditApi => ({
    edit: (session, id, text, was) => api.queueOp("rewrite", { session_id: session, item_id: id, text, was }).then((s) => { apply(s); return s; }, (e: unknown) => {
      const now = (e as { data?: Partial<QueueSnapshot> }).data;
      if (now?.items && now.session_id && now.seq !== undefined) apply(now as QueueSnapshot);   // a refusal says what the queue is now
      throw e;
    }),
    rows: (session) => api.queue(session).then((s) => { apply(s); return s.items; }),
  }), [apply]);

  const sid = sessionId ?? "";
  return {
    /** The queue has been read for this session: what isn't in it isn't there. */
    ready: snap !== EMPTY,
    editing,
    items: snap.items,
    paused: snap.paused,
    running: snap.items.find((x) => x.status === "running") ?? null,
    queued: inRunOrder(snap.items.filter((x) => x.status === "queued")),
    enqueue,
    remove: (id: string) => run(api.queueOp("remove", { session_id: sid, item_id: id })),
    reorder: (from: string, to: string) => run(api.queueOp("reorder", { session_id: sid, from, to })),
    bump: (id: string) => run(api.queueOp("bump", { session_id: sid, item_id: id })),
    /** Hand a queued prompt to another session, where it runs instead. Returns the
     * promise (run() swallows errors) so the caller can report a failed move
     * instead of leaving the prompt silently stuck in this session's queue. */
    move: (id: string, to: string) =>
      api.queueOp("move", { session_id: sid, item_id: id, to }).then(apply),
    cancel: (id: string) => run(api.queueOp("cancel", { session_id: sid, item_id: id })),
    retry: (id: string) => run(api.queueOp("retry", { session_id: sid, item_id: id })),
    togglePause: () => run(api.queueOp(snap.paused ? "resume" : "pause", { session_id: sid })),
    /** Unpause only if paused — sending a prompt by hand means you want the loop
     * back, and a blind toggle would pause a queue that was already running.
     * `session` is where the prompt goes. Another session's pause isn't known
     * here, so its queue is resumed outright (resume, unlike a toggle, leaves a
     * running queue as it is). */
    resumeIfPaused: (session?: string) => {
      const target = session ?? sid;
      if (target && (target !== sid || snap.paused)) run(api.queueOp("resume", { session_id: target }));
    },
    clearDone: () => run(api.queueOp("clear-done", { session_id: sid })),
    /** Send text (and any attached screenshots) into the RUNNING turn — not the
     * queue. Resolves false if the server says nothing is running, so the caller
     * can queue it instead. */
    steer: (text: string, images?: string[]) =>
      api.queueOp("steer", { session_id: sid, text, images })
        .then((s) => { apply(s); return true; }).catch(() => false),
    /** STEER on a queued prompt: into the running turn instead of after it, and
     * out of the queue. Returns the promise, like move, so the caller can say why
     * nothing happened (the turn ended first, and the prompt kept its place). */
    steerQueued: (id: string) =>
      api.queueOp("steer", { session_id: sid, item_id: id }).then(apply),
  };
}
