/** Nodes: other machines running Mystical that this one paired with (bridge/node_trust.py).
 *
 *  Two things live here, both pure enough to check (nodes.check.ts):
 *  - The Settings page's node switcher. While a node is picked there, the settings reads and
 *    writes go to that node instead (`viaNode`): /local/accounts becomes
 *    /local/nodes/<id>/api/accounts, which this bridge forwards through the node port. Only the
 *    settings routes (SETTINGS_ROUTES): the session list, the transcript and everything else
 *    behind the modal stay this machine's.
 *  - Merging the projects every node has into one list, a project on two machines once
 *    (`mergeProjects`), matched by its GitHub remote, else by its path.
 *
 *  shortcut: a read the main page also polls (accounts, profiles) answers with the node's data
 *  while the switcher is on a node; the modal covers the page meanwhile, and switching back
 *  drops those reads (SETTINGS_ROUTES) so they're read again here. */

import type { ProjectMark } from "../api.ts";

export type NodeLevel = "run" | "work" | "admin";
export type NodeReach = "off" | "lan" | "tailscale" | "both";

export interface NodeAccess {
  reach: NodeReach;
  who: "mine" | "invited";
  level: NodeLevel;
  managed: boolean;
  telegram: boolean | null;
  port: number;
}
export interface NodePeer { id: string; name: string; level: NodeLevel; kind?: "mine" | "guest"; paired?: number; seen?: number }
export interface NodeRemote {
  id: string; name: string; host: string; port: number; transport: "lan" | "tailscale";
  level?: NodeLevel; online?: boolean; fingerprint?: string;
  /** It answered that it doesn't know this device any more: it was removed there. */
  refused?: string;
}
export interface NodesInfo {
  self: {
    id: string; name: string; access: NodeAccess; peers: NodePeer[];
    pairing: { until: number; code?: string } | null;
    revert: { until: number; by: string; previous: NodeAccess } | null;
    fingerprint?: string | null; cert_error?: string;
    /** What stops other devices reaching it on this kind of machine (WSL's NAT, macOS's firewall). */
    warning?: string;
    /** A MacBook only: AWAKE WITH THE LID CLOSED (bridge/node_lid.py). */
    lid?: NodeLid;
  };
  remotes: NodeRemote[];
  prefs: Record<string, { node: string; project: string }>;
  via?: boolean;
}
/** AWAKE WITH THE LID CLOSED, as bridge/node_api.py _lid reads it. */
export interface NodeLid {
  /** The switch. */
  on: boolean;
  /** The one-time sudoers rule is in place. */
  ready: boolean;
  power: "ac" | "battery";
  closed: boolean;
  /** Closing the lid sleeps it: no external display on power. */
  lid_sleeps: boolean;
  /** pmset disablesleep is on now, whoever turned it on. */
  sleep_off: boolean;
  /** This Mac's bridge has sleep off for the lid now. */
  held: boolean;
  error: string | null;
}

/** The AWAKE WITH THE LID CLOSED row's line: what the lid does now, and what the
 *  switch needs first. `asking`: its password prompt is up on that Mac's screen. */
export function lidLine(l: NodeLid, remote: boolean, asking: boolean): string {
  if (asking) return "Waiting for your Mac password…";
  if (l.on && l.ready) {
    if (l.power === "battery") return "On battery: closing the lid sleeps it, as always. Plugged in, it won't.";
    return l.held
      ? "Plugged in: closing the lid won't sleep it. On battery it sleeps as always."
      : "Plugged in: turning sleep off for the lid…";
  }
  const what = "While it's plugged in, closing the lid won't sleep it. On battery it sleeps as always.";
  const step = l.ready ? "" : remote
    ? " The first time takes that Mac's password: on it, Settings ▸ Nodes, or mystical lid on in a terminal there."
    : " The first time asks for your Mac password.";
  const typed = l.sleep_off && !l.on
    ? " Sleep is off altogether now (pmset disablesleep 1), on battery too: on, this takes that over."
    : "";
  return what + step + typed;
}

