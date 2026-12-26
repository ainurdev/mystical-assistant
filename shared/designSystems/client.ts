/**
 * A project's design system on one desktop: look, and take a link off its list.
 *
 * A chat is the way in: the desktop follows its folder to the repository's main checkout and answers for
 * that one, also when the chat works in a worktree, and says neither. So each look also reads where the
 * chat stands now, and an answer for a chat that moved, or that runs elsewhere, is dropped.
 *
 * Unlinking is the one change made from here, because its request names exactly what it changes: a link's
 * id is made of the checkout and the source, so it can't take another one off, or act in another checkout. That holds for a folder's link. An address has a
 * saved copy beside it that the id says nothing about, so such a link is left to the desktop (wire.ts mayUnlink).
 * Making, linking and importing aren't here. Those requests name a chat and not the checkout they write
 * into, and the desktop doesn't say which it was; the last two also take any path or address.
 *
 * Never asked: create, link, import, preview, `GET design/prompt` and anything that starts a turn.
 */
import { linkCode, problemOf, type Method, type NodeLink, type Problem, type RefusalWhy } from "../node/index.ts";
import { isChatId, isObject, line, mayReview, mayUnlink, readFound, type Found, type LinkRow } from "./wire.ts";

/** Which chat, and where the app last saw it. */
export interface Place { readonly chatId: string; readonly project: string; /** Null: the app doesn't know. */ readonly folder: string | null }
export interface Sheet { readonly nodeId: string; readonly place: Place & { readonly folder: string }; readonly found: Found }
export interface UnlinkReview { readonly sheet: Sheet; readonly link: LinkRow }

export type SystemProblem = Problem
  /** off: Experimental is off there. missing: the chat is gone, or the desktop is too old: it answers both alike. folder: the chat has no project folder. */
  | { kind: "unavailable"; why: "off" | "missing" | "folder"; message: string }
  /** The chat's work runs on another machine, which has the design system too. */
  | { kind: "elsewhere"; message: string }
  /** It isn't what was on screen any more. Nothing was sent. */
  | { kind: "changed"; what: "chat" | "link"; message: string; now: Sheet | null };
export type SystemResult<T> = { ok: true; value: T } | { ok: false; problem: SystemProblem };
/** `seen`: read back, and the link isn't there. Else the desktop said yes and couldn't be read, or still lists it. */
export interface Unlinked { seen: boolean; sheet: Sheet | null }

export interface DesignSystemsClient {
  readonly nodeId: string;
  /** Always asks the desktop, which looks through the project's files for it. */
  read(place: Place): Promise<SystemResult<Sheet>>;
  /** Null: that link isn't on this sheet, or it is one only the desktop takes off (mayUnlink). */
  review(sheet: Sheet, linkId: string): UnlinkReview | null;
  /** One tap, one write. A review can be confirmed once, also when nobody knows how that ended. */
  unlink(review: UnlinkReview, sure: { confirmed: true }): Promise<SystemResult<Unlinked>>;
}

const no = (problem: SystemProblem): { ok: false; problem: SystemProblem } => ({ ok: false, problem });

function refusal(status: number, body: unknown, write: boolean): SystemProblem {
  const b = isObject(body) ? body : {}, message = line(b.error, 200) || `HTTP ${status}`;
  if (status === 401) return { kind: "refused", why: (["unpaired", "network", "clock"] as RefusalWhy[]).find((w) => w === b.why) ?? "signature", message };
  if (status === 403) return { kind: "access", message };
  if (status === 404) return { kind: "unavailable", why: "missing", message };
  if (status === 409) return { kind: "unavailable", why: "off", message };
  if (status === 400 && /no project folder/i.test(message)) return { kind: "unavailable", why: "folder", message };
  if (status >= 400 && status < 500) return { kind: "invalid", message };
  return { kind: write ? "uncertain" : "desktop", message };
}
/** The stored row has `node` as JSON text of {id, …}, with an empty id for a chat that came back. */
function runsElsewhere(row: Record<string, unknown>): boolean {
  if (row.mirror || (typeof row.origin === "string" && row.origin.startsWith("mirror:"))) return true;
  let v = row.node;
  if (!v) return false;
  if (typeof v === "string") try { v = JSON.parse(v) as unknown; } catch { return true; }
  return !isObject(v) || !!v.id;
}

