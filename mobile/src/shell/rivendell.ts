/**
 * What the app shows of Rivendell on a paired desktop, over the app's one guarded connection. Pure.
 *
 * A desktop's jobs need as much access as reading its chats, and show less below full access; a project's tasks need
 * full access. They are two guards, and neither reads anything for the other. Each is a latch (latch.ts) with a connection that passes nothing while it isn't open. So:
 *
 * - Lost access stays lost. Silence after it opens nothing, no request leaves meanwhile, and an answer from before counts no more.
 * - Another level than the one a person opened this with is another view: it ends, and reads again after a press.
 * - What one of these requests hears before the lists do counts at once, and makes the app read its lists again.
 */
import { endsAccess, type Contact } from "../../../shared/deviceRuns/index.ts";
import { problemOf, type DesktopClient, type Level, type LinkRequest, type LinkResponse, type NodeLink } from "../../../shared/node/index.ts";
import { createRivendellJobsClient, type RivendellJobsClient } from "../../../shared/rivendellJobs/index.ts";
import { createTasks, type TasksBook } from "../../../shared/rivendellTasks/index.ts";
import { covers, createLatch, type Latch } from "./latch.ts";

/** What a request heard about this phone there: it is out (a refusal, or another machine), or it has this much access and no more. */
type Heard = "out" | Level;
export interface Guard {
  link: NodeLink;
  /** "new": not known yet. "ask": it is back or its access changed, and a press (`enter`) reads it anew. */
  state(nodeId: string): ReturnType<Latch["state"]>;
  enter(nodeId: string): boolean;
  hear(nodeId: string, h: Heard): void;
  saw(nodeId: string): void;
  forget(nodeId: string): void;
  subscribe(f: () => void): () => void;
  version(): number;
}
interface GuardOptions {
  link: NodeLink; needs: Level;
  /** The same object until that desktop is heard of again. */
  contact(nodeId: string): Contact;
  /** Every guard has to hear it, this one too. */
  tell(nodeId: string, h: Heard): void;
  /** Read that desktop's lists again. */
  onLost?(nodeId: string): void;
  /** All that was read before is over. */
  ended?(nodeId: string): void;
}

const LEVELS: readonly unknown[] = ["run", "work", "admin"];
const fail = (code: string) => Object.assign(new Error("this phone may not see that now"), { code });
/** These say what a phone may do at all. Any other route here that is refused only needs more access. */
const COMMON = /^\/node\/(?:info|api\/sessions)(?![\w-])/;

export function createGuard(o: GuardOptions): Guard {
  const latch = createLatch(o.contact, o.needs), ages = new Map<string, number>(), seen = new Map<string, Level>(), told = new Map<string, string>(), asks = new Set<string>(), subs = new Set<() => void>();
  let version = 0;
  const changed = () => { version++; for (const f of [...subs]) f(); };
  latch.subscribe(changed);
  const ageOf = (id: string) => ages.get(id) ?? 0, end = (id: string) => { ages.set(id, ageOf(id) + 1); o.ended?.(id); };
  const state: Guard["state"] = (id) => { const s = latch.state(id); return s === "open" && asks.has(id) ? "ask" : s; };
  const again = (id: string) => { asks.add(id); end(id); changed(); };

  function heard(r: LinkRequest, got: LinkResponse): Heard | null {
    if (got.status === 401) return "out";
    if (got.status === 403) return COMMON.test(r.path) ? "out" : "work";
    const b = r.path === "/node/info" && got.status === 200 && typeof got.body === "object" ? got.body as { id?: unknown; level?: unknown } | null : null;
    return !b ? null : b.id !== r.nodeId ? "out" : LEVELS.includes(b.level) ? b.level as Level : null;
  }

  return {
    state,
    link: { async request(r) {
      const id = r.nodeId, age = ageOf(id), late = () => age !== ageOf(id) || state(id) !== "open";
      if (state(id) !== "open") throw fail("not_sent");
      let got: LinkResponse;
      try { got = await o.link.request(r); } catch (e) {
        if (!late() && endsAccess(problemOf(e, false))) { o.tell(id, "out"); o.onLost?.(id); }
        throw e;
      }
      if (late()) throw fail("no_reply");
      const h = heard(r, got), known = o.contact(id).desktop?.rights.level;
      if (!h) return got;
      o.tell(id, h);
      if (h !== known) o.onLost?.(id);
      // Refused: its client says it in its own words. This phone's own level, but another one than was opened: that view is over.
      if (got.status !== 200) return got;
      if (h !== known && state(id) === "open") again(id);
      if (late()) throw fail(h === "out" ? "wrong_machine" : "no_reply");
      return got;
    } },
    enter(id) {
      if (state(id) !== "ask") return state(id) === "open";
      if (latch.state(id) === "ask") latch.enter(id);
      asks.delete(id);
      changed();
      return state(id) === "open";
    },
    hear(id, h) { if ((h === "out" || !covers(h, o.needs)) && latch.shut(id)) end(id); },
    saw(id) {
      if (latch.saw(id)) end(id);
      const level = o.contact(id).desktop?.rights.level, had = seen.get(id);
      if (level) seen.set(id, level);
      if (level && had && had !== level && state(id) === "open") again(id);
      const now = state(id);
      if (told.get(id) !== now) { told.set(id, now); changed(); }
    },
    forget(id) { asks.delete(id); seen.delete(id); told.delete(id); end(id); latch.forget(id); changed(); },
    subscribe(f) { subs.add(f); return () => { subs.delete(f); }; },
    version: () => version,
  };
}

