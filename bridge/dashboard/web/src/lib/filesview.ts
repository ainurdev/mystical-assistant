/** How the Git lists are drawn: List or Tree, one choice for all of them, kept in
 *  the browser; and which folders of which list are shut, kept for the tab. Both
 *  live out here because the rail rebuilds its panel on every session, tab and
 *  inspection switch, and a poll must not open what you closed. */
import { useSyncExternalStore } from "react";
import { toggleFolder, type Folder } from "./changedfiles";

export type FilesView = "list" | "tree";
const VIEW = "git-files-view", SHUT = "git-files-shut", LISTS = 40;
const NONE: ReadonlySet<string> = new Set();

const read = <T,>(from: () => T, or: T): T => { try { return from(); } catch { return or; } };
let view: FilesView = read(() => (localStorage.getItem(VIEW) === "tree" ? "tree" : "list"), "list");
const shut = new Map<string, ReadonlySet<string>>(
  read(() => (JSON.parse(sessionStorage.getItem(SHUT) || "[]") as [string, string[]][]).map(([k, v]) => [k, new Set(v)]), []));

const subs = new Set<() => void>();
const sub = (fn: () => void) => { subs.add(fn); return () => { subs.delete(fn); }; };
const tell = () => subs.forEach((fn) => fn());

export function setFilesView(v: FilesView) {
  view = v;
  try { localStorage.setItem(VIEW, v); } catch { /* this tab only */ }
  tell();
}
export const useFilesView = () => useSyncExternalStore(sub, () => view);

/** The shut folders of one list, named by what it lists (a tree and a half, a commit). */
export const useShut = (list: string) => useSyncExternalStore(sub, () => shut.get(list) ?? NONE);
export function toggleShut(list: string, f: Folder) {
  const next = toggleFolder(shut.get(list) ?? NONE, f);
  shut.delete(list);      // the last one touched is the last one dropped
  if (next.size) shut.set(list, next);
  while (shut.size > LISTS) shut.delete(shut.keys().next().value!);
  try { sessionStorage.setItem(SHUT, JSON.stringify([...shut].map(([k, v]) => [k, [...v]]))); } catch { /* until reload */ }
  tell();
}
