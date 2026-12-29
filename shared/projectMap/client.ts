/**
 * One desktop's code maps, over the same `NodeLink` as shared/node. It only reads.
 *
 * What names a folder is the pinned desktop the request goes to and the `project` key in it, made from
 * the path in that desktop's own list of checkouts. The desktop resolves that key and no other, and
 * refuses one that isn't there. Its answers name no folder. So:
 *  - a map counts only if, after it came, a full second look finds the same path, key and branch in
 *    the list, and the same state behind that key;
 *  - a checkout that is gone, or on another branch, is "moved". Nothing goes on in another folder.
 *
 * The commit is no proof of the folder: a worktree starts at its main checkout's. The state's `head` is
 * compared with the list's only to refuse two answers that contradict each other.
 */
import { problemOf, type NodeLink } from "../node/index.ts";
import { keyOf, placeOf, placesOf, sameCommit, samePlace, type MapPlace, type PlaceSource } from "./places.ts";
import { readMap, type CodeMap } from "./read.ts";
import { isState, MAP_ROUTES, type MapStateWire, type MapToolWire } from "./wire.ts";

export interface MapProblem {
  /**
   * shared/node's kinds, and: "unavailable" an older desktop, or an app that can't read a page;
   * "moved" what is there isn't what was on screen; "off" a switch or graphify is missing;
   * "no_page" there is a map but no page of it; "too_big"; "unreadable".
   */
  kind: string; message: string; why?: string;
}
export type MapResult<T> = { ok: true; value: T } | { ok: false; problem: MapProblem };

/** Why there is no map to use there. "switch": the machine's own switch. */
export type OffWhy = "project" | "switch" | "missing" | "installing" | "unknown";
export interface Look {
  nodeId: string; project: string;
  places: readonly MapPlace[];
  /** The one that was asked about. */
  place: MapPlace;
  state: MapStateWire;
  /** Null when the map can be used. */
  off: OffWhy | null;
}

/** Which folder: null for the project's own. A worktree is picked on the branch it was shown on, and is "moved" on another. `folder`: the checkout a chat works in, as its desktop named that folder; null there: it didn't. */
export type Pick = { path: string; branch: string | null } | { folder: string | null } | null;
export interface MapClient {
  readonly nodeId: string;
  look(project: string, pick: Pick): Promise<MapResult<Look>>;
  open(look: Look): Promise<MapResult<CodeMap>>;
}

/** graph.html of graphify's 5,000 items is a few MB. */
export const PAGE_MAX = 12 * 1024 * 1024;

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const no = (kind: string, message: string, why?: string): { ok: false; problem: MapProblem } => ({ ok: false, problem: { kind, message, ...(why ? { why } : {}) } });
const MOVED = "The map or its folder changed in the meantime. Look again.";

/** As shared/node reads a refusal, with this area's own words. */
function refusal(status: number, body: unknown): MapProblem {
  const b = isObject(body) ? body : {}, message = typeof b.error === "string" && b.error ? b.error : `HTTP ${status}`;
  if (status === 401) return { kind: "refused", why: ["unpaired", "network", "clock"].find((w) => w === b.why) ?? "signature", message };
  if (status === 403) return { kind: "access", message };
  if (status === 404) return { kind: "unavailable", message };
  if (status === 400 && message === "invalid project") return { kind: "not_found", message };
  if (status >= 400 && status < 500) return { kind: "invalid", message };
  return { kind: "desktop", message };
}

/** Whether two looks found the same folder, and the same map in it. */
export const sameMap = (a: Look, b: Look): boolean => samePlace(a.place, b.place) && a.place.head === b.place.head && a.off === b.off
  && (["available", "exists", "built_commit", "built_at", "head", "building"] as const).every((k) => a.state[k] === b.state[k]);

const decode = (base64: string): string | null => {
  // Hermes and Node have it; contract/'s types don't. The JSON in the page is plain ASCII, so bytes are characters.
  const atob = (globalThis as { atob?: (s: string) => string }).atob;
  try { return atob ? atob(base64) : null; } catch { return null; }
};