export function createDesignSystemsClient(link: NodeLink, nodeId: string): DesignSystemsClient {
  const reviews = new WeakSet<UnlinkReview>();
  let writing = false;

  async function ask(method: Method, path: string, body?: unknown, write = false): Promise<SystemResult<Record<string, unknown>>> {
    let got;
    try { got = await link.request({ nodeId, method, path, ...(body === undefined ? {} : { body }) }); } catch (e) {
      // Native's words can hold an address, so only its code is passed on.
      return no({ ...problemOf(e, write), message: linkCode(e) ?? "no answer" } as Problem);
    }
    if (got.status !== 200) return no(refusal(got.status, got.body, write));
    return isObject(got.body) ? { ok: true, value: got.body } : no({ kind: write ? "uncertain" : "desktop", message: "an answer this app can't read" });
  }

  /** Where the chat stands now. Of the page only these fields are looked at. */
  async function stands(want: Place): Promise<SystemResult<Sheet["place"]>> {
    const got = await ask("GET", `/node/api/sessions/${want.chatId}?tail=1`);
    if (!got.ok) return got;
    const row = got.value.session;
    if (!isObject(row) || row.id !== want.chatId || typeof row.project !== "string") return no({ kind: "desktop", message: "an answer this app can't read" });
    if (runsElsewhere(row)) return no({ kind: "elsewhere", message: "this chat's work runs on another machine" });
    if (typeof row.cwd !== "string" || !row.cwd) return no({ kind: "unavailable", why: "folder", message: "this chat has no folder" });
    if (row.project !== want.project || (want.folder !== null && row.cwd !== want.folder)) return no({ kind: "changed", what: "chat", message: "this chat works somewhere else now", now: null });
    return { ok: true, value: { chatId: want.chatId, project: row.project, folder: row.cwd } };
  }

  async function read(place: Place): Promise<SystemResult<Sheet>> {
    if (!isChatId(place.chatId)) return no({ kind: "invalid", message: "not a chat id" });
    const got = await ask("POST", "/node/api/chat/design-system", { session_id: place.chatId });
    // Off, not let in or not there: nothing more is asked. No folder can also mean that it runs elsewhere, which the chat's row says.
    if (!got.ok && !(got.problem.kind === "unavailable" && got.problem.why === "folder")) return got;
    // After the answer, so a chat that moved while the desktop looked is noticed.
    const at = await stands(place);
    if (!at.ok) return at;
    if (!got.ok) return got;
    const found = readFound(got.value);
    return found ? { ok: true, value: { nodeId, place: at.value, found } } : no({ kind: "desktop", message: "an answer this app can't read" });
  }

  return {
    nodeId, read,
    review(sheet, linkId) {
      const it = sheet.nodeId === nodeId ? sheet.found.links.find((l) => l.id === linkId) : undefined;
      if (!it || !mayUnlink(it)) return null;
      const made = Object.freeze({ sheet, link: it });
      reviews.add(made);
      return made;
    },
    async unlink(review, sure) {
      if (sure.confirmed !== true || !reviews.has(review)) return no({ kind: "invalid", message: "this was already sent or never reviewed: look again" });
      if (writing) return no({ kind: "conflict", message: "another change is on its way" });
      reviews.delete(review);
      writing = true;
      try {
        const { place } = review.sheet, me = await ask("GET", "/node/info");
        if (!me.ok) return me;
        if (me.value.id !== nodeId) return no({ kind: "wrong_machine", message: "another desktop answered" });
        if (!mayReview(me.value.level as never)) return no({ kind: "access", message: "this needs admin" });
        const now = await read(place);
        if (!now.ok) return now;
        const same = now.value.found.links.find((l) => l.id === review.link.id);
        if (same?.print !== review.link.print) return no({ kind: "changed", what: "link", message: "that link was changed or removed meanwhile", now: now.value });
        const got = await ask("POST", "/node/api/chat/design-system-unlink", { session_id: place.chatId, id: review.link.id }, true);
        if (!got.ok) {
          // Somebody there was quicker, in the moment since the look above.
          if (got.problem.kind === "unavailable" && /^no such link/i.test(got.problem.message)) return no({ kind: "changed", what: "link", message: "it was already gone", now: null });
          return got;
        }
        if (got.value.ok !== true) return no({ kind: "uncertain", message: "an answer this app can't read" });
        const back = await read(place), sheet = back.ok ? back.value : null;
        return { ok: true, value: { seen: !!sheet && !sheet.found.links.some((l) => l.id === review.link.id), sheet } };
      } finally {
        writing = false;
      }
    },
  };
}
