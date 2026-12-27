/**
 * Keeps a chat's prompts in the folder that chat works in, or keeps them on the phone.
 *
 * What the desktop does at 89bc66d1:
 *  - a turn runs in the folder stored with the chat. When that folder is gone it runs in the
 *    project's own, without a word (runner.py _finalize_run_context);
 *  - `POST run` takes a `cwd`, and answers 410 when no such folder is there (server.py _run).
 *    That is all it does with it: it isn't compared with the chat's folder, and the turn
 *    doesn't use it. A chat moved to another folder, or a path that is another thing now, passes;
 *  - a queued prompt names no folder, and the desktop starts it later by the first rule
 *    (queue_manager.py _default_run_fn). Retry, resume, move and "send now" do the same.
 *
 * So this link reads the chat right before each prompt, and for a worktree the project's list
 * too, sends that folder along, and refuses what isn't as it was. And it starts nothing
 * through the queue unless the chat works in the project's own folder. A chat that came back from
 * another machine gets nothing through the queue either: its row names no machine, as P10 has it.
 *
 * A chat whose turns run on a machine paired with that desktop gets no prompt (cc07d702). The desktop
 * would pass one on, but reads which machine, project and folder only when it starts the turn, and
 * `run` has no field to say which were meant: changed since this phone looked, the prompt goes to the
 * new place, or runs on the desktop itself. contract/projects/README.md, P10, has what would do. Words
 * added to a turn that runs are another matter: `run/<turn>/steer` names that very turn.
 *
 * `send` is another matter too: a message held to where the desktop said it runs (shared/node/target.ts). Each machine compares
 * that itself up to the start of the turn, so one for a chat on another machine goes on. For a chat here all of the above still counts.
 *
 * One exception: a phone at `run` may not read chats. A chat it last knew in the project's own
 * folder still gets its prompts there, on what was saved, and `Target.basis` says "saved".
 *
 * Fail closed: a chat it knows nothing of is looked up first, and one that can't be looked up
 * gets no prompt. A refusal is a 410 for `run` and a 409 with `why` for the queue, never a
 * lost reply, so the words stay a draft. It repeats nothing and changes no chat.
 *
 * Those reads take time, and this phone's access can go meanwhile and come back as it was. So a write that brings `still` along
 * (LinkRequest) is asked for again after the last of them, right before it leaves: whoever tapped says whether that tap counts yet.
 *
 * What it can't close: between the desktop's own 410 check and the start of the turn the
 * folder can still go. With that desktop's relevance check on, that is up to 25 seconds.
 * contract/projects/README.md, P5, has what would.
 */
import { linkCode, type LinkResponse, type NodeLink } from "../node/index.ts";
import { pathOf, type PlacedChat, type ProjectsWire, type WorktreesWire } from "./wire.ts";

/** AsyncStorage's own names. */
export interface PinStore { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<void> }
export const PINS_KEY = "mystical.pins.2";
const MOST = 500;

/** A chat's folder as this phone last knew it. */
export interface Pin {
  project: string;
  folder: string;
  /** The project's own folder. Null: not told apart yet. */
  main: boolean | null;
  /** The worktree's branch, null for none. Left out until it was read. */
  branch?: string | null;
  /** For a folder inside a checkout: that checkout's path. */
  within?: string;
}
export type TargetWhy =
  | "gone"        // its folder is no worktree of the project any more
  | "moved"       // the chat works in another folder now
  | "branch"      // the same folder, on another branch
  | "outside"     // that desktop lets no device work there
  | "unverified"  // it couldn't be read, so nobody knows
  | "returned"    // it came back from another machine, and a queued prompt doesn't say which one it is for
  | "queue";      // a worktree, and that desktop's queue can't hold on to one
/**
 * "fresh": that desktop said so just now, for this very answer.
 * "saved": its access rules let this phone look nothing up, so this is what the phone last knew, maybe from
 * before a relaunch. Only ever the project's own folder. Never show it as confirmed: the chat may have moved since.
 */
export type TargetBasis = "fresh" | "saved";
export type Target =
  /** `folder` null: the project's own. `later`: good for a prompt that goes now, and for nothing that desktop starts by itself afterwards. */
  | { ok: true; folder: string | null; branch: string | null; basis: TargetBasis; later?: Later }
  /** `now`: where the chat stands, for the person to look at. `accept` takes it. Left out where no prompt could go. */
  | { ok: false; why: TargetWhy; message: string; now?: { folder: string; branch: string | null } };