export function createMapClient(link: NodeLink, source: PlaceSource): MapClient {
  const { nodeId } = source;

  async function ask<T>(path: string, check: (b: Record<string, unknown>) => boolean): Promise<MapResult<T>> {
    let got;
    try {
      got = await link.request({ nodeId, method: "GET", path: `/node/api/${path}` });
    } catch (e) {
      const p = problemOf(e, false);
      return no(p.kind, p.message);
    }
    if (got.status !== 200) return { ok: false, problem: refusal(got.status, got.body) };
    return isObject(got.body) && check(got.body) ? { ok: true, value: got.body as T } : no("desktop", "an answer this app can't read");
  }
  const at = (route: string, place: MapPlace): string => `${route}?project=${encodeURIComponent(place.key)}`;

  async function look(project: string, pick: Pick): Promise<MapResult<Look>> {
    const chat = pick && "folder" in pick ? pick : null, exact = pick && !("folder" in pick) ? pick : null;
    if (chat && chat.folder === null) return no("moved", "The desktop hasn't said which folder this chat works in.");
    const list = await source.projects();
    if (!list.ok) return list;
    const own = list.value.projects.find((p) => p.key === project), { base } = list.value;
    if (!own) return no("not_found", "This project isn't there any more.");
    // The projects folder itself is a folder the routes take, and it is no project.
    if (!/^\/[^/]/.test(project) || own.path === base || keyOf(base, own.path) !== project) return no("invalid", "This is not a single project.");
    const trees = await source.checkouts(project);
    if (!trees.ok) return trees;
    const v = trees.value;
    if (list.value.nodeId !== nodeId || v.nodeId !== nodeId || v.project !== project || v.checkouts.some((c) => c.nodeId !== nodeId || c.project !== project)) return no("mismatch", "That answer was about another desktop or project.");
    const places = placesOf(nodeId, project, base, own.path, v), place = exact ? places.find((p) => p.path === exact.path) : chat ? placeOf(places, chat.folder) : places[0];
    if (!place && chat) return no("moved", "This chat works in a folder that isn't one of the project's checkouts now.");
    if (!place) return no("moved", "That worktree isn't there any more.");
    if (exact && place.branch !== exact.branch) return no("moved", `That folder is on ${place.branch ?? "no branch"} now, not on ${exact.branch ?? "no branch"}. Pick it again.`);
    if (!place.usable) return no("invalid", "The desktop doesn't let a device work in that folder.");
    const got = await ask<MapStateWire>(at(MAP_ROUTES.state, place), isState);
    if (!got.ok) return got;
    const state = got.value;
    // Refuses only: agreeing says nothing about the folder.
    if (place.head && !(state.head && sameCommit(place.head, state.head))) return no("moved", MOVED);
    let off: OffWhy | null = null;
    if (!state.available) {
      const tool = state.repo_on ? await ask<MapToolWire>(MAP_ROUTES.tool, (b) => typeof b.installed === "boolean") : null;
      off = !tool ? "project" : !tool.ok ? "unknown" : tool.value.installed ? "switch" : tool.value.state === "running" ? "installing" : "missing";
    }
    return { ok: true, value: { nodeId, project, places, place, state, off } };
  }
  const own = (l: Look): boolean => l.nodeId === nodeId && l.place.nodeId === nodeId && l.place.project === l.project;
  const usable = (l: Look): MapProblem | null => (!own(l) ? { kind: "mismatch", message: "That map is another desktop's." }
    : l.off ? { kind: "off", message: "The map is off there." } : !l.state.exists ? { kind: "moved", message: "There is no map yet." }
      : l.state.building ? { kind: "conflict", message: "The map is being made. Wait until it is done." } : null);

  return {
    nodeId, look,
    async open(l) {
      const stop = usable(l);
      if (stop) return { ok: false, problem: stop };
      if (!link.bytes) return no("unavailable", "This app can't read a map yet.");
      let got;
      try {
        got = await link.bytes({ nodeId, path: `/node/api/${at(MAP_ROUTES.page, l.place)}`, maxBytes: PAGE_MAX });
      } catch (e) {
        const p = problemOf(e, false);
        return no(p.kind, p.message);
      }
      if (got.status === 413) return no("too_big", "The map's page is too large for this phone.");
      if (got.status === 404) return no("no_page", "There is a map, but no page of it.");
      if (got.status !== 200 || !("base64" in got)) return { ok: false, problem: refusal(got.status, "body" in got ? got.body : null) };
      const page = decode(got.base64), map = page === null ? null : readMap(page);
      if (!map) return no("unreadable", "The map's page isn't in a form this app knows.");
      // The whole look again, list and all: the state alone wouldn't show a branch that changed.
      const now = await look(l.project, l.place);
      return !now.ok ? now : sameMap(l, now.value) ? { ok: true, value: map } : no("moved", MOVED);
    },
  };
}
