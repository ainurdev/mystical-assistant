/**
 * A teammate's chat on a paired desktop: only ever read, whatever this phone may do there.
 *
 * Two kinds, told by `origin` (bridge/team.py ORIGIN, bridge/device_view.py ORIGIN): "team:<id>", a
 * chat a teammate sent, and "device-run:<id>", a teammate's run hosted on that desktop, whose record
 * can hold their code and the values of an .env file. The desktop refuses a turn in either, but lists
 * both beside its own chats and hands out their events to any device that may read.
 *
 * Not these: a sent chat the owner went on with ("Continue here") is a new chat of the owner's with an
 * origin of its own, and a run this side asked for stays in the chat that asked.
 *
 * A third kind stands beside them: "unplaced", a chat whose row doesn't say what it is (shared/deviceRuns/guard.ts
 * chatKind). An origin a newer desktop writes, or fields that speak against each other, can hide a teammate's
 * chat, so it is closed the same way until a row says that it is an ordinary one.
 *
 * `readOnly` and shared/sessions make such a chat a closed page. `withholdReceived` is the second lock,
 * under every client of the app: what was said and done there reaches no screen, and nothing goes to it.
 */
import { chatKind, UNKNOWN_TITLE } from "../deviceRuns/guard.ts";
import { createCopyNames, mayBePrompt } from "./copies.ts";
import { jobChat } from "./jobs.ts";
import type { LinkRequest, LinkResponse, NodeLink } from "./link.ts";
import type { Chat } from "./wire.ts";

export type Received = "team" | "device_run" | "unplaced";
type Row = { origin?: string | null; mirror?: { origin?: string | null } | null };
export function received(origin: unknown): Exclude<Received, "unplaced"> | null {
  const kind = typeof origin === "string" ? /^(team|device-run)(?=:|$)/.exec(origin)?.[1] : undefined;
  return kind === "team" ? "team" : kind ? "device_run" : null;
}
/**
 * What a row says of its chat. "silent": nothing, because it is only a part of one. A list's row and a brief say
 * `device` and `team`, null too, and of a copy what it is a copy of; a history's row and a chat's page leave some out.
 */
function kindOf(c: Row): Received | "ordinary" | "silent" {
  const theirs = received(c.origin) ?? received(c.mirror?.origin);
  if (theirs) return theirs;
  if (chatKind(c) === "ordinary") return "ordinary";
  const copy = typeof c.origin === "string" && c.origin.startsWith("mirror:"), whole = "device" in c && "team" in c && (!copy || "mirror" in c);
  return whole || (typeof c.origin === "string" && !copy && c.origin !== "bridge") ? "unplaced" : "silent";
}
/** Whether a chat's row says that it isn't this person's own: a teammate's, a copy of one, or one that can't be placed. */
export const receivedChat = (c: Row): Received | null => { const kind = kindOf(c); return kind === "ordinary" || kind === "silent" ? null : kind; };

const HOSTED_TITLE = "A teammate's run";
/** What a chat may be called. A hosted run's title is the first line of its asker's words, so it is never shown, nor its folder and branch. The same goes for one that can't be placed. */
export const titleOf = (c: Row & { title: string | null }): string | null => { const kind = receivedChat(c); return kind === "device_run" ? HOSTED_TITLE : kind === "unplaced" ? UNKNOWN_TITLE : c.title; };

export const UNPLACED_REFUSAL = "This phone can't tell what that chat is, so nothing was sent to it. Look at it on the desktop.";
export const RECEIVED_REFUSAL = "That chat is a teammate's and read only here. Nothing was sent to it.";

