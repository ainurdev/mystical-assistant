/**
 * One explanation or translation of one passage, made by the paired desktop after a person's yes.
 *
 * What the desktop does with it, at 89bc66d1 (multi_api.post, chat_aside.py, runner.run_blocking):
 *  - It needs admin, Experimental, and the switch of the very action (Settings, AI). 409 and 403 otherwise.
 *  - It calls Claude Haiku once, without tools, on the computer's default Claude login, whichever agent the chat has.
 *    A repeat of the same words is answered from memory until the bridge restarts.
 *  - It takes the words as they are sent. It does NOT look whether they are in the chat, who wrote them or whose chat
 *    it is, beyond that the chat is on that desktop. So all of that is settled here, and again right before the one write.
 *
 *  1. `check`, when the page is opened: four reads. What is on, and whether the answer is there as shown.
 *  2. `propose`: no request. A frozen object with exactly what will be sent, for a person to look at.
 *  3. `confirm`, on the yes to that very object: the four reads anew, then one POST. The object is good once, and one
 *     request is under way at a time. Nothing is ever sent again by itself: after a lost reply nobody knows whether
 *     the call was made and counted.
 *
 * Nothing is stored or logged, and no words of a refusal or an exception leave this file.
 */
import { linkCode, type Level, type NodeLink } from "../node/index.ts";
import { aroundOf, isExact, isOdd, lengthOf, MOST, partsOf, plain, type BlockLike, type Part, type Range } from "./passage.ts";
import { saidIn, type EventLike, type Said } from "./said.ts";

export type Action = "explain" | "translate";
export interface At { readonly nodeId: string; readonly chatId: string }
/** One answer on the screen: the text as the desktop sent it, and where it stands there. */
export interface Answer { readonly said: Said; readonly text: string }

export type Blocked = "offline" | "level" | "other_machine" | "origin";
export interface Gate { readonly ask: "yes" | Blocked; readonly project: string }
export type Why =
  | Blocked
  | "experimental"  // the switch over all of it is off
  | "off"           // the switch of this action is off, or the desktop is too old to have it
  | "changed"       // the answer, or where the chat works, isn't as it was shown
  | "no_chat" | "late" | "busy" | "unread"
  | "empty" | "long" | "odd" | "language"
  | "wrong_machine" | "not_paired" | "address" | "refused" | "removed"
  // After the write left:
  | "shut"          // turned down by a switch or an access that changed in that moment
  | "not_taken"     // turned down as a request
  | "failed"        // the desktop says that its call gave nothing
  | "uncertain"     // no answer that says what happened
  | "unreadable";   // an answer came, and this app can't read it
export type Got<T> = { ok: true; value: T } | { ok: false; why: Why };

export interface Language { readonly code: string; readonly name: string }
export interface Ready {
  readonly at: At;
  readonly parts: readonly Part[];
  readonly on: Readonly<Record<Action, boolean>>;
}
export interface Draft { action: Action; part: number; range: Range; around: boolean; language: Language | null }
/** All that goes out, field by field, and where to. */
export interface Proposal {
  readonly at: At;
  readonly action: Action;
  readonly text: string;
  /** "": nothing else goes along. */
  readonly around: string;
  readonly language: Language | null;
}
export interface Reply {
  readonly action: Action;
  /** Plain words, whatever is in them. */
  readonly text: string;
  /** What language it was, as the model named it. "" when it didn't. */
  readonly from: string;
  readonly cut: boolean;
}

const no = (why: Why): { ok: false; why: Why } => ({ ok: false, why });
type Fields = Record<string, unknown>;
const isObject = (x: unknown): x is Fields => typeof x === "object" && x !== null && !Array.isArray(x);
const isId = (s: string): boolean => /^[A-Za-z0-9_-]{1,64}$/.test(s);
/** The desktop turns any other code into English without a word (chat_aside.translate). */
const isLanguage = (s: string): boolean => /^[a-z]{2,3}$/.test(s);
const MOST_REPLY = 12_000;

/** Who makes chats on a desktop itself (store.create_session at 89bc66d1). A copy, a teammate's, a hosted run's and one not known here aren't among them. */
const OWN = /^(?:dashboard|miniapp|telegram|bot|vscode|terminal|automation|butler|helper|work|ticket|ticket-merge|node:[\w-]+)$/;
function runsElsewhere(node: unknown): boolean {
  if (node === undefined || node === null || node === "") return false;
  if (typeof node !== "string" || !node.startsWith("{")) return true;
  try { const n: unknown = JSON.parse(node); return !isObject(n) || !!n.id; } catch { return true; }
}
/** Why nothing of this chat may be asked about, from its row as it came, "not there" and null kept apart. */
function whose(row: Fields): "other_machine" | "origin" | null {
  const { origin, mirror, node, device, team } = row;
  if (mirror || (typeof origin === "string" && origin.startsWith("mirror:")) || runsElsewhere(node)) return "other_machine";
  if (device || team) return "origin";
  // An editor's chat the bridge took over, and Telegram's own. Both only where the row itself says that it is neither a run nor a teammate's (#102).
  if (origin === "bridge" || origin === null) return device === null && team === null ? null : "origin";
  return typeof origin === "string" && OWN.test(origin) ? null : "origin";
}

