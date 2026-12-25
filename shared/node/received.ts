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
 * `readOnly` and shared/sessions make such a chat a closed page. `withholdReceived` is the second lock,
 * under every client of the app: what was said and done there reaches no screen, and nothing goes to it.
 */
import type { LinkRequest, LinkResponse, NodeLink } from "./link.ts";

export type Received = "team" | "device_run";
export function received(origin: unknown): Received | null {
  const kind = typeof origin === "string" ? /^(team|device-run)(?=:|$)/.exec(origin)?.[1] : undefined;
  return kind === "team" ? "team" : kind ? "device_run" : null;
}
/** The same of a chat's row, a copy's origin on its own machine included. */
export const receivedChat = (c: { origin?: string | null; mirror?: { origin?: string | null } | null }): Received | null => received(c.origin) ?? received(c.mirror?.origin);

/** What a chat may be called. A hosted run's title is the first line of its asker's words, so it is never shown, nor its folder and branch. */
export const titleOf = (c: Parameters<typeof receivedChat>[0] & { title: string | null }): string | null => (receivedChat(c) === "device_run" ? "A teammate's run" : c.title);

export const RECEIVED_REFUSAL = "That chat is a teammate's and read only here. Nothing was sent to it.";

type Body = Record<string, unknown>;
const isObject = (x: unknown): x is Body => typeof x === "object" && x !== null && !Array.isArray(x);
const list = (x: unknown): Body[] => (Array.isArray(x) ? x.filter(isObject) : []);
/** All that is kept of such a chat's row. */
const KEPT = ["id", "title", "project", "origin", "mirror", "created", "updated", "archived"];
const refusedBy = (r: LinkResponse) => r.status === 401 || r.status === 403 || r.status === 404;

/**
 * Give this one to everything that reads or writes chats.
 *
 * The desktop hands out a hosted run's whole record at "work" already, so whose chat it is has to be known
 * BEFORE its page is asked for: from the desktop's list, else from its brief, which hold no word of what was
 * said. A teammate's page is then answered here, empty, and never asked. When neither tells, nothing goes.
 * A desktop's word on a chat counts wherever it stood; once a teammate's, it stays that.
 */
