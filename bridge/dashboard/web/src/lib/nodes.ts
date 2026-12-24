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
/** How one paired device may come in; "both" is the local network and Tailscale. */
export type NodeNetwork = "off" | "lan" | "tailscale" | "both" | "cloudflare";
/** The one way this machine goes to a node. */
export type NodeTransport = "lan" | "tailscale" | "cloudflare";

/** The answers that hold for the whole machine. */
export interface NodeAccess {
  who: "mine" | "invited";
  telegram: boolean | null;
  port: number;
}
export interface NodePeer {
  id: string; name: string; level: NodeLevel; kind?: "mine" | "guest"; paired?: number; seen?: number;
  /** Absent from an older bridge, where one answer holds for every device. */
  network?: NodeNetwork;
  /** It manages this Mystical (level "admin"). */
  manage?: boolean;
  /** It may carry on the owner's chats here, not only the ones it started. */
  owner_chats?: boolean;
  /** The route it last came in over. */
  route?: NodeTransport;
  /** The invitation it paired with. */
  invite?: string;
  /** The device this page is seen from (another machine's page). */
  you?: boolean;
}
export interface NodeRemote {
  id: string; name: string; host: string; port: number; transport: NodeTransport;
  level?: NodeLevel; online?: boolean; fingerprint?: string;
  /** What that machine allows this one, and its address on each network, as it last said. */
  network?: NodeNetwork; addresses?: Partial<Record<NodeTransport, string>>;
  /** It answers and doesn't let this machine in: its words, and why (removed there, or not
   *  over this network). */
  refused?: string; refused_why?: "unpaired" | "network";
  /** Set while its address here was saved without an answer: the last one that worked. */
  before?: { host: string; port: number; transport: NodeTransport };
}
/** This machine's way in through Cloudflare (bridge/node_cloudflare.py): its settings, and how it is. */
export type CloudflareMode = "quick" | "dedicated" | "shared" | "external";
export interface NodeCloudflare {
  on: boolean; mode: CloudflareMode; port: number; tunnel_id: string; credentials_file: string;
  /** The hostname that works now: "" while a quick tunnel has none. */
  hostname: string;
  /** "listening": ready here, and Mystical can't see the tunnel itself. */
  state: "off" | "starting" | "up" | "listening" | "error" | ""; error: string; streams?: number;
}
export interface NodeInvite { id?: string; until: number; code?: string; network?: NodeNetwork; level?: NodeLevel; kind?: "mine" | "guest" }
export interface NodesInfo {
  self: {
    id: string; name: string; access: NodeAccess; peers: NodePeer[];
    pairing: NodeInvite | null;
    /** The last invitation, when it ended with nobody paired. */
    pairing_ended?: { id?: string; why: "expired" | "locked" } | null;
    revert: { until: number; by: string } | null;
    /** Each device has its own network and access. Absent from an older bridge. */
    per_device?: boolean;
    /** Its Cloudflare Tunnel. Absent from an older bridge. */
    cloudflare?: NodeCloudflare;
    addresses?: Partial<Record<NodeTransport, string>>;
    fingerprint?: string | null; cert_error?: string;
    /** What stops other devices reaching it on this kind of machine (WSL's NAT, macOS's firewall). */
    warning?: string;
  };
  remotes: NodeRemote[];
  prefs: Record<string, { node: string; project: string }>;
  via?: boolean;
  /** The Cloudflare address the action made for an invitation or a device. Said this once. */
  address?: string;
}
export interface FoundNode {
  id: string; name: string; host: string; port: number; transport: NodeTransport;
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
export const NETWORK_LABEL: Record<NodeNetwork, string> = {
  off: "Turned off",
  lan: "Local network",
  tailscale: "Tailscale",
  both: "Local network and Tailscale",
  cloudflare: "Cloudflare Tunnel",
};
/** The routes each network stands for (node_trust.NETWORKS). */
const ROUTES: Record<NodeNetwork, NodeTransport[]> = {
  off: [], lan: ["lan"], tailscale: ["tailscale"], both: ["lan", "tailscale"], cloudflare: ["cloudflare"],
};
export const allows = (network: NodeNetwork | undefined, route: NodeTransport | undefined): boolean =>
  !!network && !!route && (ROUTES[network] ?? []).includes(route);

/** What the pairing dialog has picked. `level` is what it goes back to when managing is off:
 *  managing includes everything, so the two can't disagree. */
export interface PairDraft { network: Exclude<NodeNetwork, "off">; level: "run" | "work"; manage: boolean }
export const PAIR_DEFAULT: PairDraft = { network: "lan", level: "run", manage: false };
export const pairLevel = (d: PairDraft): NodeLevel => (d.manage ? "admin" : d.level);
export const pairBody = (d: PairDraft) =>
  ({ action: "pairing_open", network: d.network, level: pairLevel(d), manage: d.manage });

/** What a level lets a device do here, and what it doesn't (node_peer.ALLOW, server.py _via_owns). */
export const LIMITS: Record<NodeLevel, { can: string; cant: string }> = {
  run: {
    can: "Start chats here, follow them and answer their cards",
    cant: "Open files, git or terminals itself, change settings, or continue chats it didn't start",
  },
  work: {
    can: "Start chats here, and use your projects' files, git, terminals and dev servers",
    cant: "Change settings, accounts or other devices, or continue chats it didn't start",
  },
  admin: {
    can: "Everything here: every chat, settings, accounts, and other devices' access",
    cant: "",
  },
};

export type InviteState = "waiting" | "paired" | "expired" | "locked" | "gone";
/** Where the invitation `id` is: still open, used (by which device), or ended. "gone" is one
 *  withdrawn or replaced somewhere else. */
export function inviteState(self: NodesInfo["self"], id: string, now: number): { state: InviteState; peer?: NodePeer } {
  const peer = self.peers.find((p) => p.invite === id);
  if (peer) return { state: "paired", peer };
  if (self.pairing?.id === id) return { state: self.pairing.until * 1000 > now ? "waiting" : "expired" };
  if (self.pairing_ended?.id === id) return { state: self.pairing_ended.why };
  return { state: "gone" };
}

/** What turning a device off leaves alone (bridge/node_api.py stop_device_turns). */
export const OFF_SAYS = "Off: nothing gets in. What it left running here goes on";
/** What removing it stops, and what it doesn't. */
export function removeSays(p: Pick<NodePeer, "name" | "kind">): string {
  const more = p.kind === "guest" ? "" : " A turn it sent in one of your own chats goes on, and so do its shells.";
  return `Remove ${p.name}? It has to pair again to come back. Turns in the chats it started here stop.${more}`;
}

/** Whether an address can be made for a device now: on, with a hostname it answers at. */
export const cloudflareReady = (c?: NodeCloudflare): boolean => !!c?.on && !!c.hostname;

export const MODE_LABEL: Record<CloudflareMode, string> = {
  quick: "Temporary", dedicated: "Its own", shared: "The Mini App's", external: "I run it",
};
export const MODE_SAYS: Record<CloudflareMode, string> = {
  quick: "A Quick Tunnel: no Cloudflare account and no domain. Its address is new each time Mystical starts, and each device then needs the new hostname. Cloudflare means it for testing and promises no uptime.",
  dedicated: "A named tunnel for devices alone, on a domain of yours at Cloudflare. The address stays. Make it with cloudflared first, and point the hostname at it.",
  shared: "The Mini App's named tunnel also takes devices, on a hostname you point at it. Mystical has to restart once to use it.",
  external: "You run cloudflared yourself and send the hostname to this port here.",
};

/** One sentence on it, for its row. */
export function cloudflareSays(c: NodeCloudflare): string {
  if (!c.on) return "Off. Turned on, a device you pick it for can get in from anywhere, with nothing to install on it.";
  if (c.state === "error") return `Not working: ${c.error}`;
  if (c.state === "up") return `On, at ${c.hostname}.`;
  if (c.state === "listening") return `Ready here, at ${c.hostname}. Mystical can't see that tunnel, only what comes through it.`;
  return c.error || "Starting…";
}

/** What the setup form sends: only what its kind of tunnel uses. */
export function cloudflareBody(d: Pick<NodeCloudflare, "mode" | "hostname" | "port" | "tunnel_id" | "credentials_file">): Record<string, unknown> {
  return {
    action: "cloudflare", on: true, mode: d.mode, port: d.port,
    ...(d.mode === "quick" ? {} : { hostname: d.hostname.trim() }),
    ...(d.mode === "dedicated" ? { tunnel_id: d.tunnel_id.trim(), credentials_file: d.credentials_file.trim() } : {}),
  };
}

/** An action's answer as the page keeps it: without the address, which only the one who asked
 *  shows, for as long as it's on screen. */
export function kept(out: NodesInfo): NodesInfo {
  const { address: _, ...rest } = out;
  return rest;
}
