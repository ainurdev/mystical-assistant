/* What the app's own requests already showed of each paired desktop, for the self-check.

   It listens and doesn't ask: `watch` wraps the connection, and every answer or failure that passes
   leaves a small note with its time. So opening the page sends nothing, and nothing here can differ
   from what the rest of the app was told. `check` is the one thing that asks: on a tap, two reads
   the lists make anyway (GET /node/info, then GET projects), at that one desktop.

   Kept: words from fixed lists, a version that looks like one, times. Never an address, a name, a
   desktop's error text or a body. In memory only: after a restart of the app nothing is known.

   What may not count:
    - an answer to an older question than the one already noted;
    - one to a question from before an unpairing or a new pairing (`clear`);
    - a failure the app made itself by closing its connections (`cut`);
    - silence on one route, beyond that route. Only "nothing was sent" speaks for the connection. */
import { createDesktopClient, problemOf, type DesktopClient, type Feature, type Level, type LinkRequest, type LinkResponse, type NodeLink, type Problem, type RefusalWhy } from "../../../shared/node/index.ts";
import { createStore, type Store } from "../pairing/store.ts";

/** Why a desktop can't be used, without the message, which can name an address. */
export interface Trouble { kind: Problem["kind"]; why?: RefusalWhy }
/** What it said of itself and of this phone. */
export interface Said {
  level: Level;
  /** Null: it doesn't say, or not in a form this app reads. No desktop of today says it. */
  version: string | null;
  features: readonly Feature[];
  /** False: an older Mystical, with one network setting for all its devices. */
  perDevice: boolean;
  appTooOld: boolean;
}
/** Behind the door that answers a phone is the part that has the chats. "down": the door says that part doesn't
 *  answer it. "silent": no whole answer to the project list. "fault": an answer to it, but not a list. */
export type Service = "runs" | "down" | "silent" | "fault";
export interface Noted<T> { value: T; /** Milliseconds since the epoch. */ at: number; /** Which question it answers. */ turn: number }
export interface Evidence {
  link?: Noted<"ok" | Trouble>;
  said?: Noted<Said>;
  service?: Noted<Service>;
  asking?: boolean;
}

export interface AppChecks extends Store<Readonly<Record<string, Evidence>>> {
  /** The same connection, listened to. Put it right on the native one, under every other wrapper: a request the app itself refuses isn't news of a desktop. */
  watch(link: NodeLink): NodeLink;
  /** Ask this one desktop again. A second tap while it asks does nothing. */
  check(id: string, desktop: Pick<DesktopClient, "connect" | "projects">): Promise<void>;
  /** Call it just before the app closes its connections by itself. */
  cut(): void;
  /** Forgotten or paired anew: one desktop, or all with null. */
  clear(id: string | null): void;
}

const INFO = "/node/info", API = "/node/api/", LIST = "/node/api/projects";
/** The node port's own words when its dashboard doesn't take the request (bridge/node_peer.py _forward at 89bc66d1). What follows them is an error's text and isn't kept. */
const DOWN = /^this node's dashboard isn't answering\b/;
const VERSION = /^v?\d{1,4}(\.\d{1,5}){1,2}([-+][0-9A-Za-z.-]{1,24})?$/;
const CONNECTION: readonly Problem["kind"][] = ["unreachable", "wrong_machine", "address", "refused", "not_paired"];
export const gone = (t: Trouble): boolean => t.kind === "not_paired" || (t.kind === "refused" && t.why === "unpaired");
const bare = (p: Problem): Trouble => (p.kind === "refused" ? { kind: p.kind, why: p.why } : { kind: p.kind });
const field = (body: unknown, key: string): unknown => (body && typeof body === "object" ? (body as Record<string, unknown>)[key] : undefined);

