/**
 * The sizes of what the app draws in plain Node (contract/navigation/app.ts), added up from its own styles as Yoga would:
 * columns, rows that wrap, paddings, lines, and who gives way where a column is too short. How wide a letter is, is a guess.
 * So it shows what fits together, and by how much more or less than before. How it looks on a phone it can't say.
 */
import type { Node } from "../screenRecovery/fabric.ts";

type Style = Record<string, any>;
export const flat = (s: unknown): Style => (Array.isArray(s) ? Object.assign({}, ...s.map(flat)) : typeof s === "function" ? flat(s({ pressed: false })) : (s as Style) || {});
export const words = (n: Node): string => (n.type === "RCTRawText" ? String(n.props["text"]) : n.kids.map(words).join(""));

/** Heights of drawn parts, with the text at `scale`. */
export function ruler(scale: number) {
  const pad = (s: Style, a: "Top" | "Bottom" | "Left" | "Right", k = "padding"): number => s[k + a] ?? s[k + (a === "Top" || a === "Bottom" ? "Vertical" : "Horizontal")] ?? s[k] ?? 0;
  const edge = (s: Style, a: string): number => s[`border${a}Width`] ?? s["borderWidth"] ?? 0;
  const wide = (s: Style) => pad(s, "Left") + pad(s, "Right") + edge(s, "Left") + edge(s, "Right"), high = (s: Style) => pad(s, "Top") + pad(s, "Bottom") + edge(s, "Top") + edge(s, "Bottom");
  const out = (n: Node) => { const s = flat(n.props["style"]); return { y: pad(s, "Top", "margin") + pad(s, "Bottom", "margin"), x: pad(s, "Left", "margin") + pad(s, "Right", "margin") }; };
  const there = (n: Node) => n.type !== "Modal" && flat(n.props["style"])["position"] !== "absolute" && flat(n.props["style"])["display"] !== "none";
  const letter = (s: Style) => (s["fontSize"] ?? 15) * scale * 0.54;
  const lines = (text: string, room: number, l: number) => text.split("\n").reduce((all, p) => { let n = 1, x = 0; for (const w of p.split(" ")) { const need = w.length * l; if (x && x + l + need > room) { n++; x = need; } else x += (x ? l : 0) + need; } return all + n; }, 0);
  /** As wide as it likes to be. */
  const natural = (n: Node): number => {
    const s = flat(n.props["style"]), row = s["flexDirection"] === "row", kids = n.kids.filter(there).map((k) => natural(k) + out(k).x);
    if (typeof s["width"] === "number") return s["width"];
    if (n.type === "Svg") return Number(n.props["width"] ?? 0);
    if (n.type === "RCTText") return Math.max(...words(n).split("\n").map((l) => l.length)) * letter(s);
    return Math.max(s["minWidth"] ?? 0, wide(s) + (row ? kids.reduce((a, b) => a + b, 0) + (s["gap"] ?? 0) * Math.max(0, kids.length - 1) : Math.max(0, ...kids)));
  };
  function height(n: Node, w: number): number {
    const s = { ...flat(n.props["style"]), ...(n.type === "ScrollView" ? flat(n.props["contentContainerStyle"]) : {}) }, frame = flat(n.props["style"]);
    if (n.type === "Svg") return Number(n.props["height"] ?? 0);
    if (n.type === "RCTText") return Math.min(lines(words(n), w - wide(s), letter(s)), Number(n.props["numberOfLines"] ?? Infinity)) * (s["lineHeight"] ?? 20) * scale + high(s);
    if (n.type === "TextInput") return Math.max(s["minHeight"] ?? 0, (s["fontSize"] ?? 15) * 1.25 * scale + high(s));
    if (typeof s["height"] === "number") return s["height"];
    const room = w - wide(s), gap = s["gap"] ?? 0, kids = n.kids.filter(there);
    let inside = 0;
    if (s["flexDirection"] === "row") {
      const base = kids.map((k) => { const f = flat(k.props["style"]), b = f["width"] ?? f["flexBasis"] ?? (f["flex"] ? 0 : natural(k)); return Math.min(room, typeof b === "string" ? (room * parseFloat(b)) / 100 : b + out(k).x); });
      const rows: number[][] = [];
      let x = 0;
      kids.forEach((_, i) => { if (!rows.length || (s["flexWrap"] === "wrap" && x + gap + base[i]! > room)) { rows.push([i]); x = base[i]!; } else { rows.at(-1)!.push(i); x += gap + base[i]!; } });
      const tall = rows.map((r) => {
        const spare = room - r.reduce((a, i) => a + base[i]!, 0) - gap * (r.length - 1), f = r.map((i) => flat(kids[i]!.props["style"])), grow = f.map((q) => q["flexGrow"] ?? (q["flex"] ? 1 : 0)), shrink = f.map((q, j) => (q["flex"] || q["flexShrink"] ? base[r[j]!]! : 0));
        const g = grow.reduce((a: number, b: number) => a + b, 0), h = shrink.reduce((a: number, b: number) => a + b, 0);
        return Math.max(...r.map((i, j) => height(kids[i]!, base[i]! - out(kids[i]!).x + (spare > 0 ? (g ? (spare * grow[j]!) / g : 0) : h ? (spare * shrink[j]!) / h : 0)) + out(kids[i]!).y));
      });
      inside = tall.reduce((a, b) => a + b, 0) + gap * Math.max(0, tall.length - 1);
    } else inside = kids.map((k) => height(k, room - out(k).x) + out(k).y).reduce((a, b) => a + b, 0) + gap * Math.max(0, kids.length - 1);
    return Math.min(Math.max(inside + high(s), s["minHeight"] ?? 0), frame["maxHeight"] ?? Infinity);
  }
  /** What each part of a column has when the column itself is `h` high: past that they give way by their shrink times their height, never under their least. */
  function share(n: Node, w: number, h: number): Map<Node, number> {
    const s = flat(n.props["style"]), room = w - wide(s), kids = n.kids.filter(there), left = h - high(s) - (s["gap"] ?? 0) * Math.max(0, kids.length - 1);
    const of = kids.map((k) => { const f = flat(k.props["style"]), own = out(k), scrolls = k.type === "ScrollView", b = f["flex"] ? 0 : height(k, room - own.x); return { k, own, b, h: b, grow: f["flexGrow"] ?? (f["flex"] || scrolls ? 1 : 0), shrink: f["flexShrink"] ?? (f["flex"] || scrolls ? 1 : 0), least: f["minHeight"] ?? 0, held: false }; });
    for (let i = 0; i <= of.length; i++) {
      const spare = left - of.reduce((a, o) => a + o.h + o.own.y, 0), free = of.filter((o) => !o.held && (spare < 0 ? o.shrink * o.b : o.grow) > 0), all = free.reduce((a, o) => a + (spare < 0 ? o.shrink * o.b : o.grow), 0);
      if (Math.abs(spare) < 0.01 || !all) break;
      for (const o of free) { o.h += (spare * (spare < 0 ? o.shrink * o.b : o.grow)) / all; if (o.h < o.least) { o.h = o.least; o.held = true; } }
      if (spare > 0) break;
    }
    return new Map(of.map((o) => [o.k, o.h]));
  }
  return { height, out, share };
}