export function withholdReceived(link: NodeLink): NodeLink {
  /** "<desktop>/<chat>": its row when it is a teammate's, else false. */
  const chats = new Map<string, Body | false>(), turns = new Set<string>(), listing = new Map<string, Promise<LinkResponse>>();
  const at = (nodeId: string, id: unknown) => `${nodeId}/${String(id)}`;
  const isTheirs = (nodeId: string, id: unknown) => !!chats.get(at(nodeId, id));
  /** A hosted run's row, without its asker's words, its folder and its branch. */
  const bare = (row: unknown): unknown => {
    if (!isObject(row) || receivedChat(row as { origin?: string | null }) !== "device_run") return row;
    const { branch: _b, cwd: _c, work_cwd: _w, ...rest } = row;
    return { ...rest, title: "A teammate's run", project: "" };
  };
  const learn = (nodeId: string, row: unknown) => {
    if (!isObject(row) || typeof row.id !== "string" || !("origin" in row)) return;
    const k = at(nodeId, row.id);
    if (receivedChat(row as { origin?: string | null })) { const r = bare(row) as Body; chats.set(k, Object.fromEntries(KEPT.filter((x) => x in r).map((x) => [x, r[x]]))); }
    else if (!chats.get(k)) chats.set(k, false);
  };
  const take = (nodeId: string, body: unknown) => { if (isObject(body)) { learn(nodeId, body.session); for (const s of list(body.sessions)) learn(nodeId, s); } };
  async function look(nodeId: string, sub: string): Promise<LinkResponse> {
    let got: LinkResponse;
    try { got = await link.request({ nodeId, method: "GET", path: `/node/api/${sub}` }); } catch (e) {
      const code = (e as { code?: unknown } | null)?.code;
      throw code && code !== "no_reply" && code !== "unknown" ? e : unread();
    }
    take(nodeId, got.body);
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
    if (!chats.has(at(nodeId, id)) && one.status !== 404) throw unread();
  }
  function parts(r: Pick<LinkRequest, "path"> & { method?: string; body?: unknown }) {
    const [path = "", query = ""] = r.path.split("?", 2), sub = path.replace("/node/api/", ""), body = isObject(r.body) ? r.body : {};
    const asked = query.split("&").filter((q) => /^session(_id)?=/.test(q)).map((q) => q.slice(q.indexOf("=") + 1));
    // Whatever is done to a chat by its address: its name, archive, copy and move. Its page alone is answered here.
    const own = /^sessions\/([^/]+)(\/.+)?$/.exec(sub), done = own && (own[2] || (r.method ?? "GET") !== "GET") ? own[1] : null;
    const ids = [...asked, done, body.session_id, body.session, ...(sub === "queue/move" ? [body.to] : [])].filter((x): x is string => typeof x === "string" && !!x);
    return { sub, ids, page: /^sessions\/([^/]+)$/.exec(sub)?.[1], turn: /^run\/([^/]+)/.exec(sub)?.[1] };
  }
  /** Null: it may go. */
  async function refuse(nodeId: string, r: Parameters<typeof parts>[0]): Promise<LinkResponse | null> {
    const { sub, ids, turn } = parts(r), off = { status: 400, body: { error: RECEIVED_REFUSAL } };
    if (turn && turns.has(at(nodeId, turn))) return off;
    if (sub === "session/brief") return null; // its row, and nothing said in it
    for (const id of ids) await settle(nodeId, id);
    return ids.some((id) => isTheirs(nodeId, id)) ? off : null;
  }

  const made: NodeLink = {
    async request(r) {
      const { nodeId } = r, no = await refuse(nodeId, r);
      if (no) return no;
      const { sub, page } = parts(r);
      if (page && r.method === "GET") {
        await settle(nodeId, page);
        const row = chats.get(at(nodeId, page));
        if (row) return { status: 200, body: { session: row, turns: [], events: [], next_cursor: 0, has_older: false } };
      }
      const got = await link.request(r);
      take(nodeId, got.body);
      if (!isObject(got.body)) return got;
      const body = { ...got.body, ...("session" in got.body ? { session: bare(got.body.session) } : {}), ...(Array.isArray(got.body.sessions) ? { sessions: got.body.sessions.map(bare) } : {}) } as Body, theirs = (x: Body) => isTheirs(nodeId, x.session_id);
      // The page itself says otherwise than the list did: that counts too.
      if (page && isTheirs(nodeId, page)) return { ...got, body: { session: chats.get(at(nodeId, page)), turns: [], events: [], next_cursor: 0, has_older: false } };
      if (sub === "running") {
        for (const j of list(body.jobs)) if (theirs(j)) turns.add(at(nodeId, j.job_id));
        const ours = (x: unknown) => (Array.isArray(x) ? x.filter((y) => !isObject(y) || !theirs(y)) : x);
        const status = isObject(body.status) ? Object.fromEntries(Object.entries(body.status).map(([id, s]) => [id, isTheirs(nodeId, id) && isObject(s) ? { ...s, label: "" } : s])) : body.status;
        return { ...got, body: { ...body, jobs: ours(body.jobs), awaiting: ours(body.awaiting), status } };
      }
      if (sub === "chats-search" && Array.isArray(body.hits)) {
        const hits = list(body.hits), sure = await Promise.all(hits.map((h) => settle(nodeId, String(h.session_id)).then(() => chats.has(at(nodeId, h.session_id)), () => false)));
        return { ...got, body: { ...body, hits: hits.filter((h, i) => sure[i] && !theirs(h)) } };
      }
      return { ...got, body };
    },
  };
  if (link.bytes) made.bytes = async (r) => (await refuse(r.nodeId, r)) ?? link.bytes!(r);
  return made;
}
