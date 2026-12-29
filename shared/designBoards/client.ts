/**
 * The board routes of one desktop, over the same `NodeLink` as shared/node. Each call goes out once.
 *
 * All of them are POST, the reads too. A comment has an id the phone makes, and putting the same id
 * twice leaves one comment, so only here is a person's second try harmless. A critique is the opposite:
 * each request for one can start a run (critique.ts). Not called: making and deleting boards, addresses
 * and the shared browser.
 */
import { problemOf, removedThere, type ErrorBody, type NodeLink, type Problem } from "../node/index.ts";
import { critiqueOf, type CritiqueAnswer } from "./critique.ts";
import { commentsOf, isBoardId, isChatId, isObject, line, listOf, readOf, type BoardRead, type Comment, type ListedBoard } from "./wire.ts";

export type BoardProblem =
  | Problem
  /** off: Experimental is off there. missing: the chat is gone, or the desktop is too old: it answers both alike. folder: the chat has no project folder. */
  | { kind: "unavailable"; why: "off" | "missing" | "folder"; message: string }
  /** The desktop has no such board, or no such version. */
  | { kind: "gone"; what: "board" | "version"; message: string }
  /** Stopped on this phone: nothing was sent. */
  | { kind: "not_done"; why: "left" | "busy" | "changed" | "elsewhere" | "unclear" | "doubt" | "too_long" | "full" | "files" | "store" | "folder" | "held" | "guard" | "mode" | "critique" | "place" | "unchecked"; message: string };
export type BoardResult<T> = { ok: true; value: T } | { ok: false; problem: BoardProblem };

export const no = (problem: BoardProblem): { ok: false; problem: BoardProblem } => ({ ok: false, problem });
export const stop = (why: Extract<BoardProblem, { kind: "not_done" }>["why"], message = "") => no({ kind: "not_done", why, message });
/** What this phone holds of the desktop's boards has to go. Silence isn't one of these. */
export const endsAccess = (p: BoardProblem): boolean =>
  p.kind === "access" || p.kind === "wrong_machine" || p.kind === "not_paired" || (p.kind === "unavailable" && p.why !== "folder") || (p.kind === "refused" && removedThere(p));

function refusal(status: number, body: unknown, write: boolean): BoardProblem {
  const b = (isObject(body) ? body : {}) as ErrorBody, message = line(b.error, 200) || `HTTP ${status}`;
  if (status === 401) return { kind: "refused", why: (["unpaired", "network", "clock"] as const).find((w) => w === b.why) ?? "signature", message };
  if (status === 403) return { kind: "access", message };
  if (status === 404 && /^no such (board|version)/i.test(message)) return { kind: "gone", what: /version/i.test(message) ? "version" : "board", message };
  if (status === 404) return { kind: "unavailable", why: "missing", message };
  if (status === 409) return { kind: "unavailable", why: "off", message };
  if (status === 400 && /no project folder/i.test(message)) return { kind: "unavailable", why: "folder", message };
  if (status >= 400 && status < 500) return { kind: "invalid", message };
  return { kind: write ? "uncertain" : "desktop", message };
}

export interface BoardsClient {
  list(chatId: string): Promise<BoardResult<ListedBoard[]>>;
  /**
   * `page` left out: the first one. `have`: the hash held, so its HTML isn't sent again.
   * On the desktop a look also keeps a version when the page's file is new.
   */
  read(chatId: string, board: string, page?: string, have?: string): Promise<BoardResult<BoardRead>>;
  version(chatId: string, board: string, page: string, version: number): Promise<BoardResult<string>>;
  /** Adds the comment, or replaces the one with its id. All comments of the board come back. */
  put(chatId: string, board: string, comment: Record<string, unknown>): Promise<BoardResult<Comment[]>>;
  drop(chatId: string, board: string, id: string): Promise<BoardResult<Comment[]>>;
  /** Marks them "sent". It delivers nothing. */
  mark(chatId: string, board: string, ids: string[]): Promise<BoardResult<Comment[]>>;
  /** May start a run that uses tokens, also without `fresh`. Only after a person confirmed this very request. */
  critique(chatId: string, board: string, page: string, fresh: boolean): Promise<BoardResult<CritiqueAnswer>>;
}

export function createBoardsClient(link: NodeLink, nodeId: string): BoardsClient {
  async function ask<T>(sub: string, write: boolean, chatId: string, body: Record<string, unknown>, take: (b: Record<string, unknown>) => T | null): Promise<BoardResult<T>> {
    if (!isChatId(chatId)) return no({ kind: "invalid", message: "not a chat id" });
    if ("board" in body && !isBoardId(body.board)) return no({ kind: "gone", what: "board", message: "not a board id" });
    let got;
    try {
      got = await link.request({ nodeId, method: "POST", path: `/node/api/chat/${sub}`, body: { session_id: chatId, ...body } });
    } catch (e) {
      return no(problemOf(e, write));
    }
    if (got.status !== 200) return no(refusal(got.status, got.body, write));
    const value = isObject(got.body) ? take(got.body) : null;
    return value === null ? no({ kind: write ? "uncertain" : "desktop", message: "an answer this app can't read" }) : { ok: true, value };
  }
  const comments = (chatId: string, board: string, what: Record<string, unknown>) => ask("design-comments", true, chatId, { board, ...what }, (b) => commentsOf(b.comments));
  return {
    list: (chatId) => ask("design-boards", false, chatId, {}, listOf),
    // An answer about another board or page isn't this one's. A page that isn't there any more is named "".
    read: (chatId, board, page, have) => ask("design", false, chatId, { board, ...(page ? { page } : {}), ...(have ? { have } : {}) }, (b) => { const r = readOf(b); return r?.board.id === board && (!page || !r.page || r.page === page) ? r : null; }),
    version: (chatId, board, page, version) => ask("design-version", false, chatId, { board, page, version }, (b) => (typeof b.html === "string" ? b.html : null)),
    put: (chatId, board, comment) => comments(chatId, board, { put: comment }),
    drop: (chatId, board, id) => comments(chatId, board, { drop: id }),
    mark: (chatId, board, ids) => comments(chatId, board, { sent: ids }),
    critique: (chatId, board, page, fresh) => ask("design-critique", true, chatId, { board, page, fresh }, critiqueOf),
  };
}