/**
 * Why a chat takes a prompt now and yet nothing may be set going in it that its desktop starts later: a flow's next steps, a
 * message in line for an agent, helpers it may start unasked, a resume at a usage limit. Those name no machine and no folder.
 * returned: it has run on another machine before. within: it works in a folder inside a checkout. Whoever asks `mayRun` for
 * more than one prompt has to look at it. A worktree of its own isn't in it: P5 is that gap, and it was there before.
 */
export type Later = "returned" | "within";
export const LATER: Record<Later, string> = {
  returned: "This chat has worked on another machine before. What its desktop starts by itself later names no machine, so it could work on another one.",
  within: "This chat works in a folder inside its project. What its desktop starts by itself later names no folder, so it could work in the project's main one.",
};

export interface Pins {
  /** Give this one to everything: createMystical, createProjectsClient. */
  link: NodeLink;
  /** What this phone last knew, from storage, a list or a check. Asks nobody, so it confirms nothing: `mayRun` does. Null: nothing. */
  known(nodeId: string, chatId: string): Promise<Pin | null>;
  /** Whether a prompt may go to this chat now. Always asks that desktop. `basis` says whether it answered. The link asks this itself, again, for each prompt. */
  mayRun(nodeId: string, chatId: string, /** Asked before each read. On a no nothing more is asked, and it is "unverified". */ still?: () => boolean): Promise<Target>;
  /** Whether that desktop's queue may start something in this chat. Always reads, and "fresh" when ok. For a move, ask it of the chat it goes to. */
  mayQueue(nodeId: string, chatId: string): Promise<Target>;
  /**
   * Whether that desktop holds a waiting prompt to its place (`queue_rows`), asked of it now. Without it a prompt this phone queues can
   * go into a turn that runs, in that turn's mode, or start wherever the chat is by then. The link lets no `queue/*` start one there.
   */
  holdsQueue(nodeId: string): Promise<boolean>;
  /** A person saw `now` and goes on there. Read once more: what changed again since is refused again. */
  accept(nodeId: string, chatId: string, seen: { folder: string; branch: string | null }): Promise<Target>;
  /** With every unpairing. Paired again, each chat is looked up anew. */
  forget(nodeId: string): Promise<void>;
}

