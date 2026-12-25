/**
 * Coming back, and finding out what became of a write whose answer was lost.
 *
 * Every function here only reads. None sends a prompt, an answer or a stop, whatever it
 * finds: that takes a new tap. The steps are those of the plan's "Suspension, retries and
 * approvals". Two cursors exist and never mix: a chat's (`seq`, survives a restart) and a
 * job's (a place in one list in memory, which can be a new list under the same job id).
 */
import type { CardRef, DesktopClient, Problem, Result, SendInput } from "./client.ts";
import type { ProposedRunMark } from "./proposed.ts";
import type { Card, ChatPage, Run, StoredEvent, Turn } from "./wire.ts";

/** A page joined to what the phone has: turn rows are always whole, events count once by `seq`. */
export function mergeEvents(have: StoredEvent[], page: Pick<ChatPage, "events">): StoredEvent[] {
  const by = new Map(have.map((e) => [e.seq, e]));
  for (const e of page.events) by.set(e.seq, e);
  return [...by.values()].sort((a, b) => a.seq - b.seq);
}

/** The same question on the same turn. A request id alone comes back in later turns (Codex counts from "cx-1"). */
export function sameCard(a: CardRef, b: CardRef): boolean {
  const asks = (c: Card) => JSON.stringify([c.request_id, c.kind, c.tool_name, c.summary, c.detail, c.cmd?.digest, c.cmd?.complete, c.input, c.questions, c.scopes, c.target]);
  return a.chatId === b.chatId && a.jobId === b.jobId && asks(a.card) === asks(b.card);
}

export interface Resumed {
  page: ChatPage;
  /** The newest turn's row, or null in an empty chat. */
  turn: Turn | null;
  /**
   * live: `run` is the turn, read from the start; draw its cards from run.pending.
   * ended: nothing runs. unclear: the two reads disagree, as in a desktop's first
   * moments after a restart. Show no card, wait a moment and call again. In a chat this
   * phone only reads, `state` is the turn row's word and `run` is null: its turns are
   * a 404 for us.
   */
  state: "live" | "ended" | "unclear";
  run: (Run & ProposedRunMark) | null;
}

/**
 * After a suspension, a lost connection or a 404. Drop the job cursor and every card
 * first, then call this. At "run" the desktop refuses the chat itself ("access"): there,
 * follow() the turn whose id the app kept, and say that older parts can't be read.
 */
export async function resume(d: DesktopClient, chatId: string, at: { cursor?: number; tail?: number; readOnly?: boolean } = {}): Promise<Result<Resumed>> {
  const got = await d.chat(chatId, { cursor: at.cursor, tail: at.tail });
  if (!got.ok) return got;
  const page = got.value;
  const turn = page.turns.at(-1) ?? null;
  if (!turn) return { ok: true, value: { page, turn, state: "ended", run: null } };
  if (at.readOnly) return { ok: true, value: { page, turn, state: turn.status === "running" ? "live" : "ended", run: null } };
  const run = await d.run(turn.id, 0);
  if (!run.ok) {
    // A job the desktop dropped or lost in a restart is a 404.
    if (run.problem.kind !== "not_found") return run;
    return { ok: true, value: { page, turn, state: turn.status === "running" ? "unclear" : "ended", run: null } };
  }
  const over = run.value.exited;
  if (over && turn.status === "running") return { ok: true, value: { page, turn, state: "unclear", run: null } };
  return { ok: true, value: { page, turn, state: over ? "ended" : "live", run: run.value } };
}

/**
 * What became of an answer that got a 409 or no reply.
 * waiting: the same card is still listed. Offer it again and take a new choice; the first may yet arrive.
 * changed: other cards wait on that turn now, and this one doesn't.
 * recorded: the chat holds an answer to it. By whom, it doesn't say.
 * unknown: nothing to go by. Say so.
 */
export type CardFate =
  | { state: "waiting"; ref: CardRef }
  | { state: "changed" }
  | { state: "recorded"; event: StoredEvent }
  | { state: "unknown"; problem?: Problem };

