// The Sort your folders card's logic (docs/superpowers/specs/workspace-folders.md §5),
// pure so sortfolders.check.ts can pin it. propose() turns the bridge's discovery
// (bridge/folderscan.discover) into one row per top folder with a proposed workspace,
// and the folders inside it as rows that follow the top unless they already answer
// otherwise. toRules() turns the rows the user settled back into folder rules: one per
// top, one per exception, each "new:<Name>" a workspace made once.
//
// Proposals, in order: what the bridge already answers (a rule or assignment); a temp
// area → Hidden; the projects root → the default workspace; a workspace named like the
// folder; a folder of 3+ projects → a new workspace of its name; else the default.

import type { FolderRule, Workspace } from "../api.ts";

export type DiscoveredProject = { key: string; folder: string; path: string; sessions: number; last: number; workspace: string };
export type DiscoveredTop = {
  path: string; label: string; temp: boolean; base?: boolean; projects: DiscoveredProject[];
  sessions: number; last: number; workspace: string; placed: boolean;
};
export type Discovery = { tops: DiscoveredTop[]; unplaced: number; snoozed_hit: boolean };

/** target: a workspace id, "hidden", or "new:<Name>". keys: the projects under it. */
export type Row = {
  path: string; label: string; target: string; proposed: string; children: Row[];
  projects: number; sessions: number; keys: string[];
};

type SetLike = { workspaces: { id: string; name: string }[]; assign: Record<string, string>; folders?: FolderRule[] };

const DEFAULT = "default";
export const HOME_TOP = "~";      // a rule can't take your whole home: its projects are assigned
const last = (p: string) => p.split("/").filter(Boolean).pop() ?? p;
const titled = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function proposeTop(t: DiscoveredTop, set: SetLike): string {
  if (t.placed || t.workspace !== DEFAULT) return t.workspace;
  if (t.temp) return "hidden";
  if (t.base || t.path === HOME_TOP) return DEFAULT;
  const name = last(t.path).toLowerCase();
  const named = set.workspaces.find((w) => w.name.toLowerCase() === name);
  if (named) return named.id;
  return t.projects.length >= 3 ? `new:${titled(last(t.path))}` : DEFAULT;
}

/** One row per top. Its children: a folder holding 2+ projects folds into one row, every
 *  other project is a row of its own. A child keeps an answer of its own (its rule or
 *  assignment differs from the top's), else follows the top's proposal. */
export function propose(d: Discovery, set: SetLike): Row[] {
  return d.tops.map((t) => {
    const target = proposeTop(t, set);
    const follow = (ps: DiscoveredProject[]) => {
      const own = new Set(ps.map((p) => p.workspace));
      const w = own.size === 1 ? [...own][0] : t.workspace;
      return w !== t.workspace ? w : target;
    };
    const bySeg = new Map<string, DiscoveredProject[]>();
    for (const p of t.projects) {
      if (!p.path.startsWith(t.path + "/")) continue;          // the top's own folder: the top row
      const seg = p.path.slice(t.path.length + 1).split("/")[0];
      bySeg.set(seg, [...(bySeg.get(seg) ?? []), p]);
    }
    const children: Row[] = [];
    for (const [seg, ps] of bySeg) {
      const fold = ps.length >= 2;
      const groups = fold ? [ps] : ps.map((p) => [p]);
      for (const g of groups) {
        const path = fold ? `${t.path}/${seg}` : g[0].path;
        const w = follow(g);
        children.push({
          path, label: fold ? `${seg}/` : (path.startsWith(t.path + "/") ? path.slice(t.path.length + 1) : path),
          target: w, proposed: w, children: [], projects: g.length,
          sessions: g.reduce((n, p) => n + p.sessions, 0), keys: g.map((p) => p.key),
        });
      }
    }
    children.sort((a, b) => a.label.localeCompare(b.label));
    return {
      path: t.path, label: t.label, target, proposed: target, children,
      projects: t.projects.length, sessions: t.sessions, keys: t.projects.map((p) => p.key),
    };
  });
}

/** The settled rows as the whole workspace set to save. Every top gets a rule, the
 *  default workspace included, since a rule is how the bridge knows it was answered; a child gets one when it differs
 *  from its top, and a child brought back in line drops its old exception. Rules the
 *  card never showed are kept. The home top can't be ruled: its projects are assigned. */
export function toRules(rows: Row[], set: SetLike, newId: () => string): {
  workspaces: Workspace[]; assign: Record<string, string>; folders: FolderRule[];
} {
  const made = new Map<string, string>();
  const id = (t: string) => {
    if (!t.startsWith("new:")) return t;
    if (!made.has(t)) made.set(t, newId());
    return made.get(t)!;
  };
  const had = new Map((set.folders ?? []).map((r) => [r.path, r.ws]));
  const touched = new Set<string>();
  const rules: FolderRule[] = [];
  const assign = { ...set.assign };
  for (const r of rows) {
    if (r.path === HOME_TOP) {
      for (const k of r.keys) assign[k] = id(r.target);
    } else {
      touched.add(r.path);
      rules.push({ path: r.path, ws: id(r.target) });   // Default too: an answer, so the card stays away
    }
    for (const c of r.children) {
      if (c.path === HOME_TOP) continue;
      touched.add(c.path);
      if (c.target !== r.target) rules.push({ path: c.path, ws: id(c.target) });
    }
  }
  const news = [...made].map(([t, wid]) => ({ id: wid, name: t.slice(4), image: null }));
  return {
    workspaces: [...set.workspaces.map((w) => ({ image: null, ...w })), ...news] as Workspace[],
    assign,
    folders: [...rules, ...(set.folders ?? []).filter((f) => !touched.has(f.path))],
  };
}
