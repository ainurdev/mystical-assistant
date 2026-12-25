/**
 * The point at which one chat on one desktop compacts by itself: read, and changed after a review and a yes.
 *
 * What the desktop does that decides how this is written (89bc66d1; contract/autoCompact/real_answers.py shows it):
 *  - the setting is one column of one chat (store.set_autocompact). There is no project's, profile's or desktop's, and
 *    nothing else is saved with it, so a write can't reach another setting or another chat, a Butler's tasks included;
 *  - it is read when a turn starts (runner.py). A write starts nothing and asks no model;
 *  - both routes take full access (`admin`), which only one of the owner's own devices can have;
 *  - the route compares nothing: the last write wins. So the chat is read again right before the one request, and one
 *    that isn't as it was reviewed is refused. What happens between that read and the save, nobody can exclude;
 *  - it is refused for another agent than Claude, and NOT for a copy of another machine's chat or for a chat whose turns
 *    run on another machine: there it answers 200 and saves what no turn reads (node_run.py sends no such thing along).
 *    Those are refused here.
 *
 * What a phone can know at the yes is what the desktop said a moment before. Once the request has left, a new login, agent or
 * point, less access or a hold can't call it back, and none of them is told to this phone.
 *
 * A write leaves once, for one confirmed review. When its answer is lost it isn't sent again: the chat waits for a look.
 */
import { problemOf, type ErrorBody, type NodeLink, type Problem, type RefusalWhy } from "../node/index.ts";
import { isPoint, readPoint, wirePoint, type Point } from "./wire.ts";
import { WHY } from "./words.ts";

interface About { nodeId: string; desktop: string; chatId: string; title: string }
export interface CompactOpen extends About {
  state: "open";
  point: Point;
  project: string | null;
  /** The context's size at the chat's last request. Null: not measured. */
  tokens: number | null;
  /** The Claude login its next turn would start on: its profile's, else the desktop's default, which is 1. Null: not said. */
  login: number | null;
  /** Another one that the turn running now is on, after a switch at a limit. */
  turnLogin: number | null;
  /** What this chat does at a usage limit. Null: as the desktop does by default, which this phone doesn't read. */
  atLimit: "ask" | "auto" | "wait" | null;
}
/** Not to be changed from here, and why. What is set there isn't shown: no turn goes by it. */
export interface CompactClosed extends About { state: "closed"; why: string }
export type CompactSeen = CompactOpen | CompactClosed;

/** Made by `review`, good for one `confirm`. */
export interface CompactReview { readonly chat: CompactOpen; readonly from: Point; readonly to: Point; /** The chat already holds as much as the new point or more. */ readonly over: boolean }
/** A write whose answer was lost. */
export interface CompactPending { readonly from: Point; readonly to: Point; /** The chat was read since, and it wasn't there. It may still arrive. */ readonly looked: boolean; /** Still waiting for the answer. */ readonly waiting: boolean }

export type CompactProblem =
  | Problem
  /** That desktop doesn't have this, or says it in a way this app doesn't know. */
  | { kind: "unavailable"; message: string }
  /** Not from here, or not now. Nothing was sent. */
  | { kind: "held"; message: string }
  /** It isn't as it was reviewed, or the review is no longer good. Nothing was sent. */
  | { kind: "changed"; message: string };
export type CompactResult<T> = { ok: true; value: T } | { ok: false; problem: CompactProblem };

export interface AutoCompactClient {
  readonly nodeId: string;
  /** Reads. Also what settles a lost answer, when it shows what was sent. */
  see(chatId: string): Promise<CompactResult<CompactSeen>>;
  pending(chatId: string): CompactPending | null;
  /** The person looked and goes on all the same. Only after a look since; true when it did. */
  release(chatId: string): boolean;
  review(chatId: string, to: Point): Promise<CompactResult<CompactReview>>;
  /** Sends once. `saved` is what the desktop says it saved. */
  confirm(review: CompactReview, sure: { confirmed: true }): Promise<CompactResult<{ from: Point; saved: Point }>>;
  /** The page or the app was left: no review from before counts, and a yes that hasn't left yet doesn't leave. */
  leave(): void;
  /** The pairing ended: nothing is asked and no answer counts from here on. */
  close(): void;
}

/** Why nothing should be done with this chat now, because this phone itself may be changing its agent, login or profile. Null: nothing. Only whether there is a reason counts. */
export type Blocked = (nodeId: string, chatId: string) => string | null;

type Obj = Record<string, unknown>;
const isObject = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);
const isId = (x: unknown): x is string => typeof x === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(x);
const no = (problem: CompactProblem): { ok: false; problem: CompactProblem } => ({ ok: false, problem });
const ok = <T>(value: T): { ok: true; value: T } => ({ ok: true, value });
const held = (message: string) => no({ kind: "held", message });
const changed = (message: string) => no({ kind: "changed", message });
/** The desktop's words go on one line of this phone's screen, not without end, and without marks that turn the text around them. */
const said = (x: unknown): string => (typeof x === "string" ? [...x.replace(/[؜‎‏‪-‮⁦-⁩]/g, "").replace(/\s+/g, " ").trim()].slice(0, 120).join("") : "");