export async function checkCard(d: DesktopClient, ref: CardRef): Promise<CardFate> {
  const run = await d.run(ref.jobId, 0);
  if (run.ok) {
    const now = run.value.pending.map((card) => ({ ...ref, card }));
    const same = now.find((r) => sameCard(r, ref));
    if (same) return { state: "waiting", ref: same };
    // The same id asking something else: the answer on record, if any, may not be this card's.
    if (now.some((r) => r.card.request_id === ref.card.request_id)) return { state: "changed" };
  } else if (run.problem.kind !== "not_found") return { state: "unknown", problem: run.problem };
  const page = await d.chat(ref.chatId);
  if (page.ok) {
    const event = page.value.events.find((e) => e.turn_id === ref.jobId && (e.type === "permission_resolved" || e.type === "question_answered")
      && (e as { request_id?: unknown }).request_id === ref.card.request_id);
    if (event) return { state: "recorded", event };
  }
  if (run.ok && run.value.pending.length) return { state: "changed" };
  return { state: "unknown", ...(page.ok ? {} : { problem: page.problem }) };
}

/**
 * What became of a prompt whose answer was lost.
 * started: by its key (C4), so for certain. looks_started: a new turn there has the same words.
 * not_seen: no such turn now. It can still arrive, so keep the text as a draft marked "may not have been sent".
 */
export type SendFate =
  | { state: "started"; jobId: string }
  | { state: "looks_started"; jobId: string }
  /** `keyed`: sending the unchanged text again within the desktop's key time can't start a second turn. */
  | { state: "not_seen"; keyed: boolean }
  | { state: "unknown"; problem: Problem };

/** `knownTurns`: the ids of the chat's turns before the send. `keyed`: as the "uncertain" problem said; leave it out if the app died before it knew. */
export async function checkSend(d: DesktopClient, sent: Pick<SendInput, "chatId" | "prompt" | "key" | "flow"> & { keyed?: boolean }, knownTurns: readonly string[]): Promise<SendFate> {
  if (sent.keyed) {
    const key = await d.findKey(sent.key);
    if (!key.ok) return { state: "unknown", problem: key.problem };
    return key.value.found ? { state: "started", jobId: key.value.job_id } : { state: "not_seen", keyed: true };
  }
  const page = await d.chat(sent.chatId, { tail: 1 });
  if (!page.ok) return { state: "unknown", problem: page.problem };
  // A flow's turn is kept with its step's command or the no-path line in front, and for some with words behind
  // (paths.start_flow). As typed when flows went off mid-start: so this tells of the turn, and `GET flow` of the flow.
  const words = sent.prompt.trim(), same = (t: string) => t.trim() === words || (!!sent.flow && !!words && /^(\/|No path for this message\.)/.test(t) && t.includes(words));
  const turn = page.value.turns.find((t) => !knownTurns.includes(t.id) && same(t.prompt));
  return turn ? { state: "looks_started", jobId: turn.id } : { state: "not_seen", keyed: false };
}

export interface FollowOptions {
  /** Every read. `fresh`: throw away what you drew of this turn, these events are its list from the start. */
  onRun(run: Run, fresh: boolean): void;
  /** The follower has stopped. `ended`: the turn is over. Else read `problem`, and call resume() when back. */
  onEnd(end: { ended: true } | { ended: false; problem: Problem }): void;
  /** Between reads without C6. */
  everyMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

const sleepFor = (ms: number) => new Promise<void>((done) => {
  (globalThis as unknown as { setTimeout(f: () => void, ms: number): unknown }).setTimeout(done, ms);
});

/**
 * Follow one turn, one read at a time so replies can't overtake each other. Returns the
 * way to stop following, for when the screen or the app goes away; it doesn't stop the
 * turn. It ends at the first failed read and dials nothing else: coming back is resume().
 */
export function follow(d: DesktopClient, jobId: string, o: FollowOptions): () => void {
  const sleep = o.sleep ?? sleepFor;
  let on = true, cursor = 0, list: string | undefined, fresh = true;
  void (async () => {
    while (on) {
      const got = await d.run(jobId, cursor, { waitS: fresh ? undefined : 25, list });
      if (!on) return;
      if (!got.ok) return o.onEnd({ ended: false, problem: got.problem });
      const run = got.value;
      // Lower than what we sent, or another mark: this is a new list, so ours means nothing in it.
      if (!fresh && (run.next_cursor < cursor || (list !== undefined && run.list !== list))) {
        cursor = 0; list = undefined; fresh = true;
        continue;
      }
      cursor = run.next_cursor; list = run.list;
      o.onRun(run, fresh);
      fresh = false;
      if (run.exited) return o.onEnd({ ended: true });
      // A desktop with C6 (it sends `list`) held the read until something came. One that answered with nothing gets the pause too.
      if (run.list === undefined || !run.events.length) await sleep(o.everyMs ?? 1000);
    }
  })();
  return () => { on = false; };
}
