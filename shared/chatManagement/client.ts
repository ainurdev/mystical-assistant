/**
 * Renaming one desktop's chats, putting them away, and getting them back.
 *
 * What the desktop does at 89bc66d1, and what this file does about it:
 *  - `lifecycle` takes a chat out of every list, tagged done, abandoned or backlog, and null puts it
 *    back. It is a tag, not a state of the work: no turn stops, no file or worktree goes, and only
 *    that chat changes. `archive` does the same but also hides the chat's helpers, and nothing puts
 *    those back. So this app sends `lifecycle` only, for "archive" too;
 *  - it asks nothing first. What would later wake a hidden chat (a wait, a check's result, a chat it
 *    spun off, its queue) is dropped or goes on unseen, without a word. So each of those is read
 *    first, and a chat that has one, or for which one couldn't be read, stays where it is;
 *  - `retitle` without a title asks a model for one. An empty title never leaves here. It cuts at 80
 *    characters, and overwrites whatever name is there by then;
 *  - neither route compares anything. A review is read again right before the one request, and one
 *    that no longer matches is "stale". What starts between that read and the request can't be seen:
 *    the chat is read once more after it, and `startedMeanwhile` says so. Nothing is stopped by it.
 *
 * A write leaves once, for one confirmed review. When its answer is lost the chat is read, never
 * written again: `done` when it shows the change, else `unsure`, and a person decides.
 */
import { problemOf, type Chat, type ChatPage, type DesktopClient, type ErrorBody, type Method, type NodeLink, type Problem, type RefusalWhy } from "../node/index.ts";
import type { Lifecycle, ManagedRow, StatusRow } from "./wire.ts";

export type HideTag = Exclude<Lifecycle, "backlog">;
export type ChatAction = { do: "rename"; title: string } | { do: "hide"; as: HideTag } | { do: "restore" };

export type BlockWhy =
  | "other_machine"  // a copy, a teammate's, or one whose turns run elsewhere
  | "belongs"        // to a Butler, a set of parts, a job or a parent chat: that one looks after it
  | "busy"           // a turn, a card, a wait or a goal
  | "queue" | "dependent" | "automation" | "phone"
  | "unconfirmed";   // it couldn't be read for certain
export interface Block { why: BlockWhy; message: string }
export type ManageProblem =
  | Problem
  /** That desktop doesn't have this. Trying again won't help. */
  | { kind: "unavailable"; message: string }
  /** What was reviewed isn't what is there now. Nothing was sent. */
  | { kind: "stale"; message: string }
  /** The chat stays as it is. Nothing was sent. */
  | { kind: "blocked"; blocks: Block[] };
export type ManageResult<T> = { ok: true; value: T } | { ok: false; problem: ManageProblem };

/** One chat on one desktop, as last read. Its id means nothing without `nodeId`. */
export interface ManagedChat {
  nodeId: string; chatId: string;
  title: string;
  /** The project's key there, and its name. */
  project: string; projectName: string;
  /** Out of the lists. `tag` says why: a Lifecycle, or a newer desktop's word. Null: that desktop didn't say. */
  hidden: boolean; tag: string | null;
  updated: number;
  /** Lives on a third machine: to look at only. */
  copy: boolean;
}
/** What a person has to see before the yes. */
export interface ChatReview {
  desktop: string;
  chat: ManagedChat;
  action: ChatAction;
  /** The one thing that changes, and where it shows. */
  scope: string;
  /** What stays, and what to know. */
  notes: string[];
}
export type ManageOutcome =
  /** `read`: the answer was lost, and the chat shows the change. */
  | { state: "done"; chat: ManagedChat; read: boolean; startedMeanwhile: boolean }
  /** Nobody knows whether it was done, or still will be. `seen`: the chat as read after it. It was not sent again. */
  | { state: "unsure"; seen: ManagedChat | null };

/** What only this phone knows of a chat. */
export interface LocalChat {
  /** Something of this chat is on its way to the desktop. */
  sending: boolean;
  /** A message, answer or attached file whose reply was lost. */
  unsure: boolean;
  /** Unsent words or attached files. They stay. */
  draft: boolean;
}

