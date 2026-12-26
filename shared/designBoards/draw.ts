/**
 * A board's page as a small drawing: boxes, words and pictures the app draws with its own views.
 *
 * It is a likeness, not the page. Scripts don't run, web fonts and drawings (svg, canvas, video)
 * aren't there, and things placed over each other come one under the other. `notes` says which of
 * these a page has, so the screen can say it beside the drawing. Nothing is hidden by the drawing
 * itself: what a script would fade in is drawn as if it had.
 *
 * Styles leave here as numbers, percentages, `rgba()` colours and a few fixed words. No string of the
 * page reaches a style, and no address reaches anything.
 */
import { backgroundColour, colour, filled, length, rulesFor, sheetOf, split, type Length, type Measure, type Screen, type Sheet } from "./css.ts";
import { parse, wordsIn, type El } from "./html.ts";

type Side = "Top" | "Right" | "Bottom" | "Left";
const SIDES: readonly Side[] = ["Top", "Right", "Bottom", "Left"];
export type BoxStyle = {
  flexDirection?: "row" | "column" | "row-reverse" | "column-reverse"; flexWrap?: "wrap";
  justifyContent?: "flex-start" | "center" | "flex-end" | "space-between" | "space-around" | "space-evenly";
  alignItems?: "flex-start" | "center" | "flex-end" | "stretch" | "baseline"; alignSelf?: "flex-start" | "center" | "flex-end" | "stretch";
  rowGap?: number; columnGap?: number; flexGrow?: number; flexShrink?: number; flexBasis?: Length;
  width?: Length; minWidth?: Length; maxWidth?: Length; minHeight?: number;
  backgroundColor?: string; borderColor?: string; borderRadius?: number | `${number}%`; borderStyle?: "solid" | "dashed" | "dotted";
} & { [K in `padding${Side}`]?: Length } & { [K in `margin${Side}`]?: Length } & { [K in `border${Side}Width`]?: number };
export interface Span { text: string; color: string; size: number; weight: "400" | "500" | "600" | "700"; italic: boolean; mono: boolean; under: boolean; struck: boolean; spacing: number }
export type Drawn =
  | { k: "box"; el: El; style: BoxStyle; kids: Drawn[]; /** A control, drawn but dead. */ control: "button" | "field" | null }
  | { k: "text"; el: El; style: BoxStyle; spans: Span[]; align: "left" | "center" | "right"; lead: number; heading: boolean }
  | { k: "picture"; el: El; style: BoxStyle; uri: string; width: number; height: number; alt: string }
  /** Something is here on the real page that isn't drawn. */
  | { k: "gap"; el: El; style: BoxStyle; what: string };
export type NoteKind = "scripts" | "cut" | "over" | "drawings" | "pictures" | "sheets" | "empty";
export interface Drawing { kids: Drawn[]; background: string; notes: NoteKind[]; /** How much text there is, in characters. */ letters: number; /** What it took, in steps of the parser and looks at the rules. */ work: number }
/** What a picture is, from its first bytes: shared/gallery's `headOf`. */
export type PictureHead = (base64: string) => { mime: string; width: number; height: number; /** Of a GIF. One that moves isn't drawn: a phone unpacks every frame. */ frames?: number } | null;

const MAX_DRAWN = 1500, MAX_LETTERS = 120_000, MAX_DEEP = 40, MAX_PICTURE = 3_000_000, MAX_PICTURES = 9_000_000, MAX_SIDE = 8192, MAX_PIXELS = 16_000_000, MAX_PIXELS_ALL = 24_000_000, MAX_VARS = 1500;
const INLINE = new Set("a abbr b bdi bdo br cite code data del dfn em font i ins kbd label mark output q s samp small span strike strong sub summary sup time tt u var".split(" "));
const BLOCKS = new Set("address article aside blockquote details div dl fieldset figure footer form h1 h2 h3 h4 h5 h6 header hr main menu nav ol p pre section table ul".split(" "));
const SKIP = new Set("template datalist option optgroup source track param area map audio".split(" "));
const DRAWINGS: Record<string, string> = { svg: "Drawing", canvas: "Drawing", video: "Video", object: "Attachment", embed: "Attachment", math: "Formula" };
const HEADS: Record<string, [size: number, margin: number]> = { h1: [2, 0.67], h2: [1.5, 0.83], h3: [1.17, 1], h4: [1, 1.33], h5: [0.83, 1.67], h6: [0.67, 2.33] };

