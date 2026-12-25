/**
 * What is offered at a spot, best first, and what a press could ask the desktop for. Asks nobody.
 *
 * Order as on the desktop (completewords.ts rank, slash.ts rankCommands at 89bc66d1): what starts with the word
 * before what holds it, then the chat's own words, names in the code, files. One thing differs: a file name
 * found in several folders is offered with its folder each time. The desktop shows one of them and not which.
 */
import { onClaude, type Gate } from "./gate.ts";
import type { Ask, Found, Why } from "./look.ts";
import { pathOf, type Spot } from "./spot.ts";
import { codeLike } from "./words.ts";

export type Kind = "command" | "word" | "name" | "file" | "folder";
export interface Option { readonly key: string; readonly kind: Kind; /** What goes into the message. */ readonly put: string; /** The command's own words, or where the name or file is. */ readonly about: string }

const SHORTEST = 3, MOST = 24;
const baseOf = (f: string) => f.slice(f.lastIndexOf("/") + 1);

/** What one press may ask here. A Why where nothing may be asked but a person would expect it; null where there is nothing to say. */
export function askFor(spot: Spot, gate: Gate): Ask | Why | null {
  if (spot.k === "command") return gate.agent !== null && !onClaude(gate) ? "agent" : gate.level !== "admin" ? "level" : gate.agent === null ? null : gate.online ? { k: "commands" } : "offline";
  const p = pathOf(spot.word);
  if (p === null && spot.word.length < SHORTEST) return null;
  if (gate.level === "run") return p ? "level" : null;
  if (typeof p === "string") return p;
  if (!gate.folder) return p ? "no_folder" : null;
  if (!gate.online) return p ? "offline" : null;
  return p ? { k: "folder", dir: p.dir, head: p.head } : { k: "names" };
}

/** `words`: chatWords. `found`: an answer of the same gate, asked at the start of this same word, or null. */
export function optionsFrom(spot: Spot, words: readonly string[], found: Found | null, most = MOST): Option[] {
  const q = spot.word.toLowerCase(), scored: { o: Option; s: number }[] = [], have = new Set<string>([spot.k === "command" ? `/${spot.word}` : spot.word]);
  const add = (kind: Kind, put: string, about: string, s: number) => { if (!have.has(put)) { have.add(put); scored.push({ o: { key: `${kind}:${put}`, kind, put, about }, s }); } };
  const fits = (s: string) => { const at = s.toLowerCase().indexOf(q); return at === 0 ? 2 : at > 0 ? 1 : 0; };
  if (spot.k === "command") {
    if (found?.ask.k === "commands") for (const c of found.commands) {
      const low = c.name.toLowerCase(), s = low.startsWith(q) ? 3 : low.slice(low.indexOf(":") + 1).startsWith(q) ? 2 : low.includes(q) ? 1 : 0;
      if (s) add("command", `/${c.name}`, c.about, s * 100);
    }
    return scored.sort((a, b) => b.s - a.s || (a.o.put < b.o.put ? -1 : 1)).slice(0, most).map((x) => x.o);
  }
  const p = pathOf(spot.word), path = p !== null && typeof p === "object" ? p : null;
  if (found?.ask.k === "folder" && path && found.ask.head === path.head) {
    const stem = path.stem.toLowerCase();
    // The case that was typed first, then folders: the desktop's order.
    for (const e of found.entries) if (e.name.toLowerCase().startsWith(stem)) add(e.folder ? "folder" : "file", `${path.head}${e.name}${e.folder ? "/" : ""}`, "", 500 + (e.name.startsWith(path.stem) ? 2 : 0) + (e.folder ? 1 : 0));
  }
  if (spot.word.length >= SHORTEST && p !== "odd") {
    // A plain word such as "the" is held by many longer ones, so for it only the start counts.
    const code = codeLike(spot.word);
    words.forEach((w, i) => { const s = fits(w); if (s === 2 || (s && code)) add("word", w, "", s * 100 - Math.min(i, 99)); });
    if (found?.ask.k === "names" && !path) {
      for (const n of found.names) { const s = fits(n.name); if (s) add("name", n.name, n.file, s * 100 - 30); }
      const files = found.files.filter((f) => fits(baseOf(f))), often = new Map<string, number>();
      for (const f of files) often.set(baseOf(f), (often.get(baseOf(f)) ?? 0) + 1);
      for (const f of files) { const base = baseOf(f), s = fits(base) * 100 - 50; if (often.get(base)! > 1) add("file", f, "", s); else add("file", base, f.slice(0, -base.length - 1), s); }
    }
  }
  return scored.sort((a, b) => b.s - a.s || a.o.put.length - b.o.put.length || (a.o.put < b.o.put ? -1 : 1)).slice(0, most).map((x) => x.o);
}