export interface ChatManager {
  readonly nodeId: string;
  /** One chat as it is now. Needs work. */
  look(chatId: string): Promise<ManageResult<{ chat: ManagedChat; desktop: string; canManage: boolean }>>;
  /** The chats that are out of the lists, newest first. Needs admin. */
  hidden(): Promise<ManageResult<{ desktop: string; chats: ManagedChat[] }>>;
  /** Only reads. Needs admin. */
  review(chatId: string, action: ChatAction): Promise<ManageResult<ChatReview>>;
  /** Sends once, for one review that a person said yes to. A review is good for one call. */
  confirm(review: ChatReview, sure: { confirmed: true }): Promise<ManageResult<ManageOutcome>>;
  /** The app left the screen: every review from before is stale. A request already out is still told about. */
  suspend(): void;
  /** The pairing ended: nothing is sent and no answer counts from here on. */
  close(): void;
}
export interface ManagerOptions {
  link: NodeLink;
  desktop: DesktopClient;
  /** This phone's id there. */
  deviceId(): Promise<string>;
  local(chatId: string): Promise<LocalChat> | LocalChat;
}

export const TITLE_MAX = 80;
/** A name as the desktop will keep it. */
export const cleanTitle = (s: string): string => s.replace(/[\s\u0000-\u001f\u007f]+/g, " ").trim();
/** Why a name won't do, or null. */
export function badTitle(given: string): string | null {
  const t = cleanTitle(given), letters = [...t];
  if (!t) return "Give the chat a name.";
  if (letters.length > TITLE_MAX) return `Use at most ${TITLE_MAX} characters. This has ${letters.length}.`;
  return letters.some((c) => /^[\ud800-\udfff]$/.test(c)) ? "That name has a character that can't be sent." : null;
}

type Obj = Record<string, unknown>;
const isObject = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);
const isId = (s: string): boolean => /^[A-Za-z0-9_-]{1,64}$/.test(s);
const no = (problem: ManageProblem): { ok: false; problem: ManageProblem } => ({ ok: false, problem });
const bad = (message: string) => no({ kind: "invalid", message });
const stale = (message: string) => no({ kind: "stale", message });
const lastOf = (key: string): string => key.split("/").filter(Boolean).pop() ?? key;
const DAY = 86_400;
/** Statuses of a chat with nothing going on or coming. Any other word, a new one too, counts as busy. */
const QUIET = new Set(["idle", "asking"]);
/** How many busy chats outside the list are looked at one by one. More than that counts as unread. */
const MOST_LOOKS = 12;
/** The chat a stored row was spun off from. There it is JSON in a string, in a list an object. */
function spunFrom(c: ManagedRow): string | undefined {
  try {
    const x: unknown = typeof c.spun_from === "string" ? JSON.parse(c.spun_from) : c.spun_from;
    return isObject(x) && typeof x.session === "string" ? x.session : undefined;
  } catch { return undefined; }
}

function refusal(status: number, body: unknown, write: boolean): ManageProblem {
  const b = (isObject(body) ? body : {}) as ErrorBody, message = b.error || `HTTP ${status}`;
  if (status === 401) return { kind: "refused", why: (["unpaired", "network", "clock"] as const).find((w) => w === b.why) ?? ("signature" satisfies RefusalWhy), message };
  if (status === 403) return { kind: "access", message };
  if (status === 404) return { kind: "not_found", message };
  if (status === 409) return { kind: "conflict", message };
  if (status >= 400 && status < 500) return { kind: "invalid", message };
  return { kind: write ? "uncertain" : "desktop", message };
}

/** Everything a review is made of. `mark`: what may not differ between the review and the yes. */
interface Facts { review: ChatReview; mark: string; lastTurn: string }