type Body = Record<string, unknown>;
const isObject = (x: unknown): x is Body => typeof x === "object" && x !== null && !Array.isArray(x);
const list = (x: unknown): Body[] => (Array.isArray(x) ? x.filter(isObject) : []);
/** All that is kept of such a chat's row, and of a hosted run's facts: what shared/deviceRuns reads. */
const KEPT = ["id", "title", "project", "origin", "mirror", "created", "updated", "archived", "device", "team"], FACTS = ["request", "instance", "by", "repo", "sha", "pr", "outcome"];
const only = (x: Body, keys: readonly string[]): Body => Object.fromEntries(keys.filter((k) => k in x).map((k) => [k, x[k]]));
/** Of an ordinary chat's row, only what says that it is one. */
const PLACE = ["id", "origin", "mirror", "device", "team"];
/** And of a job on it, what names it (jobs.ts jobChat): a history's row leaves the job out. Null: it has none. Undefined: the row doesn't say. */
function jobOf(row: Body): Body | null | undefined {
  let job = row.job;
  if (typeof job === "string") try { job = JSON.parse(job); } catch { job = null; }
  return isObject(job) ? only(job, ["kind", "title", "step", "date"]) : "job" in row ? null : undefined;
}
const refusedBy = (r: LinkResponse) => r.status === 401 || r.status === 403 || r.status === 404;

/** What was learned of the chats of each desktop, for shared/deviceRuns: `rows` is its `Lists`. Never to be drawn; a job's chat is named by it. */
export interface Placed {
  rows(nodeId: string): readonly Record<string, unknown>[];
  /** One of them. `job` in it: what names a job, or null where a whole row said there is none. Not in it: nobody said. */
  row(nodeId: string, chatId: string): Record<string, unknown> | null;
  /** This phone's access there ended: which chats are jobs is forgotten, also by an answer still on its way. Whose a chat is stays known. */
  unname(nodeId: string): void;
  /** Which of its chats go on with a share, as the shares say that a person has read. Only noted, for their names. */
  continued(nodeId: string, of: readonly { chat: string; thread: string }[]): void;
  /** What a chat that a search found goes by as of now, from what is known here alone. Null: it isn't one to show any more. Undefined: no search told of it. */
  hitName(nodeId: string, chatId: string): Promise<string | null | undefined>;
  /** Goes with a pairing. Null: all of them. */
  forget(nodeId: string | null): void;
}
const MOST_BRIEFS = 40;

/**
 * Give this one to everything that reads or writes chats.
 *
 * The desktop hands out a hosted run's whole record at "work" already, so whose chat it is has to be known
 * BEFORE its page is asked for: from the desktop's list, else from its brief, which hold no word of what was
 * said. A teammate's page is then answered here, empty, and never asked. When neither tells, nothing goes.
 * A desktop's word on a chat counts wherever it stood; once a teammate's, it stays that. One that couldn't be
 * placed opens once a whole row places it.
 */