export function createAppChecks(now: () => number = Date.now): AppChecks {
  const store = createStore<Readonly<Record<string, Evidence>>>({});
  const eras = new Map<string, number>();
  let turns = 0, cuts = 0, all = 0;
  const era = (id: string) => `${all}/${eras.get(id) ?? 0}`;
  const at = (id: string): Evidence => store.get()[id] ?? {};
  const set = (id: string, part: Evidence) => store.set({ ...store.get(), [id]: { ...at(id), ...part } });

  interface Question { id: string; path: string; turn: number; era: string; cuts: number }
  const newer = (q: Question, had: Noted<unknown> | undefined) => !had || q.turn > had.turn;

  function link(q: Question, value: "ok" | Trouble): void {
    if (!newer(q, at(q.id).link)) return;
    const noted = { value, at: now(), turn: q.turn };
    // Off its list: what it let this phone do is over, and so is what was known of it.
    set(q.id, value !== "ok" && gone(value) ? { link: noted, said: undefined, service: undefined } : { link: noted });
  }
  function service(q: Question, value: Service): void {
    if (newer(q, at(q.id).service)) set(q.id, { service: { value, at: now(), turn: q.turn } });
  }

  /** The shared client reads this one answer again, so what counts as an answer is decided in one place. */
  async function hello(q: Question, got: LinkResponse): Promise<void> {
    const read = await createDesktopClient({ request: () => Promise.resolve(got) }, q.id).connect();
    if (era(q.id) !== q.era) return;
    if (!read.ok) return link(q, bare(read.problem));
    link(q, "ok");
    const { info, version, features, perDeviceNetwork, appTooOld } = read.value;
    if (newer(q, at(q.id).said)) set(q.id, { said: { at: now(), turn: q.turn, value: {
      level: info.level, version: version && VERSION.test(version) ? version : null, features: [...features], perDevice: perDeviceNetwork, appTooOld } } });
  }

  async function heard(q: Question, got: LinkResponse): Promise<void> {
    if (era(q.id) !== q.era) return;
    if (q.path === INFO || got.status === 401) return hello(q, got);
    if (!q.path.startsWith(API)) return;
    const had = at(q.id).link?.value, list = q.path === LIST;
    if (got.status === 200) {
      // An answer that couldn't be read stands until /node/info itself can be.
      if (!had || had === "ok" || CONNECTION.includes(had.kind)) link(q, "ok");
      if (list) service(q, Array.isArray(field(got.body, "projects")) ? "runs" : "fault");
      else if (at(q.id).service?.value !== "fault") service(q, "runs");
    } else if (got.status === 502 && DOWN.test(String(field(got.body, "error") ?? ""))) service(q, "down");
    else if (list && got.status >= 500) service(q, "fault");
  }

  function missed(q: Question, e: unknown, write: boolean): void {
    if (era(q.id) !== q.era || cuts !== q.cuts) return;
    const code = (e as { code?: unknown } | null | undefined)?.code, p = problemOf(e, write);
    if (code === "wrong_machine" || code === "address" || code === "not_paired" || code === "not_sent" || (q.path === INFO && !write)) link(q, bare(p));
    else if (q.path === LIST && !write) service(q, "silent");
  }

  return {
    get: store.get, subscribe: store.subscribe,
    watch(to) {
      const made: NodeLink = {
        async request(r: LinkRequest) {
          const q: Question = { id: r.nodeId, path: r.path.split("?", 1)[0]!, turn: ++turns, era: era(r.nodeId), cuts };
          let got: LinkResponse;
          try { got = await to.request(r); } catch (e) { missed(q, e, r.method === "POST"); throw e; }
          // Whatever a desktop sent, a note that can't be made takes nothing from who asked.
          await heard(q, got).catch(() => {});
          return got;
        },
      };
      if (to.bytes) made.bytes = (r) => to.bytes!(r);
      if (to.upload) made.upload = (r) => to.upload!(r);
      return made;
    },
    async check(id, desktop) {
      if (at(id).asking) return;
      const of = era(id), then = cuts;
      set(id, { asking: true });
      try {
        const got = await desktop.connect();
        if (got.ok && era(id) === of && cuts === then) await desktop.projects();
      } finally {
        if (era(id) === of) set(id, { asking: false });
      }
    },
    cut() { cuts++; },
    clear(id) {
      if (id === null) { all++; return store.set({}); }
      eras.set(id, (eras.get(id) ?? 0) + 1);
      const { [id]: _, ...rest } = store.get();
      store.set(rest);
    },
  };
}