export function createChatManager({ link, desktop, deviceId, local }: ManagerOptions): ChatManager {
  const { nodeId } = desktop;
  const kept = new WeakMap<ChatReview, { era: number; mark: string; lastTurn: string }>();
  const sending = new Set<string>();
  let era = 0, closed = false;
  const ended = () => stale("This phone's pairing with that desktop ended. Nothing more was sent.");

  async function ask<T>(method: Method, sub: string, check: (b: Obj) => boolean, body?: unknown): Promise<ManageResult<T>> {
    const write = method === "POST";
    let got;
    try {
      got = await link.request({ nodeId, method, path: `/node/api/${sub}`, ...(body === undefined ? {} : { body }) });
    } catch (e) {
      return no(problemOf(e, write));
    }
    if (got.status !== 200) return no(refusal(got.status, got.body, write));
    if (!isObject(got.body) || !check(got.body)) return no({ kind: write ? "uncertain" : "desktop", message: "an answer this app can't read" });
    return { ok: true, value: got.body as T };
  }

  const asChat = (c: ManagedRow, names: Record<string, string> = {}): ManagedChat => ({
    nodeId, chatId: c.id, title: c.title || "Untitled", project: c.project, projectName: names[c.project] || lastOf(c.project),
    hidden: !!c.archived, tag: c.lifecycle || null, updated: c.updated,
    copy: !!c.mirror || (c.origin ?? "").startsWith("mirror:"),
  });
  /** The desktop itself, and that this phone may manage chats there, asked now. */
  async function admitted(): Promise<ManageResult<string>> {
    const got = await desktop.connect();
    if (closed) return ended();
    if (!got.ok) return got;
    return got.value.info.level === "admin" ? { ok: true, value: got.value.info.name } : no({ kind: "access", message: "managing chats needs full access" });
  }
  /** A name is a nicety: without the list the project's key says which it is. */
  const namesOf = async () => { const p = await desktop.projects(); return p.ok ? p.value.names ?? {} : {}; };
  const turnMark = (p: ChatPage) => { const t = p.turns.at(-1); return t ? `${t.id} ${t.status}` : ""; };

  /** Why nothing here may be changed for this chat, whatever it is doing. */
  function notOurs(c: ManagedRow, action: ChatAction): Block[] {
    const origin = c.origin ?? "", out: Block[] = [];
    if (asChat(c).copy) out.push({ why: "other_machine", message: "This is a copy of a chat on another machine. A change here would be undone by the next copy. Change it on that machine." });
    else if (/^(team|device-run):/.test(origin)) out.push({ why: "other_machine", message: "This chat is a teammate's work. Look after it on the desktop." });
    if (action.do === "rename") return out;
    if (c.butler) out.push({ why: "belongs", message: action.do === "hide"
      ? "This chat is a Butler. Archived, it no longer hears from its tasks and starts none. Step it down on the desktop first."
      : "This chat is a Butler. Back in the lists it can start the tasks that wait for it. Reopen it on the desktop." });
    return out;
  }

  /** What would go on unseen, or be lost, if this chat were hidden now. */
  async function holds(c: ManagedRow, page: ChatPage): Promise<Block[]> {
    const id = c.id, out: Block[] = [], block = (why: BlockWhy, message: string) => { out.push({ why, message }); };
    const unread = (what: string) => block("unconfirmed", `${what} couldn't be read, so it isn't known what archiving this chat would cut off.`);
    if (c.parent_session) block("belongs", "This chat is a helper of another chat. Look after it there.");
    if (c.node) block("other_machine", "This chat's turns run on another machine, and what they do there can't be checked from here.");
    if (/^node:/.test(c.origin ?? "") && c.origin !== `node:${await deviceId()}`) block("other_machine", "Another of your devices started this chat and may be showing it. Archive it on that device or on the desktop.");

    const [list, running, queue, autos, mine] = await Promise.all([
      desktop.chats(), desktop.running(), desktop.controls.queue(c),
      ask<{ automations: { name?: string; enabled?: boolean; session_id?: string; running?: boolean }[] }>("GET", "automations", (b) => Array.isArray(b.automations)),
      (async () => local(id))().catch(() => null),
    ]);

    const rows = list.ok && !list.value.stale ? (list.value.sessions as ManagedRow[]) : null, row = rows?.find((r) => r.id === id);
    if (!list.ok) unread("The desktop's list of chats");
    else if (!rows) block("unconfirmed", "The desktop is still building its list of chats. Try again in a moment.");
    else if (!row) block("unconfirmed", "The desktop doesn't list this chat, so what belongs to it can't be checked. It leaves out chats of more than 30 days ago. Archive it on the desktop.");

    if (row?.ticket_of || row?.tickets) block("belongs", "This chat is part of work split over several chats. Finish or stop that on the desktop first.");
    if (row?.job) block("belongs", "This chat works for a job on the board. Finish that on the desktop first.");
    if (row?.goal && row.goal.state !== "complete") block("busy", "This chat has a goal that isn't reached yet. Clear it on the desktop first.");
    if (row?.butler_of) {
      const butler = row.butler_of.butler ?? "";
      const board = isId(butler) ? await ask<{ tasks: { session?: string; state?: string }[] }>("GET", `butler?session=${butler}`, (b) => Array.isArray(b.tasks)) : null;
      const task = board?.ok ? board.value.tasks.filter((t) => t.session === id) : [];
      if (!task.length) unread("The Butler's board");
      else if (task.some((t) => !["done", "failed", "cancelled"].includes(t.state ?? ""))) block("belongs", "This chat does a task for a Butler, and that task isn't over. Close it on the Butler's board first.");
    }

    let asks = false;
    if (!running.ok || !Array.isArray(running.value.awaiting)) unread("What the desktop is busy with");
    else {
      const status = running.value.status as Record<string, StatusRow>, own = status[id];
      asks = own?.state === "asking";
      const live = running.value.jobs.some((j) => j.session_id === id) || running.value.awaiting.some((a) => a.session_id === id) || page.turns.some((t) => t.status === "running");
      if (own?.state === "awaiting" || running.value.awaiting.some((a) => a.session_id === id)) block("busy", "The agent waits for your answer in this chat. Answer it first.");
      else if (own?.state === "live") block("busy", "This chat is open in an editor or a terminal. Close it there first.");
      else if (own?.state === "parked" || own?.state === "credits") block("busy", "This chat's turn is paused and still has to go on.");
      else if (own?.state === "waiting") block("busy", "This chat is waiting for something and goes on by itself after that. Archived, it wouldn't.");
      else if (live || (own && !QUIET.has(own.state))) block("busy", "The agent is working in this chat. Wait until it is done, or stop it first.");
      if (Object.entries(status).some(([other, s]) => other !== id && s.on === id)) block("dependent", "Another chat waits for this one, and archiving it ends that wait.");
      const spun = rows?.filter((r) => spunFrom(r) === id && status[r.id] && !QUIET.has(status[r.id]!.state)) ?? [];
      if (spun.length) block("dependent", `${spun.length === 1 ? "A chat" : `${spun.length} chats`} started from this one still ${spun.length === 1 ? "works" : "work"}. This chat wouldn't hear when that is done.`);
      // The list leaves out helpers, archived chats and old ones. A busy one of those may be this chat's: its own row says so.
      const known = new Set(rows?.map((r) => r.id)), others = rows ? Object.keys(status).filter((x) => x !== id && !known.has(x) && !QUIET.has(status[x]!.state)) : [];
      const looked = others.length > MOST_LOOKS ? null : await Promise.all(others.map((x) => desktop.chat(x, { tail: 1 })));
      if (!looked || looked.some((p) => !p.ok)) unread("A busy chat that the desktop's list leaves out");
      else if (looked.some((p) => { const r = p.ok ? (p.value.session as ManagedRow) : null; return r && (r.parent_session === id || spunFrom(r) === id); })) block("dependent", "A helper or another chat started from this one still works. This chat wouldn't hear when that is done.");
    }

    if (!queue.ok) unread("This chat's queue");
    else {
      const n = queue.value.items.filter((it) => it.status === "queued" || it.status === "running").length;
      if (n) block("queue", `${n === 1 ? "1 message is" : `${n} messages are`} in this chat's queue${queue.value.paused ? ", which is paused" : ""}. Send or remove ${n === 1 ? "it" : "them"} first.`);
    }

    // 409 is the Experimental switch: with that off no automation runs.
    if (!autos.ok) { if (autos.problem.kind !== "conflict") unread("The desktop's automations"); }
    else {
      const uses = autos.value.automations.filter((a) => a.session_id === id && (a.enabled || a.running));
      if (uses.length) block("automation", `The automation “${uses[0]!.name ?? "without a name"}” runs in this chat and would go on out of sight. Turn it off first.`);
    }

    // No route tells of a wait for a time, a PR, a CI run or a port, or of a check that still runs. What the turns called does.
    // Such a wait lasts a day at most, by the desktop's clock, and ends with the next turn, whoever starts it.
    const since = page.now - DAY - 3600, last = page.turns.at(-1)?.id;
    const calls = (page.events as { type: string; turn_id: string; at: number; name?: unknown; summary?: unknown }[]).filter((e) => e.type === "tool").map((e) => ({ late: e.at <= since, turn: e.turn_id, tool: String(e.name), of: String(e.summary) }));
    // Called by its own name, or through call_tool, whose summary names it.
    const called = (x: { tool: string; of: string }, name: string) => x.tool.includes(name) || (x.tool.endsWith("call_tool") && x.of.includes(name));
    // A chat that also ended on a question is "asking" there, whatever else it waits for: then its call is all there is, however old.
    if (calls.some((x) => x.turn === last && ((called(x, "wait_for") && !x.late) || (asks && (called(x, "wait_for") || called(x, "WaitForSession")))))) block("unconfirmed", "This chat's last turn may have ended to wait for something, such as a time or a pull request's checks. Archived, it would never go on.");
    const verdicts = new Set(page.events.filter((e) => e.type === "checks").map((e) => String((e as { id?: unknown }).id ?? e.seq))).size;
    if (calls.filter((x) => !x.late && called(x, "run_checks")).length > verdicts) block("unconfirmed", "Checks this chat started may still be running, and it wouldn't get their result.");

    if (!mine) block("phone", "This phone couldn't read what it keeps for this chat.");
    else if (mine.sending) block("phone", "This phone is still reading a file for this chat, or sending something to it.");
    else if (mine.unsure) block("phone", "A message or file from this phone may or may not have arrived in this chat. Settle that first.");
    return out;
  }

  async function read(chatId: string, action: ChatAction): Promise<ManageResult<Facts>> {
    if (closed) return ended();
    if (!isId(chatId)) return bad("not a chat id");
    const who = await admitted();
    if (!who.ok) return who;
    // A few turns: a check outlives the turn that started it.
    const [page, names] = await Promise.all([desktop.chat(chatId, { tail: 10 }), namesOf()]);
    if (closed) return ended();
    if (!page.ok) return page;
    const c = page.value.session as ManagedRow, name = who.value;
    if (c.id !== chatId) return no({ kind: "desktop", message: "it answered with another chat" });
    const chat = asChat(c, names), at = `on ${name}`;
    let scope: string, notes: string[], blocks = notOurs(c, action);
    if (action.do === "rename") {
      const title = cleanTitle(action.title), why = badTitle(title);
      if (why) return bad(why);
      if (title === c.title) return bad("That is its name already.");
      action = { do: "rename", title };
      scope = `The name of this chat ${at}, wherever that desktop shows it.`;
      notes = ["The desktop stops naming this chat by itself.", "Its messages, its branch and any running turn aren't touched."];
    } else if (action.do === "hide") {
      if (chat.hidden) return stale("This chat is archived already. Look at it again.");
      if (!blocks.length) blocks = await holds(c, page.value);
      if (closed) return ended();
      scope = `This one chat ${at}. It leaves the lists there and on every device that shows them, and is marked “${action.as === "done" ? "Done" : "Abandoned"}”.`;
      notes = [
        "Nothing is deleted. Its messages, files, branch and worktree stay.",
        "Unsent words on this phone stay with it. So do files you attached, until the app is closed.",
        "Any tab it has open on the desktop closes. Reopening the chat doesn't bring the tab back.",
        "To get it back, open Archived chats and choose Reopen.",
      ];
    } else {
      if (!chat.hidden) return stale("This chat is in the lists already. Look at it again.");
      scope = `This one chat ${at}. It goes back in the lists there and on every device that shows them${chat.tag ? `, and loses its mark “${tagLabel(chat.tag)}”` : ""}.`;
      notes = ["No turn starts. The chat waits for your next message.", "Helper chats that the desktop archived together with it stay archived."];
    }
    if (blocks.length) return no({ kind: "blocked", blocks });
    const lastTurn = turnMark(page.value);
    const mark = JSON.stringify([name, c.title, c.project, !!c.archived, c.lifecycle ?? null, c.origin ?? null, action, scope, action.do === "hide" ? lastTurn : ""]);
    return { ok: true, value: { review: { desktop: name, chat, action, scope, notes }, mark, lastTurn } };
  }

  const shows = (c: ManagedRow, a: ChatAction): boolean =>
    a.do === "rename" ? c.title === a.title : a.do === "hide" ? !!c.archived && c.lifecycle === a.as : !c.archived;

  return {
    nodeId,
    async look(chatId) {
      if (closed) return ended();
      if (!isId(chatId)) return bad("not a chat id");
      const who = await desktop.connect();
      if (!who.ok) return who;
      const [page, names] = await Promise.all([desktop.chat(chatId, { tail: 1 }), namesOf()]);
      if (closed) return ended();
      if (!page.ok) return page;
      if (page.value.session.id !== chatId) return no({ kind: "desktop", message: "it answered with another chat" });
      return { ok: true, value: { chat: asChat(page.value.session as ManagedRow, names), desktop: who.value.info.name, canManage: who.value.info.level === "admin" } };
    },
    async hidden() {
      if (closed) return ended();
      const who = await admitted();
      if (!who.ok) return who;
      const [got, names] = await Promise.all([desktop.controls.history({ archived: true }), namesOf()]);
      if (closed) return ended();
      if (!got.ok) return no(got.problem.kind === "queue" || got.problem.kind === "unavailable" ? { kind: "unavailable", message: got.problem.message } : got.problem);
      const chats = (got.value as (Chat & ManagedRow)[]).filter((c) => c.archived).map((c) => asChat(c, names));
      return { ok: true, value: { desktop: who.value, chats: chats.sort((a, b) => b.updated - a.updated) } };
    },
    async review(chatId, action) {
      const from = era, got = await read(chatId, action);
      if (!got.ok) return got;
      if (from !== era) return stale("The app was away while this was read. Look again.");
      const { review, mark, lastTurn } = got.value;
      kept.set(review, { era, mark, lastTurn });
      return { ok: true, value: review };
    },
    async confirm(review, sure) {
      if (sure?.confirmed !== true) return bad("this changes the desktop, so it needs a person's yes");
      if (closed) return ended();
      const { chat: { chatId } } = review, was = kept.get(review);
      if (!was) return stale("This was answered already. Look at the chat again.");
      kept.delete(review);                                   // before anything waits: a second tap finds nothing
      if (was.era !== era) return stale("The app was away since you looked. Look again first.");
      if (sending.has(chatId)) return no({ kind: "conflict", message: "Another change to this chat is on its way." });
      sending.add(chatId);
      try {
        const got = await read(chatId, review.action);
        if (!got.ok) return got;
        if (closed) return ended();
        if (was.era !== era) return stale("The app was away before this was sent. Look again first.");
        if (got.value.mark !== was.mark) return stale("Something about this chat changed since you looked. Nothing was sent. Look again first.");
        const a = review.action;
        const sent = a.do === "rename"
          ? await ask<{ session: Chat }>("POST", `sessions/${chatId}/retitle`, (b) => b.ok === true && isObject(b.session) && b.session.id === chatId && b.session.title === a.title, { title: a.title })
          : await ask("POST", `sessions/${chatId}/lifecycle`, (b) => b.ok === true && "lifecycle" in b && b.lifecycle === (a.do === "hide" ? a.as : null), { lifecycle: a.do === "hide" ? a.as : null });
        if (closed) return ended();
        // In this app's words: what a desktop writes in a refusal can name things that aren't for this page.
        if (!sent.ok && sent.problem.kind !== "uncertain") return sent.problem.kind === "conflict" || sent.problem.kind === "invalid" ? no({ kind: sent.problem.kind, message: "That desktop doesn't take this change for this chat." }) : sent;
        const page = await desktop.chat(chatId, { tail: 1 });
        if (closed) return ended();
        const row = page.ok && page.value.session.id === chatId ? (page.value.session as ManagedRow) : null;
        const seen = row && asChat(row, { [review.chat.project]: review.chat.projectName });
        if (sent.ok) {
          // The desktop said yes. Whatever the read shows by now, somebody may have changed it since.
          const chat = seen ?? { ...review.chat, ...(a.do === "rename" ? { title: a.title } : { hidden: a.do === "hide", tag: a.do === "hide" ? a.as : null }) };
          return { ok: true, value: { state: "done", chat, read: false, startedMeanwhile: a.do === "hide" && !!page.ok && turnMark(page.value) !== was.lastTurn } };
        }
        if (row && seen && shows(row, a)) return { ok: true, value: { state: "done", chat: seen, read: true, startedMeanwhile: a.do === "hide" && page.ok && turnMark(page.value) !== was.lastTurn } };
        return { ok: true, value: { state: "unsure", seen } };
      } finally {
        sending.delete(chatId);
      }
    },
    suspend() { era++; },
    close() { closed = true; era++; },
  };
}

/** What a mark is called on a screen, in the desktop's own words where it has them. */
export const tagLabel = (tag: string | null): string =>
  tag === "done" ? "Done" : tag === "abandoned" ? "Abandoned" : tag === "backlog" ? "Backlog" : "Archived";