interface Flow { color: string; size: number; weight: number; italic: boolean; mono: boolean; under: boolean; struck: boolean; spacing: number; lead: number; align: "left" | "center" | "right"; caps: "" | "upper" | "lower" | "title"; pre: boolean; vars: Record<string, string>; many: number }
interface Look { flow: Flow; box: BoxStyle; display: "none" | "inline" | "atom" | "block" | "flex" | "grid"; columns: string; over: boolean; boxed: boolean }

export function draw(html: string, screen: Screen, o: { theme?: "light" | "dark" | null; head?: PictureHead } = {}): Drawing {
  const page = parse(html);
  if (o.theme) page.root.attrs["data-theme"] = o.theme;
  const sheet = sheetOf(page.css, screen), notes = new Set<NoteKind>();
  let made = 0, letters = 0, pictures = 0, pixels = 0;
  const base: Flow = { color: "rgba(0,0,0,1)", size: 16, weight: 400, italic: false, mono: false, under: false, struck: false, spacing: 0, lead: 1.35, align: "left", caps: "", pre: false, vars: Object.create(null) as Record<string, string>, many: 0 };
  const full = () => { if (made < MAX_DRAWN && letters < MAX_LETTERS) return false; notes.add("cut"); return true; };
  const look = (e: El, from: Flow) => lookOf(e, from, sheet, screen);

  /** The things in a box, one under the other, words together. */
  function inside(e: El, l: Look, deep: number): Drawn[] {
    const out: Drawn[] = [], items = l.display === "flex" || l.display === "grid" || !!l.box.flexDirection, row = /^row/.test(l.box.flexDirection ?? "");
    let run: (Span | Drawn)[] = [], opened = false;
    const flush = () => { const r = runOf(e, l, run); if (r) { if (!row) r.style.flexShrink = 0; out.push(r); } run = []; };
    const place = (d: Drawn | null) => {
      if (!d) return;
      // A share of the room means something only in a row: here a column is as tall as what it holds.
      if (!row) { delete d.style.flexGrow; delete d.style.flexBasis; d.style.flexShrink = 0; }
      const last = out.at(-1), top = d.style.marginTop, above = last?.style.marginBottom;
      if (!items && typeof top === "number" && typeof above === "number") d.style.marginTop = Math.max(0, top - above);
      out.push(d);
    };
    const walk = (x: El, flow: Flow, from: Look) => {
      for (const k of x.kids) {
        if (full()) return;
        if (typeof k === "string") { spanTo(run, k, flow); continue; }
        if (k.tag === "br") { run.push({ ...spanOf("\n", flow) }); continue; }
        if (x.tag === "details" && !Object.hasOwn(x.attrs, "open") && k.tag !== "summary") continue;
        const n = look(k, flow);
        if (n.display === "none") continue;
        if (n.over) notes.add("over");
        if (n.display === "inline" && !n.boxed && !k.kids.some((y) => typeof y !== "string" && BLOCKS.has(y.tag)) && !(items && x === e)) { walk(k, n.flow, from); continue; }
        const d = one(k, n, deep + 1), holds = n.display === "inline" && k.kids.some((y) => typeof y !== "string" && BLOCKS.has(y.tag));
        if (!d) continue;
        // In a line of words a small box stays in the line.
        if ((n.display === "atom" || n.display === "inline") && !holds && !items) { run.push(d); opened = true; continue; }
        flush();
        place(d);
      }
    };
    walk(e, l.flow, l);
    if (opened || run.length) flush();
    return l.display === "grid" ? gridOf(e, l, out) : out;
  }

  function one(e: El, l: Look, deep: number): Drawn | null {
    if (full()) return null;
    if (deep > MAX_DEEP) { notes.add("cut"); return null; }
    made++;
    if (Object.hasOwn(DRAWINGS, e.tag)) { notes.add("drawings"); return { k: "gap", el: e, style: sized(e, l), what: DRAWINGS[e.tag]! }; }
    if (e.tag === "img") return picture(e, l);
    if (e.tag === "hr") return { k: "box", el: e, style: { ...l.box, minHeight: 1, ...(l.box.backgroundColor ? {} : { backgroundColor: "rgba(128,128,128,0.4)" }) }, kids: [], control: null };
    if (e.tag === "input" || e.tag === "select" || e.tag === "textarea") return field(e, l);
    const kids = inside(e, l, deep);
    if (e.tag === "li" && e.up) {
      const n = e.up.tag === "ol" ? `${e.up.kids.filter((k) => typeof k !== "string" && k.tag === "li").indexOf(e) + 1}.` : "•";
      if (!l.flow.vars["\u0000plain"]) return { k: "box", el: e, style: { ...l.box, flexDirection: "row", columnGap: 8 }, control: null, kids: [words(e, [spanOf(n, l.flow)], l.flow), { k: "box", el: e, style: { flexShrink: 1, flexGrow: 1 }, kids, control: null }] };
    }
    // A box laid over others with nothing in it is a backdrop, and in a row of its own only a hole.
    if (!kids.length && (l.over || (!l.box.backgroundColor && !SIDES.some((s) => l.box[`border${s}Width`])))) return null;
    return { k: "box", el: e, style: l.box, kids, control: e.tag === "button" ? "button" : null };
  }

  function picture(e: El, l: Look): Drawn {
    const m = /^data:image\/(png|jpeg|jpg|gif|webp);base64,([A-Za-z0-9+/=\s]*)$/i.exec(e.attrs.src ?? ""), data = m?.[2]!.replace(/\s+/g, "") ?? "", alt = (e.attrs.alt ?? "").slice(0, 200);
    const h = data && data.length <= MAX_PICTURE && pictures + data.length <= MAX_PICTURES ? o.head?.(data) ?? null : null;
    if (!h || !/^image\/(png|jpeg|gif|webp)$/.test(h.mime) || h.width > MAX_SIDE || h.height > MAX_SIDE || h.width * h.height > MAX_PIXELS || (h.frames ?? 1) > 1 || pixels + h.width * h.height > MAX_PIXELS_ALL) { notes.add("pictures"); return { k: "gap", el: e, style: sized(e, l), what: alt ? `Picture: ${alt}` : "Picture" }; }
    pictures += data.length; pixels += h.width * h.height; // a few bytes can unpack to many: a page has one share for all of them
    return { k: "picture", el: e, style: sized(e, l), uri: `data:${h.mime};base64,${data}`, width: h.width, height: h.height, alt };
  }
  function field(e: El, l: Look): Drawn | null {
    const kind = (e.attrs.type ?? "text").toLowerCase();
    if (e.tag === "input" && kind === "hidden") return null;
    if (kind === "checkbox" || kind === "radio") return { k: "box", el: e, style: { width: 18, minHeight: 18, borderTopWidth: 1, borderRightWidth: 1, borderBottomWidth: 1, borderLeftWidth: 1, borderColor: l.flow.color, borderRadius: kind === "radio" ? 9 : 3, ...(Object.hasOwn(e.attrs, "checked") ? { backgroundColor: l.flow.color } : {}) }, kids: [], control: "field" };
    const first = e.kids.find((k): k is El => typeof k !== "string" && k.tag === "option"), said = e.tag === "select" ? (first ? wordsIn(first, 80) : "") : e.tag === "textarea" ? wordsIn(e, 400) : kind === "password" ? "" : e.attrs.value ?? "";
    const t = (said || e.attrs.placeholder || (kind === "range" || kind === "color" || kind === "file" ? `(${kind})` : " ")).slice(0, 400);
    letters += t.length;
    return { k: "box", el: e, style: { borderTopWidth: 1, borderRightWidth: 1, borderBottomWidth: 1, borderLeftWidth: 1, borderColor: "rgba(128,128,128,0.6)", paddingTop: 6, paddingBottom: 6, paddingLeft: 8, paddingRight: 8, borderRadius: 3, ...l.box }, control: "field", kids: [words(e, [spanOf(t, l.flow)], l.flow)] };
  }
  function spanTo(run: (Span | Drawn)[], raw: string, f: Flow) {
    let t = f.pre ? raw : raw.replace(/[ \t\n\r\f]+/g, " ");
    const last = run.at(-1);
    if (!f.pre && t.startsWith(" ") && (!last || !("text" in last) || /[ \n]$/.test(last.text))) t = t.slice(1);
    if (!t) return;
    if (letters + t.length > MAX_LETTERS) { t = t.slice(0, MAX_LETTERS - letters); notes.add("cut"); }
    letters += t.length;
    run.push(spanOf(f.caps === "upper" ? t.toUpperCase() : f.caps === "lower" ? t.toLowerCase() : f.caps === "title" ? t.replace(/(^|\s)(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase()) : t, f));
  }
  function runOf(e: El, l: Look, run: (Span | Drawn)[]): Drawn | null {
    const row: Drawn[] = [];
    let now: Span[] = [];
    const end = () => {
      while (now.length && !l.flow.pre && !now.at(-1)!.text.trimEnd()) now.pop();
      if (now.length) { const last = now.at(-1)!; if (!l.flow.pre) last.text = last.text.trimEnd(); made++; row.push(words(e, now, l.flow)); }
      now = [];
    };
    for (const r of run) if ("text" in r) now.push(r); else { end(); row.push(r); }
    end();
    if (row.length < 2) {
      const only = row[0] ?? null;
      // A button alone on its line is as wide as its words, and not as its box.
      if (only && only.k !== "text") only.style.alignSelf ??= l.flow.align === "center" ? "center" : l.flow.align === "right" ? "flex-end" : "flex-start";
      return only;
    }
    return { k: "box", el: e, control: null, kids: row, style: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", rowGap: 4, columnGap: 6, ...(l.flow.align === "center" ? { justifyContent: "center" } : l.flow.align === "right" ? { justifyContent: "flex-end" } : {}) } };
  }
  const words = (e: El, spans: Span[], f: Flow): Drawn => ({ k: "text", el: e, style: { flexShrink: 1 }, spans, align: f.align, lead: f.lead, heading: Object.hasOwn(HEADS, e.tag) });
  /** Rows of as many as its columns say, each column with its own share. */
  function gridOf(e: El, l: Look, kids: Drawn[]): Drawn[] {
    const m = { font: l.flow.size, screen }, cols = columnsOf(l.columns, m), rows: Drawn[] = [];
    if (cols.length < 2) return kids;
    made += Math.ceil(kids.length / cols.length) * (cols.length + 1);
    for (let i = 0; i < kids.length; i += cols.length) {
      const cells = cols.map((c, j): Drawn => ({ k: "box", el: kids[i + j]?.el ?? e, control: null, kids: kids[i + j] ? [kids[i + j]!] : [], style: c.px === null ? { flexGrow: c.share, flexShrink: 1, flexBasis: 0 } : { width: c.px, flexShrink: 1 } }));
      rows.push({ k: "box", el: e, control: null, kids: cells, style: { flexDirection: "row", columnGap: l.box.columnGap ?? 0 } });
    }
    return rows;
  }

  const root = look(page.root, base), body = look(page.body, root.flow), kids = inside(page.body, body, 0);
  const background = body.box.backgroundColor ?? root.box.backgroundColor ?? "rgba(255,255,255,1)";
  if (page.cut || sheet.short) notes.add("cut");
  if (page.scripts) notes.add("scripts");
  if (page.sheets) notes.add("sheets");
  if (!kids.length || !letters) notes.add("empty");
  const { backgroundColor: _, maxWidth: _w, ...own_ } = body.box;
  return { kids: kids.length ? [{ k: "box", el: page.body, style: own_, kids, control: null }] : [], background, notes: [...notes], letters, work: page.steps + sheet.looks };
}

function spanOf(text: string, f: Flow): Span {
  return { text, color: f.color, size: Math.round(f.size * 10) / 10, weight: f.weight >= 700 ? "700" : f.weight >= 600 ? "600" : f.weight >= 500 ? "500" : "400", italic: f.italic, mono: f.mono, under: f.under, struck: f.struck, spacing: f.spacing };
}
/** Its size as the page gives it, for something that has no words. */
function sized(e: El, l: Look): BoxStyle {
  const n = (k: "width" | "height") => { const x = Number(e.attrs[k]); return Number.isFinite(x) && x > 0 && x < 4000 ? x : undefined; };
  const width = l.box.width ?? n("width"), minHeight = l.box.minHeight ?? n("height");
  return { ...l.box, ...(width !== undefined ? { width } : {}), ...(minHeight !== undefined ? { minHeight } : {}), maxWidth: "100%" };
}

function columnsOf(v: string, m: Measure): { share: number; px: number | null }[] {
  const out: { share: number; px: number | null }[] = [];
  const add = (w: string) => {
    const fit = /^minmax\((.*)\)$/s.exec(w), inner = fit ? split(fit[1]!, ",").at(-1)! : w, fr = /^([\d.]+)fr$/.exec(inner), px = length(inner, m);
    out.push(fr ? { share: Math.max(0.1, Math.min(100, Number(fr[1]) || 1)), px: null } : typeof px === "number" && px > 0 ? { share: 1, px } : { share: 1, px: null });
  };
  for (const w of split(v, " ")) {
    const r = /^repeat\((.*)\)$/s.exec(w);
    if (!r) { add(w); continue; }
    const [times = "", ...rest] = split(r[1]!, ","), each = split(rest.join(","), " ");
    const least = /^minmax\((.*)\)$/s.exec(each[0] ?? ""), px = length(least ? split(least[1]!, ",")[0] ?? "" : each[0] ?? "", m);
    const n = /^\d+$/.test(times) ? Number(times) : typeof px === "number" && px > 0 ? Math.floor((m.screen.width - 32) / px) : 1;
    for (let i = 0; i < Math.max(1, Math.min(12, n)); i++) each.forEach(add);
  }
  return out.slice(0, 12);
}

const JUSTIFY: Record<string, BoxStyle["justifyContent"]> = { start: "flex-start", "flex-start": "flex-start", left: "flex-start", center: "center", end: "flex-end", "flex-end": "flex-end", right: "flex-end", "space-between": "space-between", "space-around": "space-around", "space-evenly": "space-evenly" };
const ALIGN: Record<string, BoxStyle["alignItems"]> = { start: "flex-start", "flex-start": "flex-start", center: "center", end: "flex-end", "flex-end": "flex-end", stretch: "stretch", normal: "stretch", baseline: "baseline" };
const own = <T,>(t: Record<string, T>, k: string): T | undefined => (Object.hasOwn(t, k) ? t[k] : undefined);

function lookOf(e: El, from: Flow, sheet: Sheet, screen: Screen): Look {
  const flow: Flow = { ...from }, box: BoxStyle = {}, up = e.up?.tag ?? "";
  const l: Look = { flow, box, display: INLINE.has(e.tag) ? "inline" : ["button", "input", "select", "textarea", "img", "svg", "canvas", "video"].includes(e.tag) ? "atom" : "block", columns: "", over: false, boxed: false };
  if (SKIP.has(e.tag) || Object.hasOwn(e.attrs, "hidden") || (e.tag === "dialog" && !Object.hasOwn(e.attrs, "open"))) { l.display = "none"; return l; }

  // ── What a browser gives it before the page says anything ──
  const said = new Map<string, string>(), set = (o: Record<string, string>) => { for (const [k, v] of Object.entries(o)) put(k, v); };
  const put = (k: string, v: string) => { for (const [a, b] of longhand(k, v)) said.set(a, b); };
  const h = own(HEADS, e.tag);
  if (h) set({ "font-size": `${h[0]}em`, "font-weight": "700", margin: `${h[1]}em 0` });
  else switch (e.tag) {
    case "body": set({ margin: "8px" }); break;
    case "p": case "dl": case "pre": case "fieldset": set({ margin: "1em 0" }); if (e.tag === "pre") set({ "white-space": "pre", "font-family": "monospace" }); break;
    case "ul": case "ol": case "menu": set({ margin: up === "li" ? "0" : "1em 0", "padding-left": "20px" }); break;
    case "blockquote": case "figure": set({ margin: "1em 24px" }); break;
    case "dd": set({ "margin-left": "24px" }); break;
    case "hr": set({ margin: "0.5em 0" }); break;
    case "b": case "strong": set({ "font-weight": "700" }); break;
    case "i": case "em": case "cite": case "dfn": case "var": set({ "font-style": "italic" }); break;
    case "code": case "kbd": case "samp": case "tt": set({ "font-family": "monospace" }); break;
    case "small": case "sub": case "sup": set({ "font-size": "0.83em" }); break;
    case "a": set({ color: "#0000ee", "text-decoration": "underline" }); break;
    case "u": case "ins": set({ "text-decoration": "underline" }); break;
    case "s": case "del": case "strike": set({ "text-decoration": "line-through" }); break;
    case "mark": set({ "background-color": "#ff0", color: "#000" }); break;
    case "th": set({ "font-weight": "700", "text-align": "center", padding: "1px" }); break;
    case "td": set({ padding: "1px" }); break;
    case "button": set({ "background-color": "#efefef", color: "#000", padding: "4px 10px", "text-align": "center", "font-size": "13.33px", "border-radius": "3px", "justify-content": "center" }); break;
    case "input": case "select": case "textarea": set({ "background-color": "#fff", color: "#000", "font-size": "13.33px" }); break;
  }

  // ── What the page says ──
  const rules = rulesFor(e, sheet);
  for (const [k, v] of rules) if (k.startsWith("--")) { if (flow.vars === from.vars) { sheet.looks += flow.many; flow.vars = Object.assign(Object.create(null) as Record<string, string>, from.vars); } if (k in flow.vars || flow.many < MAX_VARS) { if (!(k in flow.vars)) flow.many++; flow.vars[k] = v; } else sheet.short = true; }
  // A name that is made of itself is what the box round this one has.
  if (flow.vars !== from.vars) for (const [k, v] of rules) if (k in flow.vars && v.includes("var(")) { const own = flow.vars[k]!; flow.vars[k] = from.vars[k] ?? ""; const x = filled(v, flow.vars, sheet); flow.vars[k] = x ?? own; }
  for (const [k, v] of rules) if (!k.startsWith("--")) { const x = filled(v, flow.vars, sheet); if (x) put(k, x); }

  // ── Words ──
  const at = (k: string) => said.get(k) ?? "", low = (k: string) => at(k).toLowerCase(), up0 = { font: from.size, screen };
  const size = low("font-size"), px = own({ small: 13, medium: 16, large: 18, "x-large": 24, "xx-large": 32, "x-small": 10, "xx-small": 9, smaller: from.size * 0.83, larger: from.size * 1.2 } as Record<string, number>, size) ?? length(size, up0);
  if (typeof px === "number") flow.size = Math.max(6, Math.min(120, px)); else if (typeof px === "string" && px !== "auto") flow.size = Math.max(6, Math.min(120, (from.size * parseFloat(px)) / 100));
  const m: Measure = { font: flow.size, screen }, len = (k: string): Length | null => (said.has(k) ? length(at(k), m) : null);
  const weight = own({ normal: 400, bold: 700, bolder: 700, lighter: 400 } as Record<string, number>, low("font-weight")) ?? Number(at("font-weight") || NaN);
  if (weight >= 1 && weight <= 1000) flow.weight = weight;
  const color = colour(at("color"));
  if (color) flow.color = color;
  if (said.has("font-style")) flow.italic = /italic|oblique/.test(low("font-style"));
  if (said.has("font-family") && low("font-family") !== "inherit") flow.mono = /mono|courier|consolas|menlo/.test(low("font-family"));
  if (said.has("text-decoration")) { flow.under = low("text-decoration").includes("underline"); flow.struck = low("text-decoration").includes("line-through"); }
  if (said.has("white-space")) flow.pre = /^(pre|pre-wrap|pre-line|break-spaces)$/.test(low("white-space"));
  const align = low("text-align");
  if (align) flow.align = align === "center" ? "center" : align === "right" || align === "end" ? "right" : align === "inherit" ? flow.align : "left";
  if (said.has("text-transform")) flow.caps = own({ uppercase: "upper", lowercase: "lower", capitalize: "title" } as Record<string, Flow["caps"]>, low("text-transform")) ?? "";
  const lead = low("line-height"), n = /^[\d.]+$/.test(lead) ? Number(lead) : null, lpx = n === null ? length(lead, m) : null;
  if (n !== null || lpx !== null || lead === "normal") flow.lead = Math.max(1, Math.min(3, n ?? (typeof lpx === "number" ? lpx / flow.size : typeof lpx === "string" && lpx !== "auto" ? parseFloat(lpx) / 100 : 1.35)));
  const spacing = len("letter-spacing");
  if (typeof spacing === "number") flow.spacing = Math.max(-3, Math.min(20, spacing)); else if (low("letter-spacing") === "normal") flow.spacing = 0;
  if (e.tag === "ul" || e.tag === "ol" || /none/.test(low("list-style") + low("list-style-type"))) { if (flow.vars === from.vars) { sheet.looks += flow.many; flow.vars = Object.assign(Object.create(null) as Record<string, string>, from.vars); } if (/none/.test(low("list-style") + low("list-style-type"))) flow.vars["\u0000plain"] = "1"; else delete flow.vars["\u0000plain"]; }

  // ── Box ──
  const shown = low("display");
  if (shown === "none" || low("visibility") === "hidden") { l.display = "none"; return l; }
  if (shown === "flex") l.display = "flex"; else if (shown === "grid") l.display = "grid"; else if (/^inline-/.test(shown)) l.display = "atom"; else if (shown === "inline" && l.display === "block") l.display = "inline"; else if (["block", "flow-root", "list-item"].includes(shown)) l.display = "block";
  const inner = shown === "inline-flex" || shown === "flex";
  if (inner) {
    const d = low("flex-direction");
    box.flexDirection = d === "column" || d === "column-reverse" || d === "row-reverse" ? d : "row";
    if (/^wrap/.test(low("flex-wrap"))) box.flexWrap = "wrap";
  }
  if (e.tag === "tr") { box.flexDirection = "row"; l.display = "flex"; }
  if (e.tag === "td" || e.tag === "th") { box.flexGrow = Math.max(1, Math.min(12, Number(e.attrs.colspan) || 1)); box.flexShrink = 1; box.flexBasis = 0; }
  if (inner || shown === "grid" || shown === "inline-grid" || e.tag === "tr") {
    const j = own(JUSTIFY, low("justify-content")), a = own(ALIGN, low("align-items"));
    if (j) box.justifyContent = j;
    if (a) box.alignItems = a;
    const r = len("row-gap"), c = len("column-gap");
    if (typeof r === "number" && r > 0) box.rowGap = Math.min(200, r);
    if (typeof c === "number" && c > 0) box.columnGap = Math.min(200, c);
  }
  const self = own(ALIGN, low("align-self"));
  if (self && self !== "baseline") box.alignSelf = self;
  const grow = Number(at("flex-grow") || NaN), basis = len("flex-basis");
  if (grow > 0) { box.flexGrow = Math.min(100, grow); box.flexShrink = 1; }
  if (basis !== null && basis !== "auto") box.flexBasis = basis;
  if (box.flexShrink === undefined) box.flexShrink = low("flex-shrink") === "0" ? 0 : 1;
  for (const s of SIDES) {
    const k = s.toLowerCase(), p = len(`padding-${k}`), g = len(`margin-${k}`), w = len(`border-${k}-width`), style = low(`border-${k}-style`);
    if (typeof p === "number" ? p > 0 : p && p !== "auto") box[`padding${s}`] = typeof p === "number" ? Math.min(400, p) : p!;
    if (g === "auto" || (typeof g === "number" && g > 0)) box[`margin${s}`] = typeof g === "number" ? Math.min(400, g) : g;
    if (style && style !== "none" && style !== "hidden") {
      const wide = typeof w === "number" ? w : w === null && !said.has(`border-${k}-width`) ? 3 : 0;
      if (wide > 0) { box[`border${s}Width`] = Math.min(40, wide); box.borderColor = colour(at(`border-${k}-color`)) ?? box.borderColor ?? flow.color; if (style === "dashed" || style === "dotted") box.borderStyle = style; }
    }
  }
  const width = len("width"), most = len("max-width"), least = len("min-width"), height = len("height"), tall = len("min-height"), round = len("border-radius");
  if (width !== null && width !== "auto") box.width = width;
  if (least !== null && least !== "auto" && typeof least === "number") box.minWidth = Math.min(least, screen.width);
  box.maxWidth = typeof most === "number" || (typeof most === "string" && most !== "auto") ? most : "100%";
  // The least height and not the height: with larger text on the phone the words need more room.
  const highest = Math.max(typeof height === "number" ? height : 0, typeof tall === "number" ? tall : 0);
  if (highest > 0) box.minHeight = Math.min(4000, highest);
  if (typeof round === "number" ? round > 0 : round && round !== "auto") box.borderRadius = round as number | `${number}%`;
  const back = colour(at("background-color"));
  if (back && !back.endsWith(",0)")) box.backgroundColor = back;
  l.columns = low("grid-template-columns");
  l.over = /^(absolute|fixed)$/.test(low("position"));
  l.boxed = !!box.backgroundColor || SIDES.some((s) => box[`border${s}Width`] || box[`padding${s}`]);
  return l;
}

/** A shorthand as the longhands above ask for. */
function longhand(k: string, v: string): [string, string][] {
  const w = split(v, " "), four = (a: string, b = ""): [string, string][] => [["top", 0], ["right", 1], ["bottom", 2], ["left", 3]].map(([s, i]) => [`${a}-${s}${b}`, w[i as number] ?? w[(i as number) - 2] ?? w[0] ?? ""]);
  const side = /^border(?:-(top|right|bottom|left))?$/.exec(k);
  if (side) {
    const style = w.find((x) => /^(none|hidden|solid|dashed|dotted|double|groove|ridge|inset|outset)$/i.test(x)) ?? "none", wide = w.find((x) => /^[\d.]/.test(x) || /^(calc|clamp|min|max)\(/.test(x)) ?? "3px", c = w.find((x) => colour(x) !== null) ?? "";
    return (side[1] ? [side[1]] : ["top", "right", "bottom", "left"]).flatMap((s): [string, string][] => [[`border-${s}-style`, style], [`border-${s}-width`, wide], [`border-${s}-color`, c]]);
  }
  switch (k) {
    case "margin": case "padding": return four(k);
    case "border-width": case "border-style": case "border-color": return four("border", k.slice(6));
    case "margin-inline": case "padding-inline": { const a = k.split("-")[0]!; return [[`${a}-left`, w[0] ?? ""], [`${a}-right`, w[1] ?? w[0] ?? ""]]; }
    case "margin-block": case "padding-block": { const a = k.split("-")[0]!; return [[`${a}-top`, w[0] ?? ""], [`${a}-bottom`, w[1] ?? w[0] ?? ""]]; }
    case "gap": case "grid-gap": return [["row-gap", w[0] ?? ""], ["column-gap", w[1] ?? w[0] ?? ""]];
    case "background": return [["background-color", backgroundColour(v) ?? "transparent"]];
    case "background-image": { const c = backgroundColour(v); return c ? [["background-color", c]] : []; }
    case "background-color": return [[k, colour(v) ?? "transparent"]];
    case "border-radius": return [[k, w[0]?.split("/")[0] ?? ""]];
    case "flex-flow": return w.map((x): [string, string] => [/wrap/.test(x) ? "flex-wrap" : "flex-direction", x]);
    case "place-items": return [["align-items", w[0] ?? ""], ["justify-content", w[1] ?? w[0] ?? ""]];
    case "flex": {
      if (v === "none") return [["flex-grow", "0"], ["flex-shrink", "0"]];
      const nums = w.filter((x) => /^[\d.]+$/.test(x)), basis = w.find((x) => !/^[\d.]+$/.test(x));
      return [["flex-grow", nums[0] ?? (v === "auto" || basis ? "1" : "0")], ...(nums[1] ? [["flex-shrink", nums[1]] as [string, string]] : []), ["flex-basis", basis ?? (nums.length ? "0px" : "auto")]];
    }
    case "font": {
      const i = w.findIndex((x) => /^[\d.]+(px|rem|em|pt|%)/.test(x) || x.startsWith("clamp(")), [size = "", lead] = (w[i] ?? "").split("/");
      return i < 0 ? [] : [["font-size", size], ["line-height", lead ?? "normal"], ["font-weight", w.slice(0, i).find((x) => /^(\d{3}|bold|normal)$/.test(x)) ?? "400"], ["font-family", w.slice(i + 1).join(" ")]];
    }
    default: return [[k, v]];
  }
}
