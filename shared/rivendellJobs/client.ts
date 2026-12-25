/**
 * One desktop's Rivendell jobs, over shared/node. It only reads.
 *
 * No yes and no no are sent from here, and there is no function that could. The desktop's route
 * takes a connection and a key, and answers {ok: true} before the job is claimed. So a phone can't
 * know what it would agree to: the row doesn't name who asked, which checkout is used, or whether
 * the run would be locked, and the route has no field to hold the yes to what was shown. After it,
 * another bridge may have the job, and the answer is the same (answers.json, "a yes to one that
 * another bridge has"). words.ts tells a person where on the desktop to decide.
 *
 * `read` asks who we are first, every time, so a changed access counts at once. The queue goes
 * before the chats: a job that starts in between is then on both lists, not on neither.
 */
import { problemOf, type DesktopClient, type NodeLink, type Problem, type Result } from "../node/index.ts";
import { boardOf, recordOf, type Answers, type Board, type Job } from "./board.ts";
import { QUEUE_ROUTE, readFiled } from "./wire.ts";

export interface RivendellJobsClient {
  readonly nodeId: string;
  /** `had`: the board from before, to tell what has left the queue since. */
  read(had?: Board | null): Promise<Result<Board>>;
  /**
   * Right before its chat is opened: are we still let in, and is that chat still there and still
   * this job's? By its origin and by the connection, kind and request on its record, as they were
   * when the job was shown. Anything else, or a record that can't be read, is "conflict".
   */
  check(job: Job): Promise<Result<{ nodeId: string; chatId: string }>>;
}

const no = (kind: "access" | "not_found" | "conflict" | "desktop", message: string): { ok: false; problem: Problem } => ({ ok: false, problem: { kind, message } });

/** `desktop` is the app's one client for that machine, `link` the connection under it. */
export function createRivendellJobsClient(link: NodeLink, desktop: DesktopClient): RivendellJobsClient {
  const nodeId = desktop.nodeId;
  async function queue(): Promise<Result<Answers["queue"]>> {
    let got;
    try {
      got = await link.request({ nodeId, method: QUEUE_ROUTE.method, path: `/node/api/${QUEUE_ROUTE.path}` });
    } catch (e) {
      return { ok: false, problem: problemOf(e, false) };
    }
    if (got.status === 404) return { ok: true, value: "missing" };
    if (got.status === 403) return { ok: true, value: "access" };
    const rows = got.status === 200 && typeof got.body === "object" && got.body !== null ? (got.body as { queue?: unknown }).queue : null;
    if (Array.isArray(rows)) return { ok: true, value: { rows } };
    // Refused at the door: `connect` says why better than a second reading of the same answer here.
    if (got.status === 401) { const who = await desktop.connect(); if (!who.ok) return who; }
    return no("desktop", got.status === 200 ? "an answer this app can't read" : `HTTP ${got.status}`);
  }
  return {
    nodeId,
    async read(had = null) {
      const who = await desktop.connect();
      if (!who.ok) return who;
      const { rights } = who.value;
      if (!rights.readChats) return no("access", "this phone may not read that desktop's chats");
      const waiting = rights.seeRunning ? await queue() : ({ ok: true, value: "access" } as const);
      if (!waiting.ok) return waiting;
      const [chats, running] = await Promise.all([desktop.chats(), waiting.value === "access" ? null : desktop.running()]);
      if (!chats.ok) return chats;
      if (running && !running.ok) return running;
      try {
        return { ok: true, value: boardOf({ nodeId, level: rights.level, queue: waiting.value, chats: chats.value, running: running?.value ?? null }, had) };
      } catch {
        return no("desktop", "an answer this app can't read");
      }
    },
    async check(job) {
      if (!job.chatId) return no("not_found", "this job has no chat");
      if (job.nodeId !== nodeId) return no("conflict", "that job is another desktop's");
      const who = await desktop.connect();
      if (!who.ok) return who;
      if (!who.value.rights.readChats) return no("access", "this phone may not read that desktop's chats");
      const page = await desktop.chat(job.chatId, { tail: 1 });
      if (!page.ok) return page;
      // A chat that wasn't on the list has to carry the row's own request. A later round's doesn't, until it is listed.
      const s = page.value.session, now = readFiled(s), was = job.filed ?? { connection: job.connection.id, kind: job.kind, request: job.request };
      const is = now && now !== "elsewhere" ? recordOf(now) : null;
      if (s.id !== job.chatId || !is || (job.origin !== null && s.origin !== job.origin) || is.connection !== was.connection || is.kind !== was.kind || is.request !== was.request) return no("conflict", "that chat isn't this job's any more");
      return { ok: true, value: { nodeId, chatId: s.id } };
    },
  };
}