/** The queue's operations that start no prompt and add none. Any other, a new one too, needs `mayQueue`. */
const QUEUE_QUIET: ReadonlySet<string> = new Set(["remove", "rewrite", "bump", "reorder", "pause", "cancel", "clear-done", "clear-updates"]);
/** The chat in whose folder a `POST queue/<op>` can start a prompt, or null when it can't. For #68's names: enqueue, steer, retry, resume, move. */
export function queueStartsIn(op: string, body: unknown): string | null {
  const b = isObject(body) ? body : {}, chat = String((op === "move" ? b.to : b.session_id) ?? "").trim();
  // Words sent straight into the running turn stay in that turn's folder. With none running they are refused there.
  return QUEUE_QUIET.has(op) || (op === "steer" && !b.item_id) ? null : chat;
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isPin = (x: unknown): x is Pin => isObject(x) && typeof x.folder === "string" && typeof x.project === "string";
const no = (why: TargetWhy, message: string, now?: { folder: string; branch: string | null }): Extract<Target, { ok: false }> => ({ ok: false, why, message, ...(now ? { now } : {}) });
/** The desktop answered that this phone may not read the chat: no failure, and nothing learned. */
const BARRED = no("unverified", "This phone can't check which folder this chat works in, so nothing was sent. A new chat in the main checkout can go on.");
/** Not refused for `send` alone, which names that machine by the desktop's own word. */
const AWAY = no("unverified", "This chat works on another machine. Its desktop can't promise that a message goes to that machine and no other, so nothing was sent. While it works you can add to its turn. Else write to it on the desktop.");
const on = (branch: string | null) => (branch ? `on ${branch}` : "on no branch");
/**
 * Whose machine runs a chat's turns, by its row. In a list `node` is an id, "" for the desktop itself. In a chat's page it is
 * the stored JSON text, whose `id` is "" for a chat that came back (miniapp/server.py _session_brief, store.transcript).
 * "copy": another machine's chat, only listed there. "unclear": nothing this phone can read, so nobody may act on it.
 */
export type TurnsOn = "here" | "away" | "copy" | "unclear";
export function turnsOn(row: { node?: unknown; mirror?: unknown; origin?: unknown }, desktopId: string): TurnsOn {
  if (row.mirror || (typeof row.origin === "string" && row.origin.startsWith("mirror:"))) return "copy";
  const { node } = row;
  if (node === undefined || node === null || node === "" || node === desktopId) return "here";
  if (typeof node !== "string") return "unclear";
  if (/^[0-9a-f]{32}$/.test(node)) return "away";
  let m: unknown;
  try { m = JSON.parse(node); } catch { return "unclear"; }
  if (!isObject(m) || typeof m.id !== "string") return "unclear";
  return !m.id || m.id === desktopId ? "here" : "away";
}

/** Runs on the desktop, and has run on another machine before. Only a chat's page tells: a list's row is "" for this as for any other. */
export const cameBack = (row: { node?: unknown; mirror?: unknown; origin?: unknown }, desktopId: string): boolean => !!row.node && turnsOn(row, desktopId) === "here";

/** A folder that is under `top`, by plain names all the way. */
const under = (top: string, folder: string) => folder.startsWith(`${top}/`);
const plainPath = (p: string) => p.startsWith("/") && p.slice(1).split("/").every((s) => s && s !== "." && s !== "..");
/** What is left of a worktree that was inside a checkout, or git's own files: never a folder of that checkout. */
const notItsOwn = (rest: string) => rest.split("/").some((s) => s === ".git" || s === "worktrees" || s === ".worktrees");
const outsideKey = (project: string) => project.split("/").includes("..");

/** The same link with another `request`. Native's object can be of any kind, so what else it has is passed on untouched. */
function withRequest(link: NodeLink, request: NodeLink["request"]): NodeLink {
  const read = (key: PropertyKey): unknown => {
    if (key === "request") return request;
    const v: unknown = Reflect.get(link, key);
    return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(link) : v;
  };
  return new Proxy({} as NodeLink, {
    get: (_t, key) => read(key),
    has: (_t, key) => Reflect.has(link, key),
    ownKeys: () => [...new Set([...Reflect.ownKeys(link), "request"])],
    getOwnPropertyDescriptor: (_t, key) => (key === "request" || Reflect.getOwnPropertyDescriptor(link, key) ? { value: read(key), enumerable: true, configurable: true } : undefined),
  });
}

/** The desktop doesn't let this phone in: its own answer, for whoever asked. */
class Shut extends Error {
  reply: LinkResponse;
  constructor(reply: LinkResponse) { super("refused"); this.reply = reply; }
}

export function pinWorktrees(link: NodeLink, store?: PinStore): Pins {
  /** "<desktop>/<chat>". The newest last. */
  const pins = new Map<string, Pin>(), bases = new Map<string, string>(), ages = new Map<string, number>();
  const keyOf = (nodeId: string, chatId: string) => `${nodeId}/${chatId}`;
  const ageOf = (nodeId: string) => ages.get(nodeId) ?? 0;
  const ready = (async () => {
    try {
      const kept: unknown = JSON.parse(await store?.getItem(PINS_KEY) ?? "null");
      if (Array.isArray(kept)) for (const x of kept as unknown[]) if (Array.isArray(x) && typeof x[0] === "string" && isPin(x[1])) pins.set(x[0], x[1]);
    } catch { /* unreadable: each chat is looked up before its next prompt */ }
  })();
  let writing = Promise.resolve();
  const save = () => (writing = writing.then(() => store?.setItem(PINS_KEY, JSON.stringify([...pins].slice(-MOST)))).catch(() => { /* this run of the app still knows, the next one looks up */ }));
  const put = (nodeId: string, chatId: string, pin: Pin) => { const k = keyOf(nodeId, chatId); pins.delete(k); pins.set(k, pin); return save(); };

  /** From the rows that pass. It fills in what isn't known and changes nothing that is: a chat that moved is for a person to see. */
  async function learn(nodeId: string, rows: unknown[], asked: Record<string, unknown> | null) {
    let news = false;
    for (const r of rows as PlacedChat[]) {
      if (!isObject(r) || typeof r.id !== "string" || typeof r.cwd !== "string" || !r.cwd || typeof r.project !== "string" || turnsOn(r, nodeId) !== "here") continue;
      const k = keyOf(nodeId, r.id), old = pins.get(k);
      if (old) {
        if (old.folder !== r.cwd && old.main) { pins.set(k, { ...old, main: null }); news = true; }   // looked up before its next prompt
        continue;
      }
      const base = bases.get(nodeId);
      // Made here just now without a folder: the project's own is what the desktop takes then.
      const main = asked && !asked.cwd && !asked.branch ? true : base ? (!outsideKey(r.project) && r.cwd === pathOf(base, r.project)) || null : null;
      const branch = asked?.cwd && !r.work_cwd && typeof r.branch === "string" && r.branch ? r.branch : undefined;
      pins.set(k, { project: r.project, folder: r.cwd, main, ...(branch ? { branch } : {}) });
      news = true;
    }
    if (news) await save();
  }

  /** A read for a prompt that hasn't left. Whatever happens to it, the prompt wasn't sent, and the code says so. */
  async function read(nodeId: string, sub: string, still?: () => boolean): Promise<LinkResponse> {
    let got: LinkResponse;
    if (still && !still()) throw Object.assign(new Error("this phone isn't let in there now"), { code: "not_sent" });
    try {
      got = await link.request({ nodeId, method: "GET", path: `/node/api/${sub}` });
    } catch (e) {
      const code = linkCode(e);
      throw code && code !== "no_reply" && code !== "unknown" ? e : Object.assign(new Error("no answer about the chat's folder, so nothing was sent"), { code: "not_sent" });
    }
    if (got.status === 401) throw new Shut(got);
    return got;
  }

  /** `within`: the checkout this folder is inside of. `name`: say the folder to the desktop, so it looks once more itself. */
  interface Facts { project: string; folder: string; main: boolean; listed: boolean; usable: boolean; branch: string | null; within?: string; /** It has run on another machine before. */ back: boolean; name?: boolean }
  async function look(nodeId: string, chatId: string, still?: () => boolean): Promise<Facts | Extract<Target, { ok: false }>> {
    const unread = (what: string, status: number) => no("unverified", status === 403 ? `This phone's access there doesn't let it check ${what}, so nothing was sent.` : `It couldn't be checked ${what}, so nothing was sent.`);
    const one = await read(nodeId, `sessions/${encodeURIComponent(chatId)}?tail=1`, still);
    if (one.status === 403) return BARRED;
    const row = isObject(one.body) ? one.body.session as PlacedChat | undefined : undefined;
    if (one.status !== 200 || !isObject(row)) return unread("which folder this chat works in", one.status);
    if (row.id !== chatId) return no("unverified", "That desktop doesn't say which folder this chat works in, so nothing was sent.");
    const turns = turnsOn(row, nodeId);
    if (turns !== "here") {
      // Where it works on the desktop is no use any more, not even as "saved".
      const k = keyOf(nodeId, chatId), pin = pins.get(k);
      if (pin?.main) { pins.set(k, { ...pin, main: null }); await save(); }
      if (turns === "away") return AWAY;
      return no("unverified", turns === "copy" ? "This is a copy of a chat on another machine. Nothing was sent. Write to it on that machine."
        : "That desktop doesn't say clearly which machine this chat works on, so nothing was sent.");
    }
    if (typeof row.cwd !== "string" || !row.cwd || typeof row.project !== "string") return no("unverified", "That desktop doesn't say which folder this chat works in, so nothing was sent.");
    const { project, cwd: folder } = row;
    if (!bases.has(nodeId)) {
      const p = await read(nodeId, "projects", still), base = isObject(p.body) ? (p.body as Partial<ProjectsWire>).base : undefined;
      if (p.status !== 200 || typeof base !== "string") return unread("which folder this chat works in", p.status);
      bases.set(nodeId, base);
    }
    // A project outside the projects folder is only as good as the owner's leave for it, which can be taken back: the next read says.
    const back = cameBack(row, nodeId);
    const own = pathOf(bases.get(nodeId)!, project), outside = outsideKey(project);
    if (folder === own && !outside) return { project, folder, main: true, listed: true, usable: true, branch: null, back };
    const t = await read(nodeId, `git/worktrees?project=${encodeURIComponent(project)}`, still), trees = isObject(t.body) ? (t.body as Partial<WorktreesWire>).worktrees : undefined;
    if (outside && t.status === 400) return { project, folder, main: folder === own, listed: true, usable: false, branch: null, back };
    if (t.status !== 200 || !Array.isArray(trees)) return unread("this chat's worktree", t.status);
    if (folder === own) return { project, folder, main: true, listed: true, usable: true, branch: null, name: true, back };
    const tree = trees.find((x) => x.path === folder), branchOf = (x: typeof tree) => (x && !x.detached && x.branch ? x.branch : null);
    if (tree) return { project, folder, main: !!tree.is_main, listed: true, usable: tree.rel !== null, branch: branchOf(tree), back };
    const lost = { project, folder, main: false, listed: false, usable: false, branch: null, back };
    if (!plainPath(folder)) return lost;
    // A folder inside a checkout: the nearest one around it, and no other project in between.
    const p = await read(nodeId, "projects", still), known = isObject(p.body) ? (p.body as Partial<ProjectsWire>).projects : undefined;
    if (p.status !== 200 || !Array.isArray(known)) return unread("which folder this chat works in", p.status);
    const around = trees.filter((x) => under(x.path, folder)).sort((a, b) => b.path.length - a.path.length)[0];
    const top = around?.path ?? (!trees.length && known.includes(project) && under(own, folder) ? own : null);
    if (top === null || notItsOwn(folder.slice(top.length + 1))) return lost;
    if (known.some((k) => { const at = pathOf(bases.get(nodeId)!, k); return at.length > top.length && (at === folder || under(at, folder)); })) return lost;
    return { project, folder, main: false, listed: true, usable: around ? around.rel !== null : true, branch: around?.is_main ? null : branchOf(around), within: top, back };
  }

  /** Never kept as the main checkout, which "saved" would trust with nothing read. Answers about a project's own folder that is outside the projects folder: named to the desktop, which answers 410 when its owner took that away since. */
  const named = new WeakMap<Target, string>();
  /** The chat as it is, held against what was known. `seen`: what a person agreed to instead. */
  async function check(nodeId: string, chatId: string, seen?: { folder: string; branch: string | null }, still?: () => boolean): Promise<Target> {
    const age = ageOf(nodeId), f = await look(nodeId, chatId, still);
    if ("ok" in f) return f;
    const now = { folder: f.folder, branch: f.branch }, pin = pins.get(keyOf(nodeId, chatId));
    const want = seen ?? pin;
    const listed = f.main || f.listed;
    // Seen elsewhere: what was saved is no longer good for a time when nothing can be read.
    if (pin?.main && pin.folder !== f.folder && age === ageOf(nodeId)) await put(nodeId, chatId, { ...pin, main: null });
    if (want && want.folder !== f.folder) return no("moved", `This chat works in another folder now: ${f.folder}. It was ${want.folder}. Nothing was sent.`, listed && f.usable ? now : undefined);
    // The same path, and it was a worktree of its own or in another one: what is there now is what was left around it.
    if (!listed || (!seen && pin?.main === false && pin.branch !== undefined && pin.within !== f.within)) return no("gone", `This chat's folder is no worktree of its project any more: ${f.folder}. Nothing was sent. Start a new chat to go on.`);
    if (!f.usable) return no("outside", `That desktop doesn't let this phone work in ${f.folder}. Nothing was sent.`);
    if (want && !f.main && want.branch !== undefined && want.branch !== f.branch) return no("branch", `This chat's worktree is ${on(f.branch)} now, not ${on(want.branch)}. Nothing was sent.`, now);
    if (age === ageOf(nodeId)) await put(nodeId, chatId, { project: f.project, folder: f.folder, main: f.name ? null : f.main, ...(f.main ? {} : { branch: f.branch }), ...(f.within ? { within: f.within } : {}) });
    const later: Later | null = f.back ? "returned" : f.within ? "within" : null;
    const ok: Target = { ok: true, folder: f.main ? null : f.folder, branch: f.branch, basis: "fresh", ...(later ? { later } : {}) };
    if (f.name) named.set(ok, f.folder);
    return ok;
  }
  /** For a caller that isn't the link: a desktop that can't be asked is an answer too. */
  const told = async (ask: () => Promise<Target>): Promise<Target> => {
    await ready;
    try { return await ask(); } catch { return no("unverified", "That desktop couldn't be asked which folder this chat works in. Nothing was sent."); }
  };
  const run = async (nodeId: string, chatId: string, still?: () => boolean): Promise<Target> => {
    const t = await check(nodeId, chatId, undefined, still);
    return t === BARRED && pins.get(keyOf(nodeId, chatId))?.main ? { ok: true, folder: null, branch: null, basis: "saved" } : t;
  };
  const queue = async (nodeId: string, chatId: string): Promise<Target> => {
    const t = await check(nodeId, chatId);
    if (t.ok && t.later === "returned") return no("returned", "This chat has worked on another machine before, and that desktop's queue doesn't say which machine a waiting prompt is for. Nothing was queued. Send it when the turn has ended.");
    return t.ok && t.folder ? no("queue", "This chat works in its own worktree or in a folder inside its project. That desktop's queue doesn't hold on to the folder, so a waiting prompt could end up in the project's main one. Nothing was queued. Send it when the turn has ended.") : t;
  };

  const holds = async (nodeId: string): Promise<boolean> => {
    const got = await link.request({ nodeId, method: "GET", path: "/node/info" }), has = got.status === 200 && isObject(got.body) ? got.body.features : null;
    return Array.isArray(has) && has.includes("run_target") && has.includes("queue_rows");
  };

  const request: NodeLink["request"] = async ({ still, ...req }) => {
    await ready;
    const { nodeId } = req, sub = req.path.split("?", 1)[0]!.replace("/node/api/", ""), body = isObject(req.body) ? req.body : null, post = req.method === "POST";
    let out: typeof req = req;
    try {
      if (post && sub === "git/worktree/remove") {
        return { status: 409, body: { error: "That desktop always removes a worktree with force, so this app doesn't ask it to.", why: "forced" } };
      }
      if (post && sub === "run" && body?.session_id) {
        const t = await run(nodeId, String(body.session_id).trim(), still);
        if (!t.ok) return { status: 410, body: { error: t.message, why: t.why } };
        // The first prompt of a flow. Its other steps are the desktop's own to start, through its queue.
        if (t.later && (body.flow || body.bold)) return { status: 410, body: { error: `${LATER[t.later]} No flow was started.`, why: t.later } };
        const at = t.folder ?? named.get(t);
        if (t.folder && body.cwd && body.cwd !== t.folder) return { status: 410, body: { error: `This chat works in ${t.folder}, not in ${String(body.cwd)}. Nothing was sent.`, why: "moved" } };
        if (at) out = { ...req, body: { ...body, cwd: at } };
      }
      if (post && (sub === "send" || sub === "send/queue")) { // both name their place themselves: this is only the phone's own agreement to a move
        const t = await run(nodeId, String(body?.session_id ?? "").trim(), still);
        if (!t.ok && t !== AWAY) return { status: 410, body: { error: t.message, why: t.why } };
      }
      // New words are a message of this phone's, and that row starts by itself wherever its chat is by then. `send/queue/rewrite` holds them.
      if (post && sub === "queue/rewrite") return { status: 409, body: { error: "That desktop's queue can't hold new words to this chat's place, so they weren't saved. Update Mystical on that desktop, then open the chat again.", why: "queue_old" } };
      if (post && sub.startsWith("queue/")) {
        const chat = queueStartsIn(sub.slice(6), body);
        const t = chat ? await queue(nodeId, chat) : null;
        if (t && !t.ok) return { status: 409, body: { error: t.message, why: `folder_${t.why}` } };
        // There `send/queue` does all of these but Resume, held to a place. None of them is ever the way round it.
        if (t && !(sub === "queue/resume" && await holds(nodeId).catch(() => false))) return { status: 409, body: { error: "That desktop's queue can't hold a prompt from here to its place, so nothing was sent. Update Mystical on that desktop, then open the chat again.", why: "queue_old" } };
      }
    } catch (e) {
      if (e instanceof Shut) return e.reply;
      throw e;
    }
    if (still && !still()) throw Object.assign(new Error("this phone's access there changed before it left"), { code: "not_sent" });
    const age = ageOf(nodeId), got = await link.request(out);
    if (got.status === 200 && isObject(got.body) && age === ageOf(nodeId)) {
      if (sub === "projects" && typeof got.body.base === "string") bases.set(nodeId, got.body.base);
      if (sub === "sessions") await learn(nodeId, Array.isArray(got.body.sessions) ? got.body.sessions : [got.body.session], post ? body ?? {} : null);
    }
    return got;
  };

  return {
    link: withRequest(link, request),
    async known(nodeId, chatId) { await ready; return pins.get(keyOf(nodeId, chatId)) ?? null; },
    mayRun: (nodeId, chatId, still) => told(() => run(nodeId, chatId, still)),
    mayQueue: (nodeId, chatId) => told(() => queue(nodeId, chatId)),
    async holdsQueue(nodeId) { await ready; return holds(nodeId); },
    accept: (nodeId, chatId, seen) => told(() => check(nodeId, chatId, seen)),
    async forget(nodeId) {
      await ready;
      ages.set(nodeId, ageOf(nodeId) + 1);     // an answer still under way is not remembered
      for (const k of [...pins.keys()]) if (k.startsWith(`${nodeId}/`)) pins.delete(k);
      bases.delete(nodeId);
      await save();
    },
  };
}