export function withholdReceived(link: NodeLink): NodeLink & Placed {
  /** "<desktop>/<chat>": what it is, and the little that is kept of its row. */
  const chats = new Map<string, { kind: Received | "ordinary"; row: Body }>(), turns = new Set<string>(), listing = new Map<string, Promise<LinkResponse>>();
  const at = (nodeId: string, id: unknown) => `${nodeId}/${String(id)}`, copies = createCopyNames();
  /** The title and folder that a search's hit came with, so that it can be named anew once more is known. Never to be drawn, and it goes with the access. */
  const found = new Map<string, Body>();
  /** How often a desktop's jobs were forgotten: what was asked before then tells of none. */
  const ages = new Map<string, number>(), ageOf = (nodeId: string) => ages.get(nodeId) ?? 0, older = (nodeId: string) => { ages.set(nodeId, ageOf(nodeId) + 1); };
  const kindAt = (nodeId: string, id: unknown) => chats.get(at(nodeId, id))?.kind;
  /** Not one to read or write: a teammate's, or not known to be anybody's. */
  const isTheirs = (nodeId: string, id: unknown) => { const kind = kindAt(nodeId, id); return !!kind && kind !== "ordinary"; };
  /** A hosted run's row, without its asker's words, its folder and its branch. One that can't be placed keeps no more. */
  const bare = (nodeId: string, row: unknown): unknown => {
    if (!isObject(row)) return row;
    const said = kindOf(row as Row), had = kindAt(nodeId, row.id), kind = said === "ordinary" || said === "silent" ? had ?? (said === "silent" && "origin" in row ? "unplaced" : said) : said;
    if (kind !== "device_run" && kind !== "unplaced") return row;
    const { branch: _b, cwd: _c, work_cwd: _w, job: _j, goal: _g, spun_from: _s, butler_of: _o, ...rest } = row, d = isObject(row.device) ? row.device : null;
    const facts = d && { ...only(d, FACTS), ...(isObject(d.task) ? { task: only(d.task, ["key"]) } : {}) };
    return { ...rest, title: kind === "device_run" ? HOSTED_TITLE : UNKNOWN_TITLE, project: "", ...(d ? { device: facts } : {}) };
  };
  /** Its row, under the name it has on this phone: a share's title can be a job's prompt (copies.ts). */
  const dress = async (nodeId: string, raw: unknown): Promise<unknown> => {
    const row = bare(nodeId, raw), kind = isObject(row) && kindAt(nodeId, row.id);
    if (!isObject(row) || (kind !== "team" && kind !== "ordinary")) return row;
    const got = await copies.name(nodeId, row, kind === "team");
    // One of their own keeps its title beside it: a new name is weighed against that (chatManagement).
    return got === null ? row : { ...row, ...(kind === "team" ? { title: got.name } : { name_here: got.name, name_by: got.by }) };
  };
  /**
   * What a search hit in an ordinary chat goes by. It brings the stored title, a job's prompt too, and its chat may be in
   * no list. So by what its row said, as the lists name it; by its title where that is known to be none or can't be one.
   */
  const hitTitle = async (nodeId: string, hit: Body, age: number): Promise<unknown> => {
    const row = chats.get(at(nodeId, hit.session_id))?.row, job = jobChat({ ...row, project: String(hit.project ?? "") } as unknown as Chat);
    const name = job?.title ?? (await copies.name(nodeId, { id: hit.session_id, title: hit.title }, false))?.name ?? null;
    // Access that ended meanwhile took what was known of its jobs along.
    if (age === ageOf(nodeId) && (name || (row && "job" in row) || !mayBePrompt(hit.title))) return name ?? hit.title;
    return `Chat, name not shown (id …${String(hit.session_id).slice(-6)})`;
  };
  const learn = (nodeId: string, row: unknown, age: number) => {
    if (!isObject(row) || typeof row.id !== "string" || !("origin" in row)) return;
    const k = at(nodeId, row.id), kind = kindOf(row as Row), had = chats.get(k)?.kind, theirs = had === "team" || had === "device_run";
    if (kind === "silent" || (theirs && (kind === "ordinary" || kind === "unplaced"))) return;
    // A part of a row doesn't take back what a whole one couldn't place.
    if (kind === "ordinary" && had === "unplaced" && !("device" in row)) return;
    const says = age === ageOf(nodeId) ? jobOf(row) : undefined, job = says === undefined ? chats.get(k)?.row.job as Body | null | undefined : says;
    chats.set(k, { kind, row: kind === "ordinary" ? { ...only(row, PLACE), ...(job === undefined ? {} : { job }) } : only(bare(nodeId, row) as Body, KEPT) });
    if (age === ageOf(nodeId) && (kind === "ordinary" || kind === "team")) copies.learn(nodeId, row, kind === "team");
  };
  const take = (nodeId: string, body: unknown, age: number) => { if (isObject(body)) { learn(nodeId, body.session, age); for (const s of [...list(body.sessions), ...list(body.old_tasks)]) learn(nodeId, s, age); } };
  async function look(nodeId: string, sub: string): Promise<LinkResponse> {
    let got: LinkResponse; const age = ageOf(nodeId);
    try { got = await link.request({ nodeId, method: "GET", path: `/node/api/${sub}` }); } catch (e) {
      const code = (e as { code?: unknown } | null)?.code;
      throw code && code !== "no_reply" && code !== "unknown" ? e : unread();
    }
    take(nodeId, got.body, age);
    return got;
  }
  const unread = () => Object.assign(new Error("it couldn't be read whose chat that is, so nothing was sent"), { code: "not_sent" });
  /** Resolves once it is known whose chat that is, or that the desktop itself keeps this phone out of it. */
  async function settle(nodeId: string, id: string): Promise<void> {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || chats.has(at(nodeId, id))) return;
    let all = listing.get(nodeId); // several at once ask for one list
    if (!all) { listing.set(nodeId, all = look(nodeId, "sessions")); void all.catch(() => {}).then(() => listing.delete(nodeId)); }
    const rows = await all;
    if (chats.has(at(nodeId, id)) || refusedBy(rows)) return;
    const one = await look(nodeId, `session/brief?session=${id}`);
    if (chats.has(at(nodeId, id)) || one.status === 404) return;
    if (one.status !== 200 || !isObject(one.body) || !isObject(one.body.session)) throw unread();
    chats.set(at(nodeId, id), { kind: "unplaced", row: { id } }); // its row is there, and doesn't say
  }
  /** A history's row leaves out what tells an editor's or Telegram's chat from another machine's: each is asked about once, some at a time. The rest stays without a name until it was. */
  async function placeRest(nodeId: string, rows: Body[]): Promise<void> {
    const open = rows.filter((s) => typeof s.id === "string" && !chats.has(at(nodeId, s.id)));
    await Promise.all(open.slice(0, MOST_BRIEFS).map((s) => settle(nodeId, String(s.id)).catch(() => {})));
  }
  function parts(r: Pick<LinkRequest, "path"> & { method?: string; body?: unknown }) {
    const [path = "", query = ""] = r.path.split("?", 2), sub = path.replace("/node/api/", ""), body = isObject(r.body) ? r.body : {};
    const asked = query.split("&").filter((q) => /^session(_id)?=/.test(q)).map((q) => q.slice(q.indexOf("=") + 1));
    // Whatever is done to a chat by its address: its name, archive, copy and move. Its page alone is answered here.
    const own = /^sessions\/([^/]+)(\/.+)?$/.exec(sub), done = own && (own[2] || (r.method ?? "GET") !== "GET") ? own[1] : null;
    const ids = [...asked, done, body.session_id, body.session, ...(sub === "queue/move" || sub === "send/queue/move" ? [body.to] : [])].filter((x): x is string => typeof x === "string" && !!x);
    return { sub, ids, page: /^sessions\/([^/]+)$/.exec(sub)?.[1], turn: /^run\/([^/]+)/.exec(sub)?.[1] };
  }
  /** Null: it may go. */
  async function refuse(nodeId: string, r: Parameters<typeof parts>[0]): Promise<LinkResponse | null> {
    const { sub, ids, turn } = parts(r), off = (error: string) => ({ status: 400, body: { error } });
    if (turn && turns.has(at(nodeId, turn))) return off(RECEIVED_REFUSAL);
    if (sub === "session/brief") return null; // its row, and nothing said in it
    for (const id of ids) await settle(nodeId, id);
    const theirs = ids.find((id) => isTheirs(nodeId, id));
    return theirs === undefined ? null : off(kindAt(nodeId, theirs) === "unplaced" ? UNPLACED_REFUSAL : RECEIVED_REFUSAL);
  }

  const drop = (m: { keys(): Iterable<string>; delete(k: string): unknown }, nodeId: string | null) => { for (const k of [...m.keys()]) if (nodeId === null || k.startsWith(`${nodeId}/`)) m.delete(k); };
  const made: NodeLink & Placed = {
    rows: (nodeId) => [...chats].flatMap(([k, c]) => (k.startsWith(`${nodeId}/`) ? [c.row] : [])),
    row: (nodeId, chatId) => chats.get(at(nodeId, chatId))?.row ?? null,
    continued: (nodeId, of) => copies.continued(nodeId, of),
    async hitName(nodeId, chatId) {
      const hit = found.get(at(nodeId, chatId));
      if (!hit) return undefined;
      const name = await hitTitle(nodeId, hit, ageOf(nodeId));
      return isTheirs(nodeId, chatId) ? null : typeof name === "string" ? name : "Untitled chat";
    },
    unname(nodeId) { older(nodeId); copies.forget(nodeId); drop(found, nodeId); for (const [k, c] of chats) if (k.startsWith(`${nodeId}/`) && "job" in c.row) { const { job: _, ...row } = c.row; chats.set(k, { ...c, row }); } },
    forget(nodeId) { for (const id of nodeId === null ? new Set([...chats.keys()].map((k) => k.slice(0, k.indexOf("/")))) : [nodeId]) { older(id); copies.forget(id); } for (const k of [...chats.keys()]) if (nodeId === null || k.startsWith(`${nodeId}/`)) chats.delete(k); for (const m of [turns, found]) drop(m, nodeId); },
    async request(r) {
      const { nodeId } = r, no = await refuse(nodeId, r);
      if (no) return no;
      const { sub, page } = parts(r);
      if (page && r.method === "GET") {
        await settle(nodeId, page);
        const row = isTheirs(nodeId, page) && chats.get(at(nodeId, page))!.row;
        if (row) return { status: 200, body: { session: await dress(nodeId, row), turns: [], events: [], next_cursor: 0, has_older: false } };
      }
      const age = ageOf(nodeId), got = await link.request(r);
      take(nodeId, got.body, age);
      if (!isObject(got.body)) return got;
      if (page && age === ageOf(nodeId) && isObject(got.body.session) && got.body.session.id === page && kindAt(nodeId, page) === "ordinary") copies.turns(nodeId, got.body.session, list(got.body.turns).map((t) => t.started));
      if (sub === "history") await placeRest(nodeId, list(got.body.sessions));
      const body = { ...got.body, ...("session" in got.body ? { session: await dress(nodeId, got.body.session) } : {}), ...(Array.isArray(got.body.sessions) ? { sessions: await Promise.all(got.body.sessions.map((s) => dress(nodeId, s))) } : {}), ...("old_tasks" in got.body ? { old_tasks: await Promise.all(list(got.body.old_tasks).map((s) => dress(nodeId, s))) } : {}) } as Body, theirs = (x: Body) => isTheirs(nodeId, x.session_id);
      // The page itself says otherwise than the list did: that counts too.
      if (page && r.method === "GET" && got.status === 200 && !chats.has(at(nodeId, page))) chats.set(at(nodeId, page), { kind: "unplaced", row: { id: page } });
      if (page && isTheirs(nodeId, page)) return { ...got, body: { session: await dress(nodeId, chats.get(at(nodeId, page))!.row), turns: [], events: [], next_cursor: 0, has_older: false } };
      if (sub === "running") {
        for (const j of list(body.jobs)) if (theirs(j)) turns.add(at(nodeId, j.job_id));
        const ours = (x: unknown) => (Array.isArray(x) ? x.filter((y) => !isObject(y) || !theirs(y)) : x);
        const status = isObject(body.status) ? Object.fromEntries(Object.entries(body.status).map(([id, s]) => [id, isTheirs(nodeId, id) && isObject(s) ? { ...s, label: "" } : s])) : body.status;
        return { ...got, body: { ...body, jobs: ours(body.jobs), awaiting: ours(body.awaiting), status } };
      }
      if (sub === "chats-search" && Array.isArray(body.hits)) {
        const hits = list(body.hits), sure = await Promise.all(hits.map((h) => settle(nodeId, String(h.session_id)).then(() => chats.has(at(nodeId, h.session_id)), () => false)));
        // Of a chat that can't be placed only that something was found, for a line that says so.
        const shown = hits.filter((h, i) => sure[i] && (!theirs(h) || kindAt(nodeId, h.session_id) === "unplaced"));
        if (age === ageOf(nodeId)) for (const h of shown) if (!theirs(h)) found.set(at(nodeId, h.session_id), only(h, ["session_id", "title", "project"]));
        return { ...got, body: { ...body, hits: await Promise.all(shown.map(async (h) => (theirs(h) ? { session_id: h.session_id, title: UNKNOWN_TITLE, project: "", at: h.at, snippet: "" } : { ...h, title: await hitTitle(nodeId, h, age) }))) } };
      }
      return { ...got, body };
    },
  };
  if (link.bytes) made.bytes = async (r) => (await refuse(r.nodeId, r)) ?? link.bytes!(r);
  return made;
}