export type Gate = { state: "open" } | { state: "shut" | "ask"; why: string };
export interface Rivendell {
  jobs: Pick<Guard, "state" | "enter" | "subscribe" | "version"> & {
    /** The same one until that desktop is unpaired. */
    on(nodeId: string): RivendellJobsClient;
    gate(desktop: string, nodeId: string): Gate;
  };
  tasks: Pick<Guard, "state" | "enter" | "subscribe" | "version"> & {
    /** One for the app. It asks only what a person presses for. */
    book: TasksBook;
    gate(desktop: string, nodeId: string): Gate;
  };
  /** Call when anything about that desktop changed. */
  saw(nodeId: string): void;
  /** Unpaired, or paired anew. */
  forget(nodeId: string): void;
}
export interface RivendellOptions {
  link: NodeLink;
  /** A client of that desktop over exactly this link: what it reads has to pass the same guard. */
  over(link: NodeLink, nodeId: string): DesktopClient;
  contact(nodeId: string): Contact;
  onLost?(nodeId: string): void;
}

export function createRivendell(o: RivendellOptions): Rivendell {
  const guards: Guard[] = [], tell = (id: string, h: Heard) => { for (const g of guards) g.hear(id, h); };
  const guard = (needs: Level, ended?: (id: string) => void): Guard => { const g = createGuard({ ...o, needs, tell, ended }); guards.push(g); return g; };
  const jobs = guard("work"), clients = new Map<string, { client: RivendellJobsClient; gone: boolean }>();
  const tasks = guard("admin", (id) => book.forget(id)), over = new Map<string, DesktopClient>();
  const book = createTasks({ link: tasks.link, desktop(id) { let d = over.get(id); if (!d) over.set(id, d = o.over(tasks.link, id)); return d; } });
  const why = (g: Guard, name: string, id: string, what: string, less: string): Gate => {
    const now = g.state(id), { desktop } = o.contact(id);
    if (now === "open") return { state: "open" };
    if (now === "ask") return { state: "ask", why: `What this phone may see on ${name} changed, or ${name} lets it in again. Nothing was read since.` };
    if (now === "new") return { state: "shut", why: `${name} hasn't said yet what this phone may see there.` };
    return { state: "shut", why: desktop && !covers(desktop.rights.level, g === jobs ? "work" : "admin") ? less : `${name} doesn't let this phone in now, so nothing of its ${what} is shown or asked.` };
  };
  return {
    jobs: {
      state: jobs.state, enter: jobs.enter, subscribe: jobs.subscribe, version: jobs.version,
      gate: (name, id) => why(jobs, name, id, "Rivendell jobs", `Rivendell jobs need this phone to read ${name}'s chats, and it may not. Its owner can change that there, under Settings, Nodes.`),
      on(id) {
        let c = clients.get(id);
        if (!c) {
          const mine = { gone: false } as { client: RivendellJobsClient; gone: boolean }, link: NodeLink = { request: (r) => (mine.gone ? Promise.reject(fail("not_sent")) : jobs.link.request(r)) };
          mine.client = createRivendellJobsClient(link, o.over(link, id));
          clients.set(id, c = mine);
        }
        return c.client;
      },
    },
    tasks: {
      state: tasks.state, enter: tasks.enter, subscribe: tasks.subscribe, version: tasks.version, book,
      gate: (name, id) => why(tasks, name, id, "Rivendell tasks", `Rivendell tasks need full access to ${name}, and this phone has less. Its owner can change that there, under Settings, Nodes.`),
    },
    saw(id) { for (const g of guards) g.saw(id); },
    forget(id) { const c = clients.get(id); if (c) c.gone = true; clients.delete(id); over.delete(id); for (const g of guards) g.forget(id); },
  };
}