/**
 * From the open chat's Snapshot; `chat` is its row as the desktop sent it. `level`: what this phone may do there by the
 * latest word, the lower one when two reads differ. Null until that is known, and in a chat that is closed to this phone.
 */
export function gateOf(o: { online: boolean; access: "unknown" | "drive" | "read" | "mirror" | "none" | "received"; level: Level | null | undefined; chat: object | null }): Gate | null {
  if (!o.level || !o.chat || o.access === "unknown" || o.access === "none" || o.access === "received") return null;
  const row = o.chat as Fields;
  if (typeof row.project !== "string") return null;
  const ask = whose(row) ?? (o.level !== "admin" ? "level" as const : o.access !== "drive" ? "other_machine" as const : o.online ? "yes" as const : "offline" as const);
  return { ask, project: row.project };
}

export interface ChatAside {
  /** When a person opens the page for one answer. `seen`: the gate on screen then. */
  check(at: At, seen: Gate, answer: Answer): Promise<Got<Ready>>;
  /** What would go out. Asks nobody. */
  propose(ready: Ready, draft: Draft): Got<Proposal>;
  /** For a person's yes to this very proposal. Good once. */
  confirm(proposal: Proposal): Promise<Got<Reply>>;
  /** The app left the screen: nothing from before counts any more, an answer still to come included. */
  pause(): void;
  /** After "Forget this desktop", a new pairing or another access; null for every desktop. */
  forget(nodeId: string | null): void;
  /** Told by `pause` and `forget`, so that a screen takes away what it shows. */
  onEnd(ended: (nodeId: string | null) => void): () => void;
}

