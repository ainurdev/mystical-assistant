/** The left sidebar's machine (the node row above the cap, NodeScopeRow): All, this
 *  machine, or one paired node (bridge/node_trust.py), and what the sidebar lists on each.
 *
 *  - ALL: every machine's chats in one tree, a project two machines have once (lib/nodes
 *    mergeProjects), this machine's workspaces. What the sidebar was before the row.
 *  - HERE: this machine's own chats and projects only. Another machine's chats listed here
 *    (bridge/node_mirror.py) are out; this machine's chats that run on a node stay in: they
 *    are this machine's.
 *  - a node: as if you were using Mystical there. Its projects, by its names, its workspaces
 *    and what it hides; its chats (the ones it listed here) and this machine's that run on it.
 *
 *  Every list keeps one key per project on this machine: a node's project is "@<node>/<path
 *  there>" (lib/nodes remoteKey), the key its names and marks are kept under (lib/surfaces
 *  setRemoteProjects) and the key the right sidebar routes by (lib/machine). On a node's row
 *  the key turns back into that node's own path where its maps are keyed by it: which
 *  workspace holds it, whether it is hidden (`keyThere`).
 *
 *  Which machine a window is on is that window's, like its workspace (lib/workspaces). */

import { useSyncExternalStore } from "react";
import type { SessionBrief } from "../api.ts";
import { remoteKey, splitRemoteKey } from "./nodes.ts";

export const ALL = "all";
export const HERE = "here";
export type Scope = string;   // ALL, HERE or a paired node's id

const KEY = "hud-node-scope";
const listeners = new Set<() => void>();
let cur: Scope = (() => { try { return localStorage.getItem(KEY) || ALL; } catch { return ALL; } })();

export function setNodeScope(s: Scope): void {
  try { localStorage.setItem(KEY, s); } catch { /* private mode: this window only */ }
  if (s === cur) return;
  cur = s;
  listeners.forEach((f) => f());
}

const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

/** The machine this window's sidebar is on. A node that isn't paired any more (or before
 *  the nodes are known, `paired` null) reads as ALL; with no node paired the row is gone and
 *  everything is this machine's anyway. */
export function useNodeScope(paired: readonly string[] | null): Scope {
  const s = useSyncExternalStore(subscribe, () => cur, () => cur);
  if (s === ALL || s === HERE) return paired && paired.length ? s : ALL;
  return paired?.includes(s) ? s : ALL;
}

/** A node id, or null for ALL and HERE. */
export const scopeNode = (s: Scope): string | null => (s === ALL || s === HERE ? null : s);

/** `key` as the node's own maps have it: its path there for "@<node>/<path>", the
 *  sidebar's own groups (Rivendell jobs, Shared, Outside projects) as they are. */
export function keyThere(key: string, node: string): string {
  const r = splitRemoteKey(key);
  if (!r || r.node !== node) return key;
  return r.rel.startsWith("/~") ? r.rel.slice(1) : r.rel;
}

/** The key a node's project `rel` lists under on this machine: one of the node's folders
 *  outside its projects root ("~", "~/x") as it is, so it lists under Outside projects. */
export const keyOfNode = (node: string, rel: string): string => (rel.startsWith("~") ? rel : remoteKey(node, rel));

/** A chat as the sidebar lists it on `scope`, or null when it isn't one of that scope's.
 *  `merged(node, rel)` names the row a node's project merged into on ALL (lib/nodes
 *  mergeProjects): this machine's key when it has the project too.
 *
 *  Another machine's chat lists with the origin it has there (a Rivendell job, an
 *  automation, a teammate's share), so it lands in the same group there as here. */
export function scoped(s: SessionBrief, scope: Scope, merged: (node: string, rel: string) => string | null): SessionBrief | null {
  const m = s.mirror;
  if (scope === HERE) return m ? null : s;
  if (scope === ALL) {
    if (!m) return s;
    const rel = m.project ?? "";
    const project = !rel ? s.project : rel.startsWith("~") ? rel : merged(m.node, rel) ?? keyOfNode(m.node, rel);
    return { ...s, origin: m.origin ?? s.origin, project };
  }
  if (m?.node === scope) {
    return { ...s, origin: m.origin ?? s.origin, project: m.project ? keyOfNode(scope, m.project) : s.project };
  }
  if (!m && s.node === scope) return { ...s, project: s.node_project ? keyOfNode(scope, s.node_project) : s.project };
  return null;
}

export function scopedSessions(list: SessionBrief[], scope: Scope, merged: (node: string, rel: string) => string | null): SessionBrief[] {
  const out: SessionBrief[] = [];
  for (const s of list) {
    const v = scoped(s, scope, merged);
    if (v) out.push(v);
  }
  return out;
}
