/**
 * What each desktop's newest chat list said about whose chat each one is, as it said it: a field that
 * isn't there and one that is null mean different things (#102 chatKind). No title, folder or words.
 * With #104's `sessions.rawRows` in the app, use that and leave this out.
 */
import type { LinkRequest, LinkResponse, NodeLink } from "../node/index.ts";

const KEPT = ["id", "origin", "mirror", "device", "team"];
const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

export function keepRows(under: NodeLink): { link: NodeLink; of(nodeId: string): readonly unknown[] | null; forget(nodeId: string): void } {
  const rows = new Map<string, readonly unknown[]>(), eras = new Map<string, number>();
  const link: NodeLink = {
    async request(r: LinkRequest): Promise<LinkResponse> {
      const list = r.method === "GET" && r.path.split("?")[0] === "/node/api/sessions", era = eras.get(r.nodeId);
      const got = await under.request(r);
      if (!list || eras.get(r.nodeId) !== era) return got;
      if (got.status === 401 || got.status === 403) rows.delete(r.nodeId);
      else if (got.status === 200 && isObject(got.body) && Array.isArray(got.body.sessions)) {
        rows.set(r.nodeId, got.body.sessions.filter(isObject).map((s) => Object.fromEntries(KEPT.filter((k) => k in s).map((k) => [k, s[k]]))));
      }
      return got;
    },
  };
  if (under.bytes) link.bytes = (r) => under.bytes!(r);
  return { link, of: (id) => rows.get(id) ?? null, forget(id) { rows.delete(id); eras.set(id, (eras.get(id) ?? 0) + 1); } };
}
