import type { Question, RunEvent, StoreTurn, TimedEvent, Transcript, TurnOutcome, TurnSum } from "./api";

export interface PendingRequest {
  request_id: string;
  kind: "permission" | "question" | "secret";
  tool_name: string;
  summary?: string;
  /** A permission's command, as its event has it (lib/shellview commandOf, isUnclear). */
  detail?: string;
  cmd?: import("./lib/shellview").CommandMeta;
  unclear?: boolean;
  questions?: Question[];
}

export interface Turn {
  id: string;
  prompt: string;
  events: TimedEvent[];
  /** Epoch seconds the turn opened, for the turn-relative clock SIGNAL LOG puts
   *  in its gutter. Absent on a turn the client sent and the store hasn't
   *  echoed back yet. */
  started?: number;
  status: "running" | "done" | "error";
  pending: PendingRequest[];
  // Images sent with the prompt. Client-sent turns carry data: URLs (rendered
  // inline); turns rehydrated from the store carry server paths (shown as a chip,
  // since the upload files are cleaned up after the run).
  attachments?: string[];
  // Which runtime produced the turn: null/undefined = the default Claude account,
  // 'claude:<slot>' = another login, 'acp:<agent>' = another agent (lib/agents).
  runtime?: string | null;
  // Commit HEAD was on when the turn started; undefined for client-sent turns
  // until the store echoes it back, null outside a repo.
  sha?: string | null;
  // What it ran with (StoreTurn); undefined until the store echoes a client-sent turn.
  model?: string | null;
  effort?: string | null;
  permission_mode?: string | null;
  // Who sent it when you didn't type it (StoreTurn.sent_by, lib/sender).
  sent_by?: string | null;
  sent_why?: string | null;
  // Total tokens this turn spent, or null when it never reported usage —
  // which must read as unknown, not as free.
  tokens?: number | null;
  // Why it failed, on an error turn only (bridge/outcomes.py). Compared by
  // .code, never by reference: the server sends a fresh object every poll and
  // the merge below leans on object identity to skip re-rendering past turns.
  outcome?: TurnOutcome | null;
  // Wall seconds the bridge recorded for it; null while running or when killed.
  elapsed?: number | null;
  // Its outline from a tailed load (StoreTurn.sum), kept across the polls that
  // don't carry one: the TURNS tab reads it until the turn's events are here.
  sum?: TurnSum;
  // Its prompt is only the head (StoreTurn.prompt_cut): wholePrompts has the rest.
  prompt_cut?: 1;
  // A Butler check-in with nothing for you (lib/butler hideQuiet, or the bridge's word for one
  // whose events it left out): the transcript leaves it out.
  quiet?: boolean;
}

/** A store turn's total token spend, or null when nothing was ever reported.
 *  Null and 0 are different answers: one is "we don't know", the other is "none". */
function tokensOf(st: StoreTurn): number | null {
  const parts = [st.tok_in, st.tok_out, st.tok_cache_w, st.tok_cache_r];
  if (parts.every((n) => n == null)) return null;
  return parts.reduce((a: number, n) => a + (n ?? 0), 0);
}

export function derivePending(events: TimedEvent[]): PendingRequest[] {
  const resolved = new Set<string>();
  for (const e of events) {
    if (e.type === "permission_resolved" || e.type === "question_answered" || e.type === "secret_answered")
      resolved.add(e.request_id);
  }
  const out: PendingRequest[] = [];
  for (const e of events) {
    if (e.type === "permission" && !resolved.has(e.request_id))
      out.push({ request_id: e.request_id, kind: "permission", tool_name: e.tool_name, summary: e.summary,
                 detail: e.detail, cmd: e.cmd, unclear: e.unclear });
    else if (e.type === "question" && !resolved.has(e.request_id))
      out.push({ request_id: e.request_id, kind: "question", tool_name: "AskUserQuestion", questions: e.questions });
    else if (e.type === "secret_request" && !resolved.has(e.request_id))
      out.push({ request_id: e.request_id, kind: "secret", tool_name: "request_secret", summary: e.name });
  }
  return out;
}

function seqOf(e: RunEvent): number | undefined {
  return (e as { seq?: number }).seq;
}

/** A Butler's card can reach a turn before the page that holds the rest of it does. */
function joined(held: RunEvent[], add: RunEvent[]): RunEvent[] {
  const all = [...held, ...add];
  if (!held.length || (seqOf(held[held.length - 1]) ?? -1) < (seqOf(add[0]) ?? Infinity)) return all;
  return all.sort((a, b) => (seqOf(a) ?? Infinity) - (seqOf(b) ?? Infinity) || 0);
}

/** Upsert turns by id, append events by session seq (dedup). Mirrors the phone.
 *  A turn the delta didn't touch keeps its exact object identity: that is what
 *  lets the memoized RunStream skip re-rendering (and re-parsing the Markdown of)
 *  every past turn on every 1.5s poll of a long session. */
