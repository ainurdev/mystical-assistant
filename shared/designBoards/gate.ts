/**
 * The last look at a feedback message, where it leaves the phone.
 *
 * A review reads for a while, the warning is written, and then the app's own client and the link that
 * keeps chats in their folders (shared/projects/pins.ts) read once more. In all that time a hold can
 * begin, a file can be staged, or the app can leave the front. So the book hands in a slip for each
 * message, and this link, which has to stand under all the others, lets the message through once, and only
 * if it is exactly the reviewed one and the guard still agrees at that moment. Nothing waits in between.
 *
 * A new turn has to carry the reviewed permission mode, for itself alone (`pick_once`), and that desktop's own word for the
 * turn, settings and pages that were reviewed (`only_if`): it runs only if they still are so. It goes by `send`, held to the reviewed place (shared/node/target.ts), and never by `run`. A steer and an answer take no mode there.
 *
 * Everything else passes as it came, also words a person copied out of a chat with an old reference.
 */
import type { Condition, NodeLink, SendTarget } from "../node/index.ts";
import { isObject } from "./wire.ts";

export type GuardWhy = "held" | "files" | "guard";
/**
 * Asked at the review, after its reads, after the warning is stored, and as the message leaves.
 * Both answer at once. A promise, a throw, or anything of another shape stops the message.
 */
export interface SendGuard {
  /** Why nothing may leave for this chat now, a hold on all of its desktop included. Null: nothing is in the way. Say something while that isn't known yet. */
  blocked(nodeId: string, chatId: string): string | null;
  /** The chat's composer. The app's client puts its files on whatever is sent next, an answer too, and a review can't show them. */
  tray(nodeId: string, chatId: string): { files: readonly unknown[]; busy: unknown; doubt: string | null };
}
/** Null: it may leave. */
export function askGuard(g: SendGuard, nodeId: string, chatId: string): { why: GuardWhy; message: string } | null {
  const off = { why: "guard", message: "" } as const;
  try {
    const held: unknown = g.blocked(nodeId, chatId);
    if (typeof held === "string") return { why: "held", message: held };
    if (held !== null) return off;
    const t: unknown = g.tray(nodeId, chatId);
    if (!isObject(t) || !Array.isArray(t.files) || !("busy" in t) || !(t.doubt === null || typeof t.doubt === "string")) return off;
    return t.files.length || t.busy || t.doubt !== null ? { why: "files", message: "" } : null;
  } catch { return off; }
}

export interface Slip {
  nodeId: string; chatId: string; ref: string; text: string;
  way: { k: "turn"; mode: string; target: SendTarget; onlyIf: Condition } | { k: "steer"; jobId: string } | { k: "answer"; jobId: string; requestId: string };
  /** Asked as it leaves. */
  may(): { why: string; message: string } | null;
  /** What became of it. `off`: it was stopped here, so the desktop never saw it. */
  used: boolean;
  off: { why: string; message: string } | null;
}
export interface FeedbackGate {
  /** The phone's link with the gate in it. Everything else goes over this one. */
  link: NodeLink;
  /** How many requests to that desktop came by: how the book sees that the app's client does go through here. */
  passed(nodeId: string): number;
  hand(slip: Slip): () => void;
}

const TURN = new Set(["session_id", "target", "prompt", "permission_mode", "pick_once", "only_if", "force"]);
const LAST = /\(Feedback reference ([A-Za-z0-9_-]{8,64})\)\s*$/;
/** The words of a request that can carry a message, by its route. */
function wordsOf(path: string, body: Record<string, unknown>): { k: "turn" | "steer" | "answer"; jobId: string; text: string } | null {
  const sub = path.split("?", 1)[0]!.replace(/^\/node\/api\//, ""), run = /^run\/([^/]+)\/(steer|respond)$/.exec(sub);
  // Both, so that a reviewed one that comes by `run`, which no place holds, stops here.
  if (sub === "run" || sub === "send") return { k: "turn", jobId: "", text: String(body.prompt ?? "") };
  if (run?.[2] === "steer") return { k: "steer", jobId: run[1]!, text: String(body.text ?? "") };
  if (run) return { k: "answer", jobId: run[1]!, text: Array.isArray(body.answers) ? body.answers.map((a) => (isObject(a) ? String(a.notes ?? "") : "")).find((t) => LAST.test(t)) ?? "" : "" };
  // No review sends through the queue. If something put one there, it stops here.
  return sub.startsWith("queue/") ? { k: "turn", jobId: "", text: String(body.text ?? body.prompt ?? "") } : null;
}

export function feedbackGate(link: NodeLink): FeedbackGate {
  const slips = new Map<string, Slip>(), counts = new Map<string, number>();
  const request: NodeLink["request"] = (req) => {
    counts.set(req.nodeId, (counts.get(req.nodeId) ?? 0) + 1);
    const body = req.method === "POST" && isObject(req.body) ? req.body : null, said = body && wordsOf(req.path, body), slip = said ? slips.get(LAST.exec(said.text)?.[1] ?? "") : undefined;
    if (!body || !said || !slip) return link.request(req);
    const { way } = slip, held = /\/api\/send(?:\?|$)/.test(req.path);
    const files = Array.isArray(body.images) ? body.images.length > 0 : body.images !== undefined;
    const same = !slip.used && req.nodeId === slip.nodeId && said.k === way.k && said.text.trim() === slip.text
      && (way.k === "turn" ? held && JSON.stringify(body.target) === JSON.stringify(way.target) && body.session_id === slip.chatId && body.pick_once === true && body.permission_mode === way.mode && JSON.stringify(body.only_if) === JSON.stringify(way.onlyIf) && Object.keys(body).every((k) => TURN.has(k))
        : said.jobId === way.jobId && (way.k === "steer" || body.request_id === way.requestId));
    // Order: a file or another request is wrong whatever the guard says.
    const off = files ? { why: "files", message: "" } : same ? slip.may() : { why: "guard", message: "" };
    if (off) {
      if (!slip.used) slip.off = off;
      return Promise.resolve({ status: 410, body: { error: off.message || "Stopped on this phone. Nothing was sent." } });
    }
    slip.used = true;
    return link.request(req);
  };
  // Native's object can be of any kind, so what else it has is read off it each time.
  const read = (key: PropertyKey): unknown => {
    if (key === "request") return request;
    const v: unknown = Reflect.get(link, key);
    return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(link) : v;
  };
  return {
    link: new Proxy({} as NodeLink, {
      get: (_t, key) => read(key),
      has: (_t, key) => Reflect.has(link, key),
      ownKeys: () => [...new Set([...Reflect.ownKeys(link), "request"])],
      getOwnPropertyDescriptor: (_t, key) => (key === "request" || Reflect.getOwnPropertyDescriptor(link, key) ? { value: read(key), enumerable: true, configurable: true } : undefined),
    }),
    passed: (nodeId) => counts.get(nodeId) ?? 0,
    hand(slip) { slips.set(slip.ref, slip); return () => { if (slips.get(slip.ref) === slip) slips.delete(slip.ref); }; },
  };
}
