/** Kept views on one desktop, over the same `NodeLink` as shared/node. Every call goes out once. */
import { problemOf, removedThere, type ErrorBody, type Level, type NodeLink, type Problem, type RefusalWhy } from "../node/index.ts";
import { clean, isObject } from "./read.ts";
import type { DiffMode, DrawnWire, KeptWire } from "./wire.ts";

export type ViewsProblem =
  | Problem
  /** `off`: Experimental is off there. `missing`: an older desktop, or the chat is gone: it answers the same to both. */
  | { kind: "unavailable"; why: "off" | "missing"; message: string }
  /** Nothing was sent, or nothing came of it: see `why`. */
  | { kind: "not_done"; why: "busy" | "changed" | "gone" | "not_listed" | "full" | "left" | "look"; message: string };
export type ViewsResult<T> = { ok: true; value: T } | { ok: false; problem: ViewsProblem };

export interface ViewsClient {
  /** Which machine answers and what this phone may do there, now. */
  level(): Promise<ViewsResult<Level>>;
  kept(chatId: string): Promise<ViewsResult<KeptWire[]>>;
  drawn(chatId: string): Promise<ViewsResult<DrawnWire[]>>;
  keep(chatId: string, view: Record<string, unknown>): Promise<ViewsResult<string>>;
  remove(chatId: string, id: string): Promise<ViewsResult<true>>;
  diffMode(): Promise<ViewsResult<DiffMode>>;
}

export const no = (problem: ViewsProblem): { ok: false; problem: ViewsProblem } => ({ ok: false, problem });
export const notDone = (why: Extract<ViewsProblem, { kind: "not_done" }>["why"], message = ""): { ok: false; problem: ViewsProblem } => no({ kind: "not_done", why, message });
/** What this phone holds of that desktop has to go: it may not read it now, or it isn't that desktop. Silence isn't one of these. */
export const endsAccess = (p: ViewsProblem): boolean =>
  p.kind === "access" || p.kind === "wrong_machine" || p.kind === "not_paired" || (p.kind === "refused" && removedThere(p));
export const isId = (s: string): boolean => /^[A-Za-z0-9_-]{1,64}$/.test(s);

function refusal(status: number, body: unknown, write: boolean): ViewsProblem {
  const b = (isObject(body) ? body : {}) as ErrorBody, message = clean(b.error, 200) || `HTTP ${status}`;
  if (status === 401) return { kind: "refused", why: (["unpaired", "network", "clock"] as const).find((w) => w === b.why) ?? ("signature" satisfies RefusalWhy), message };
  if (status === 403) return { kind: "access", message };
  if (status === 404) return { kind: "unavailable", why: "missing", message };
  if (status === 409) return { kind: "unavailable", why: "off", message };
  if (status >= 400 && status < 500) return { kind: "invalid", message };
  return { kind: write ? "uncertain" : "desktop", message };
}

export function createViewsClient(link: NodeLink, nodeId: string): ViewsClient {
  async function ask(method: "GET" | "POST", path: string, write: boolean, body?: object): Promise<ViewsResult<Record<string, unknown>>> {
    let got;
    try {
      got = await link.request({ nodeId, method, path, ...(body ? { body } : {}) });
    } catch (e) {
      return no(problemOf(e, write));
    }
    if (got.status !== 200) return no(refusal(got.status, got.body, write));
    return isObject(got.body) ? { ok: true, value: got.body } : unread(write);
  }
  const unread = (write = false) => no({ kind: write ? "uncertain" : "desktop", message: "an answer this app can't read" });
  const noChat = () => no({ kind: "invalid", message: "not a chat id" });
  const rows = (x: unknown): Record<string, unknown>[] => (Array.isArray(x) ? x.filter(isObject) : []);

  return {
    async level() {
      const got = await ask("GET", "/node/info", false);
      if (!got.ok) return got;
      const { id, level } = got.value;
      if (id !== nodeId) return no({ kind: "wrong_machine", message: "another desktop answered" });
      return level === "run" || level === "work" || level === "admin" ? { ok: true, value: level } : unread();
    },
    async kept(chatId) {
      if (!isId(chatId)) return noChat();
      const got = await ask("GET", `/node/api/saved-views?session=${chatId}`, false);
      if (!got.ok) return got;
      if (!Array.isArray(got.value.views)) return unread();
      return { ok: true, value: rows(got.value.views).flatMap((v): KeptWire[] => (typeof v.id === "string" && v.id && isObject(v.view)
        ? [{ id: v.id, view: v.view, ...(typeof v.session === "string" ? { session: v.session, chat: typeof v.chat === "string" ? clean(v.chat, 200) : null } : {}) }] : [])) };
    },
    async drawn(chatId) {
      if (!isId(chatId)) return noChat();
      const got = await ask("POST", "/node/api/chat/views", false, { session_id: chatId });
      if (!got.ok) return got;
      if (!Array.isArray(got.value.views)) return unread();
      return { ok: true, value: rows(got.value.views).flatMap((v): DrawnWire[] => (typeof v.seq === "number" && isObject(v.view)
        ? [{ seq: v.seq, turn: String(v.turn ?? ""), at: typeof v.at === "number" ? v.at : 0, view: v.view, saved: typeof v.saved === "string" ? v.saved : "" }] : [])) };
    },
    async keep(chatId, view) {
      if (!isId(chatId)) return noChat();
      const got = await ask("POST", "/node/api/chat/view-save", true, { session_id: chatId, view });
      if (!got.ok) return got;
      return got.value.ok === true && typeof got.value.id === "string" ? { ok: true, value: got.value.id } : unread(true);
    },
    async remove(chatId, id) {
      if (!isId(chatId)) return noChat();
      const got = await ask("POST", "/node/api/saved-views/delete", true, { session_id: chatId, id });
      if (!got.ok) return got;
      return got.value.ok === true ? { ok: true, value: true } : unread(true);
    },
    async diffMode() {
      const got = await ask("GET", "/node/api/view-prefs", false);
      if (!got.ok) return got;
      const m = got.value.diff_mode;
      return m === "unified" || m === "split" || m === "code" ? { ok: true, value: m } : unread();
    },
  };
}