export function mergeDelta(prev: Turn[], t: Transcript): Turn[] {
  const map = new Map<string, Turn>(prev.map((x) => [x.id, x]));
  const storeSeq = new Map<string, number>();
  const touched = new Set<string>();
  for (const st of t.turns) {
    storeSeq.set(st.id, st.seq);
    const ex = map.get(st.id);
    if (ex) {
      // Prefer attachments the client already holds (data: URLs we can render) over
      // the store's server paths; fall back to the store for rehydrated turns. The
      // store's list is a fresh array every poll, so ignore it when both are empty.
      const attachments =
        ex.attachments?.length || !st.attachments.length ? ex.attachments : st.attachments;
      const prompt = ex.prompt || st.prompt;
      // A poll carries no outline: keep the one the tailed load brought.
      const sum = st.sum && JSON.stringify(st.sum) !== JSON.stringify(ex.sum) ? st.sum : ex.sum;
      if (ex.status !== st.status || ex.prompt !== prompt || ex.attachments !== attachments
          || ex.runtime !== st.runtime || ex.sha !== st.sha
          || ex.model !== st.model || ex.effort !== st.effort || ex.permission_mode !== st.permission_mode
          || ex.sent_by !== st.sent_by
          || ex.outcome?.code !== st.outcome?.code || ex.elapsed !== st.elapsed || ex.sum !== sum)
        map.set(st.id, { ...ex, status: st.status, prompt, attachments, runtime: st.runtime,
                         sha: st.sha, model: st.model, effort: st.effort, permission_mode: st.permission_mode,
                         sent_by: st.sent_by, sent_why: st.sent_why,
                         tokens: tokensOf(st), outcome: st.outcome, elapsed: st.elapsed, sum });
      if (ex.status !== st.status) touched.add(st.id);   // a turn ending clears its pending
    } else
      map.set(st.id, {
        id: st.id,
        prompt: st.prompt,
        events: [],
        status: st.status,
        pending: [],
        attachments: st.attachments,
        runtime: st.runtime,
        sha: st.sha,
        model: st.model,
        effort: st.effort,
        permission_mode: st.permission_mode,
        sent_by: st.sent_by,
        sent_why: st.sent_why,
        started: st.started,
        tokens: tokensOf(st),
        outcome: st.outcome,
        elapsed: st.elapsed,
        sum: st.sum,
        ...(st.prompt_cut ? { prompt_cut: 1 as const } : {}),
      });
  }
  for (const id of t.quiet ?? []) {
    const turn = map.get(id);
    if (turn && !turn.events.length && !turn.quiet) map.set(id, { ...turn, quiet: true });
  }
  // One copy of a turn's events per delta, not one per event: a `some` scan plus a
  // spread per event was O(events²) on a long turn (8.5k events on a session's
  // first load is ~36M element copies and as many compares), and every poll paid
  // O(new × held). Same result: deduped by seq (within the delta too), order kept.
  const seen = new Map<string, Set<number | undefined>>();
  const fresh = new Map<string, RunEvent[]>();
  for (const ev of t.events) {
    const turn = map.get(ev.turn_id);
    if (!turn) continue;
    let seqs = seen.get(ev.turn_id);
    if (!seqs) seen.set(ev.turn_id, seqs = new Set(turn.events.map(seqOf)));
    if (seqs.has(ev.seq)) continue;
    seqs.add(ev.seq);
    const add = fresh.get(ev.turn_id);
    if (add) add.push(ev); else fresh.set(ev.turn_id, [ev]);
  }
  for (const [id, add] of fresh) {
    const turn = map.get(id)!;
    map.set(id, { ...turn, events: joined(turn.events, add) });
    touched.add(id);
  }
  for (const id of touched) {
    const turn = map.get(id)!;
    // Only a live turn can be blocked on you: once it ends nothing is listening
    // for the answer (the respond endpoint 409s), so it is history, not a card.
    const pending = turn.status === "running" ? derivePending(turn.events) : [];
    if (pending.length || turn.pending.length) map.set(id, { ...turn, pending });
  }
  const out = [...map.values()];
  out.sort(
    (a, b) =>
      (storeSeq.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (storeSeq.get(b.id) ?? Number.MAX_SAFE_INTEGER),
  );
  // Nothing changed (an idle poll) — keep the old array so App doesn't re-render.
  if (out.length === prev.length && out.every((x, i) => x === prev[i])) return prev;
  return out;
}

/** The turns with the outlines a lean read left for later. */
export const withSums = (turns: Turn[], sums: Record<string, TurnSum>): Turn[] =>
  turns.map((t) => (sums[t.id] && !t.sum ? { ...t, sum: sums[t.id] } : t));

/** The turns with their cut prompts whole. */
export const withPrompts = (turns: Turn[], prompts: Record<string, string>): Turn[] =>
  turns.map((t) => (t.prompt_cut && prompts[t.id] ? { ...t, prompt: prompts[t.id], prompt_cut: undefined } : t));

export function activeOf(turns: Turn[]): Turn | null {
  const last = turns[turns.length - 1];
  return last && last.status === "running" ? last : null;
}