/** Chat origins this desktop version writes, without a teammate's (`team:`, `device-run:`) and a copy's (`mirror:`). */
const ORDINARY = /^(?:dashboard|telegram|bot|miniapp|browser|vscode|terminal|automation|butler|helper|work|ticket|ticket-merge|preview-queue|rivendell|(?:rivendell|node|api):.+)$/;
/** Why a chat's own point can't be changed from here, or null. A row that doesn't say plainly whose it is counts as no. */
function closedFor(r: Obj): string | null {
  const o = r.origin;
  if (r.mirror || (typeof o === "string" && o.startsWith("mirror:"))) return WHY.copy;
  if (r.device || r.team || (typeof o === "string" && /^(?:team|device-run):/.test(o))) return WHY.teammate;
  // An adopted editor chat, and the Telegram bot's own. Neither is believed unless the row denies the rest.
  const ours = typeof o === "string" && ORDINARY.test(o) || ((o === "bridge" || o === null) && r.device === null && r.team === null);
  if (!ours || typeof r.node !== "string" || typeof r.agent !== "string" || !r.agent) return WHY.unplaced;
  if (r.node !== "" || (typeof r.project === "string" && r.project.startsWith("@"))) return WHY.elsewhere;
  return r.agent === "claude" ? null : WHY.agent;
}
/** Whatever may not differ between the review and the yes. The context's size may: only whether it is past the point counts. */
const markOf = (r: Obj, over: boolean): string =>
  JSON.stringify([r.id, r.title, r.project, r.origin, r.agent, r.account, r.profile_id, r.slot, r.fallback_policy, r.butler, r.cwd, r.work_cwd, r.autocompact, over].map((x) => x ?? null));
const isOver = (tokens: number | null, to: Point): boolean => tokens !== null && typeof to === "number" && tokens >= to;

function refusal(status: number, body: unknown, write: boolean): CompactProblem {
  const b = (isObject(body) ? body : {}) as ErrorBody, message = said(b.error) || `HTTP ${status}`;
  if (status === 401) return { kind: "refused", why: (["unpaired", "network", "clock"] as const).find((w) => w === b.why) ?? ("signature" satisfies RefusalWhy), message };
  if (status === 403) return { kind: "access", message };
  if (status === 404) return { kind: "not_found", message };
  if (status === 409) return { kind: "conflict", message };
  if (status >= 400 && status < 500) return { kind: "invalid", message };
  // The node port's own 502 comes when its dashboard went silent, maybe after it saved.
  return { kind: write ? "uncertain" : "desktop", message };
}