export interface FoundNode {
  id: string; name: string; host: string; port: number; transport: "lan" | "tailscale";
  pairing?: boolean; paired?: boolean;
}
export interface NodeProjects {
  nodes: Record<string, {
    name: string; online: boolean; error?: string;
    projects: string[]; remotes: Record<string, string>; names: Record<string, string>;
    /** What it hides from its sidebar, and its projects' marks (logos by its own names).
     *  Absent from an older bridge. */
    hidden?: string[]; marks?: Record<string, ProjectMark>;
    /** Its projects folder and home there (lib/projectpath). Absent from an older bridge. */
    base?: string | null; home?: string | null;
  }>;
}

/** The settings routes the switcher sends to a node: what Settings reads and writes. */
export const SETTINGS_ROUTES = [
  "/local/accounts", "/local/acp/", "/local/profiles", "/local/envsettings", "/local/aifeatures",
  "/local/savers", "/local/integrations", "/local/startup", "/local/storage", "/local/usage-sharing",
  "/local/mcp", "/local/experimental", "/local/flows", "/local/nodes", "/local/notices/prefs",
  "/local/project/profile", "/local/rules", "/local/plugins", "/local/skills", "/local/toolsets",
  // AI MANAGEMENT's fallback policy and council seats, INTEGRATIONS' Rivendell (its devices too).
  "/local/policy/default", "/local/council/settings", "/local/rivendell", "/local/telegram/hold",
  // PROJECTS (its settings, marks, outside roots, lessons, helper profile) and WORKSPACES.
  // WORKSPACES is not one: this window's sidebar keeps this machine's set (lib/workspaces), so
  // the page writes a node's through that node's own path (saveNodeWorkspaces).
  "/local/project/settings", "/local/project/helper", "/local/project-mark", "/local/roots", "/local/learn",
  // AGENT TOOLS: the grid, its policy, rules' log, hooks, .mystical/, shared servers and skills.
  "/local/agent-tools", "/local/tool-policy", "/local/hooks", "/local/mystical-dir", "/local/mcp-share",
  "/local/skill-share",
  // MOVE: export and import run on that machine, with its files.
  "/local/move/",
];

export function isSettingsRoute(path: string): boolean {
  const bare = path.split("?")[0];
  return SETTINGS_ROUTES.some((r) => (r.endsWith("/") ? bare.startsWith(r) : bare === r || bare.startsWith(r + "/")));
}

let picked: string | null = null;

/** The node the Settings page is on, or null for this machine. */
export const settingsNode = () => picked;
export function setSettingsNode(id: string | null): void {
  picked = id || null;
}

/** Where a request for `path` goes: a settings route goes to the picked node. Paths already
 *  under /local/nodes/<id>/api/ and every non-settings route are left alone. */
export function viaNode(path: string, node: string | null = picked): string {
  if (!node || !path.startsWith("/local/") || path.startsWith("/local/nodes/")) return path;
  if (path === "/local/nodes" || path.startsWith("/local/nodes?")) return `/local/nodes/${node}/api/nodes${path.slice("/local/nodes".length)}`;
  if (!isSettingsRoute(path)) return path;
  return `/local/nodes/${node}/api/${path.slice("/local/".length)}`;
}

/** A project key for a project only a node has: "@<node>/<its path there>". */
export const remoteKey = (node: string, rel: string) => `@${node}${rel.startsWith("/") ? rel : "/" + rel}`;
export function splitRemoteKey(key: string): { node: string; rel: string } | null {
  if (!key.startsWith("@")) return null;
  const i = key.indexOf("/");
  if (i < 2) return null;
  return { node: key.slice(1, i), rel: key.slice(i) };
}

/** One row per project across machines. `on` maps each node that has it (this machine as "")
 *  to its path there; `key` is this machine's path when it has one, else the remote key.
 *  A machine with two clones of one repo keeps the first listed in `on` (where a new chat there
 *  starts) and the rest in `also`, so a chat in either finds this row (`holds`). */
export interface MergedProject { key: string; name: string; on: Record<string, string>; slug?: string; also?: Record<string, string[]> }