/** `blocksOf`: what the screen draws an answer from (shared/sessions). Only its words can be picked. */
export function createChatAside({ link, blocksOf }: { link: Pick<NodeLink, "request">; blocksOf(text: string): readonly BlockLike[] }): ChatAside {
  interface Base { age: string; seen: Gate; answer: Answer; cwd: unknown }
  const ages = new Map<string, number>(), readies = new WeakMap<Ready, Base>(), proposals = new WeakMap<Proposal, Base>(), told = new Set<(nodeId: string | null) => void>();
  let away = 0, all = 0, going = false;
  const ageOf = (nodeId: string) => `${ages.get(nodeId) ?? 0}/${all}/${away}`;
  const end = (nodeId: string | null) => { for (const f of [...told]) f(nodeId); };

  async function ask(nodeId: string, path: string): Promise<Got<Fields>> {
    let got;
    try {
      got = await link.request({ nodeId, method: "GET", path });
    } catch (e) {
      const code = linkCode(e);
      return no(code === "wrong_machine" || code === "not_paired" || code === "address" ? code : "offline");
    }
    if (got.status === 200) return isObject(got.body) ? { ok: true, value: got.body } : no("unread");
    if (got.status === 401) return no(isObject(got.body) && got.body.why === "unpaired" ? "removed" : "refused");
    return no(got.status === 403 ? "level" : got.status === 404 ? "no_chat" : "unread");
  }

  /** This phone's access, the switches, the chat and the answer, as the desktop has them now. */
  async function look({ nodeId, chatId }: At, seen: Gate, { said, text }: Answer): Promise<Got<{ on: Ready["on"]; cwd: unknown }>> {
    const [who, exp, ai, page] = await Promise.all([
      ask(nodeId, "/node/info"),
      ask(nodeId, "/node/api/experimental"),
      ask(nodeId, "/node/api/aifeatures"),
      // Up to this turn's last event and none from after it. The turns' rows come along whole; there is no smaller answer.
      ask(nodeId, `/node/api/sessions/${chatId}?cursor=${said.from}&tail=1000&before=${said.to + 1}`),
    ]);
    if (!who.ok) return who;
    if (who.value.id !== nodeId) return no("wrong_machine");
    if (who.value.level !== "admin") return no(who.value.level === "work" || who.value.level === "run" ? "level" : "unread");
    if (!page.ok) return page;
    const { session: row, turns, events } = page.value;
    if (!isObject(row) || row.id !== chatId || !Array.isArray(turns) || !Array.isArray(events)) return no("unread");
    const blocked = whose(row);
    if (blocked) return no(blocked);
    const turn: unknown = turns.find((t) => isObject(t) && t.id === said.turn);
    const own = events.filter((e): e is EventLike => isObject(e) && typeof e.type === "string" && e.turn_id === said.turn);
    if (row.project !== seen.project || !isObject(turn)) return no("changed");
    const now = saidIn({ id: said.turn, status: turn.status, outcome: turn.outcome }, own, text);
    if (!now || now.from !== said.from || now.to !== said.to) return no("changed");
    // The outline counts events past the window too: an end that came later could be a failing one.
    const sum = isObject(turn.sum) ? turn.sum.ended : null, last = own.reduce((n, e) => Math.max(n, Number(e.at) || 0), 0);
    if (typeof sum === "number" && last && sum > last) return no("changed");
    // Last: these say nothing about whose the words are.
    if (!exp.ok) return exp.why === "no_chat" ? no("experimental") : exp;
    if (exp.value.enabled !== true) return no(exp.value.enabled === false ? "experimental" : "unread");
    if (!ai.ok) return ai.why === "no_chat" ? no("off") : ai;
    const list: unknown = ai.value.features;
    if (!Array.isArray(list)) return no("unread");
    const isOn = (key: Action) => list.some((f) => isObject(f) && f.key === key && f.enabled === true);
    return { ok: true, value: { on: { explain: isOn("explain"), translate: isOn("translate") }, cwd: row.cwd } };
  }

  async function send(p: Proposal): Promise<Got<Reply>> {
    const { nodeId, chatId } = p.at;
    let got;
    try {
      got = await link.request({ nodeId, method: "POST", path: `/node/api/chat/${p.action}`,
        body: { session_id: chatId, text: p.text, context: p.around, ...(p.language ? { target: p.language.code } : {}) } });
    } catch (e) {
      const code = linkCode(e);
      return no(code === "not_sent" ? "offline" : code === "wrong_machine" || code === "not_paired" || code === "address" ? code : "uncertain");
    }
    const { status, body } = got;
    switch (status) {
      case 200: {
        if (!isObject(body) || typeof body.text !== "string") return no("unreadable");
        const words = plain(body.text).trim(), from = typeof body.from === "string" ? plain(body.from).trim() : "", cut = lengthOf(words) > MOST_REPLY;
        if (!words) return no("unreadable");
        return { ok: true, value: Object.freeze({ action: p.action, text: cut ? [...words].slice(0, MOST_REPLY).join("") : words, from: from.length <= 40 ? from : "", cut }) };
      }
      case 401: return no(isObject(body) && body.why === "unpaired" ? "removed" : "refused");
      case 403: return no("shut");
      case 404: return no("no_chat");
      case 409: return no("experimental");
      // The desktop's own word that its call ended in nothing. Any other 5xx can also be the node port's, which gave up waiting.
      case 502: return no(isObject(body) && /^Couldn't (?:explain|translate) that just now\.$/.test(String(body.error)) ? "failed" : "uncertain");
      default: return no(status >= 400 && status < 500 ? "not_taken" : "uncertain");
    }
  }

  return {
    async check(at, seen, answer) {
      if (seen.ask !== "yes") return no(seen.ask);
      if (!isId(at.chatId)) return no("no_chat");
      const age = ageOf(at.nodeId), parts = partsOf(blocksOf(answer.text)), got = await look(at, seen, answer);
      if (age !== ageOf(at.nodeId)) return no("late");
      if (!got.ok) return got;
      if (!parts.length) return no("empty");
      const ready: Ready = Object.freeze({ at: Object.freeze({ nodeId: at.nodeId, chatId: at.chatId }), parts: Object.freeze(parts), on: Object.freeze(got.value.on) });
      readies.set(ready, { age, seen, answer: { said: { ...answer.said }, text: answer.text }, cwd: got.value.cwd });
      return { ok: true, value: ready };
    },
    propose(ready, { action, part, range, around, language }) {
      const base = readies.get(ready), p = ready.parts[part];
      if (!base || base.age !== ageOf(ready.at.nodeId)) return no("late");
      if (!ready.on[action]) return no("off");
      if (!p || !isExact(p.text, range)) return no("empty");
      if (action === "translate" && (!language || !isLanguage(language.code))) return no("language");
      const text = p.text.slice(range.start, range.end);
      if (lengthOf(text) > MOST) return no("long");
      if (isOdd(text)) return no("odd");
      const made: Proposal = Object.freeze({ at: ready.at, action, text, around: around ? aroundOf(p.text, range, action) : "", language: action === "translate" && language ? Object.freeze({ ...language }) : null });
      proposals.set(made, base);
      return { ok: true, value: made };
    },
    async confirm(p) {
      const base = proposals.get(p), { nodeId } = p.at;
      if (!base || base.age !== ageOf(nodeId)) return no("late");
      if (going) return no("busy");
      proposals.delete(p);
      going = true;
      try {
        const now = await look(p.at, base.seen, base.answer);
        if (base.age !== ageOf(nodeId)) return no("late");
        if (!now.ok) return now;
        if (now.value.cwd !== base.cwd) return no("changed");
        if (!now.value.on[p.action]) return no("off");
        const got = await send(p);
        return base.age === ageOf(nodeId) ? got : no("late");
      } finally {
        going = false;
      }
    },
    pause() { away++; end(null); },
    forget(nodeId) { if (nodeId === null) all++; else ages.set(nodeId, (ages.get(nodeId) ?? 0) + 1); end(nodeId); },
    onEnd(f) { told.add(f); return () => { told.delete(f); }; },
  };
}