export function createAutoCompactClient(link: NodeLink, nodeId: string, blocked: Blocked): AutoCompactClient {
  let closed = false, era = 0;
  const marks = new WeakMap<CompactReview, { era: number; mark: string }>();
  const lost = new Map<string, CompactPending>();
  const ended = () => no({ kind: "not_paired", message: "this phone isn't paired with that desktop any more" });

  async function get<T>(path: string, read: (b: Obj) => T | null): Promise<CompactResult<T>> {
    if (closed) return ended();
    let got;
    try {
      got = await link.request({ nodeId, method: "GET", path });
    } catch (e) {
      return closed ? ended() : no(problemOf(e, false));
    }
    if (closed) return ended();
    if (got.status !== 200) return no(refusal(got.status, got.body, false));
    const value = isObject(got.body) ? read(got.body) : null;
    return value === null ? no({ kind: "desktop", message: "an answer this app can't read" }) : ok(value);
  }

  /** The right desktop, this phone's access there now, and the chat's row. No messages come with it. */
  async function read(chatId: string): Promise<CompactResult<{ seen: CompactSeen; row: Obj }>> {
    if (!isId(chatId)) return no({ kind: "invalid", message: "not a chat" });
    const who = await get("/node/info", (b) => (typeof b.id === "string" && typeof b.name === "string" && typeof b.level === "string" ? { id: b.id, name: said(b.name), level: b.level } : null));
    if (!who.ok) return who;
    if (who.value.id !== nodeId) return no({ kind: "wrong_machine", message: "another desktop answered" });
    if (who.value.level !== "admin") return no({ kind: "access", message: `this phone's access there is "${who.value.level}"` });
    const got = await get(`/node/api/session/brief?session=${chatId}`, (b) => (isObject(b.session) ? b.session : null));
    if (!got.ok) return got;
    const r = got.value, why = closedFor(r);
    if (r.id !== chatId) return no({ kind: "desktop", message: "it answered with another chat" });
    // A teammate's title is their words, and one that can't be placed may be: neither is shown.
    const title = why === WHY.teammate ? "A teammate's chat" : why === WHY.unplaced ? "A chat this phone can't place" : said(r.title) || "Untitled";
    const about: About = { nodeId, desktop: who.value.name, chatId, title };
    if (why !== null) return ok({ seen: { ...about, state: "closed", why }, row: r });
    const point = readPoint(r.autocompact);
    if (point === undefined) return no({ kind: "unavailable", message: "autocompact" in r ? "a point this app doesn't know" : "this desktop doesn't say where a chat compacts" });
    const tokens = typeof r.ctx_tokens === "number" && r.ctx_tokens > 0 ? r.ctx_tokens : null;     // it keeps 0 for "not measured" too
    const login = r.account === "" ? 1 : typeof r.account === "string" && /^[1-9]\d{0,5}$/.test(r.account) ? Number(r.account) : null;
    return ok({ seen: { ...about, state: "open", point, project: typeof r.project === "string" && r.project ? r.project : null, tokens, login, turnLogin: typeof r.slot === "number" && r.slot !== login ? r.slot : null, atLimit: r.fallback_policy === "ask" || r.fallback_policy === "auto" || r.fallback_policy === "wait" ? r.fallback_policy : null }, row: r });
  }

  /** What a read says about a lost answer that isn't waited for any more. `before` is what was pending when the read began. */
  function settle(chatId: string, seen: CompactSeen, before: CompactPending | undefined): void {
    const p = lost.get(chatId);
    if (!p || p !== before || p.waiting || seen.state !== "open") return;
    if (seen.point === p.to) lost.delete(chatId); else lost.set(chatId, { ...p, looked: true });
  }

  return {
    nodeId,
    async see(chatId) {
      const before = lost.get(chatId), got = await read(chatId);
      if (!got.ok) return got;
      settle(chatId, got.value.seen, before);
      return ok(got.value.seen);
    },
    pending: (chatId) => lost.get(chatId) ?? null,
    release(chatId) { const p = lost.get(chatId); return !!p && p.looked && !p.waiting && lost.delete(chatId); },
    async review(chatId, to) {
      const now = era;
      if (!isPoint(to)) return no({ kind: "invalid", message: "not a point the desktop takes" });
      if (lost.has(chatId)) return held(WHY.pending);
      if (blocked(nodeId, chatId) !== null) return held(WHY.hold);
      const got = await read(chatId);
      if (!got.ok) return got;
      const { seen, row } = got.value;
      if (now !== era) return changed(WHY.left);
      if (blocked(nodeId, chatId) !== null) return held(WHY.hold);
      if (seen.state === "closed") return held(seen.why);
      if (seen.point === to) return held(WHY.same);
      const over = isOver(seen.tokens, to), review: CompactReview = Object.freeze({ chat: Object.freeze(seen), from: seen.point, to, over });
      marks.set(review, { era, mark: markOf(row, over) });
      return ok(review);
    },
    async confirm(review, sure) {
      if (sure?.confirmed !== true) return no({ kind: "invalid", message: "this changes the desktop, so it needs a person's yes" });
      const was = marks.get(review), { to, from, chat: { chatId } } = review;
      marks.delete(review);                                  // before anything waits: a second tap finds nothing
      if (closed) return ended();
      if (!was || was.era !== era) return changed(WHY.left);
      if (lost.has(chatId)) return held(WHY.pending);
      if (blocked(nodeId, chatId) !== null) return held(WHY.hold);
      const got = await read(chatId);
      if (!got.ok) return got;
      const { seen, row } = got.value;
      if (was.era !== era) return changed(WHY.left);
      if (lost.has(chatId)) return held(WHY.pending);
      if (blocked(nodeId, chatId) !== null) return held(WHY.hold);
      if (seen.state === "closed") return held(seen.why);
      if (seen.desktop !== review.chat.desktop || markOf(row, isOver(seen.tokens, to)) !== was.mark) return changed(WHY.changed);

      // From here on it may have been saved. Nothing waits between the look above and this one request.
      const mine: CompactPending = { from, to, looked: false, waiting: true };
      lost.set(chatId, mine);
      const uncertain = (message: string) => { lost.set(chatId, { ...mine, waiting: false }); return no({ kind: "uncertain", message }); };
      let sent;
      try {
        sent = await link.request({ nodeId, method: "POST", path: `/node/api/sessions/${chatId}/autocompact`, body: { autocompact: wirePoint(to) } });
      } catch (e) {
        const problem = problemOf(e, true);
        if (problem.kind === "uncertain") return uncertain(problem.message);
        lost.delete(chatId);
        return no(problem);
      }
      if (sent.status !== 200) {
        const problem = refusal(sent.status, sent.body, true);
        if (problem.kind === "uncertain") return uncertain(problem.message);
        lost.delete(chatId);
        return no(problem);
      }
      if (!isObject(sent.body) || sent.body.ok !== true || readPoint(sent.body.autocompact) !== to) return uncertain("an answer this app can't read");
      lost.delete(chatId);
      return ok({ from, saved: to });
    },
    leave() { era++; },
    close() { closed = true; era++; lost.clear(); },
  };
}