/** Whether `p` is the row for the project at `rel` on `node` ("" for this machine). */
export const holds = (p: MergedProject, node: string, rel: string): boolean =>
  p.on[node] === rel || !!p.also?.[node]?.includes(rel);

const addPath = (row: MergedProject, node: string, rel: string) => {
  if (!(node in row.on)) row.on[node] = rel;
  else if (row.on[node] !== rel) (row.also ??= {})[node] = [...(row.also[node] ?? []), rel];
};

export function mergeProjects(
  local: { projects?: string[]; remotes?: Record<string, string>; names?: Record<string, string> } | undefined,
  nodes: NodeProjects["nodes"] | undefined,
): MergedProject[] {
  const out: MergedProject[] = [];
  const bySlug = new Map<string, MergedProject>();
  const byRel = new Map<string, MergedProject>();
  const base = (rel: string) => rel.split("/").filter(Boolean).pop() ?? rel;
  for (const rel of local?.projects ?? []) {
    const slug = local?.remotes?.[rel];
    const row: MergedProject = { key: rel, name: local?.names?.[rel] ?? base(rel), on: { "": rel }, slug };
    out.push(row);
    // shortcut: two clones here stay two rows (each is a key of its own: this machine's path),
    // only another machine's second clone folds in.
    if (slug && !bySlug.has(slug.toLowerCase())) bySlug.set(slug.toLowerCase(), row);
    byRel.set(rel, row);
  }
  for (const [id, n] of Object.entries(nodes ?? {})) {
    for (const rel of n.projects ?? []) {
      const slug = n.remotes?.[rel];
      const same = (slug && bySlug.get(slug.toLowerCase())) || (!slug && byRel.get(rel) && !byRel.get(rel)!.slug ? byRel.get(rel) : undefined);
      if (same) {
        addPath(same, id, rel);
        continue;
      }
      const row: MergedProject = { key: remoteKey(id, rel), name: n.names?.[rel] ?? base(rel), on: { [id]: rel }, slug };
      out.push(row);
      if (slug) bySlug.set(slug.toLowerCase(), row);
    }
  }
  return out;
}

/** The node a new chat in `project` starts on: its "always run on" pick when that node is
 *  paired and has the project, else this machine when it has it, else the first node that does. */
export function defaultNode(p: MergedProject | undefined, prefs: NodesInfo["prefs"] | undefined, paired: string[]): string {
  if (!p) return "";
  const pref = prefs?.[p.key]?.node;
  if (pref && pref in p.on && paired.includes(pref)) return pref;
  if ("" in p.on) return "";
  return Object.keys(p.on).find((id) => paired.includes(id)) ?? "";
}

/** The machines a chat in `project` can run on (the DEVICE rows): this machine when it has the
 *  project, the paired nodes that have it, and always the one it's on now (`current`), even
 *  when that node's projects couldn't be read (it's offline) or it isn't paired any more.
 *  Without that last one, a chat on a node that went away loses its DEVICE row, and with it
 *  the way back here. `row` undefined: the merge doesn't list it, so it's this machine's
 *  unless it's a remote key. */
export function deviceChoices(
  project: string, row: MergedProject | undefined, paired: NodeRemote[], current: string, selfName: string,
): { id: string; label: string; offline?: boolean }[] {
  const here = row ? "" in row.on : !project.startsWith("@");
  const out: { id: string; label: string; offline?: boolean }[] = [
    ...(here ? [{ id: "", label: selfName }] : []),
    ...paired.filter((r) => row && r.id in row.on).map((r) => ({ id: r.id, label: r.name, offline: r.online === false })),
  ];
  if (current && !out.some((n) => n.id === current)) {
    const r = paired.find((x) => x.id === current);
    out.push({ id: current, label: r?.name ?? "a machine no longer paired", offline: true });
  }
  return out;
}

export const LEVEL_LABEL: Record<NodeLevel, string> = {
  run: "Run chats",
  work: "Chats, files, git, terminals",
  admin: "Everything, settings too",
};
export const REACH_LABEL: Record<NodeReach, string> = {
  off: "Nowhere",
  lan: "Local network",
  tailscale: "Tailscale",
  both: "Both",
};
