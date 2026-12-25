/**
 * A board's page as a tree of names and words. Nothing in it can run.
 *
 * The phone doesn't open the page in a web view: even a locked one runs the page's scripts and can
 * send itself to another address. This reads the text once, from front to back, and keeps the few
 * attributes a drawing needs. A script's text is skipped and an address is never kept, except a
 * picture that is inside the page itself.
 *
 * It follows a browser's tree where the desktop's comments depend on it: `pathOf` has to name an
 * element the way lib/designframe.ts `cssPath` does. For a page whose scripts change the tree, or
 * with badly nested tags, the two can differ; the words of the element go along for that.
 */
export interface El {
  tag: string;
  id: string;
  classes: string[];
  attrs: Record<string, string>;
  kids: (El | string)[];
  up: El | null;
}
export interface Page {
  root: El;
  body: El;
  /** The page's own style sheets, in order. */
  css: string[];
  scripts: number;
  /** Style sheets elsewhere, which aren't fetched. */
  sheets: number;
  /** Something past a limit was left out. */
  cut: boolean;
  /** Tags and attributes read. */
  steps: number;
}

/** In characters, pictures inside the page included. The desktop takes 2 MB of HTML and puts up to 6 MB of pictures in. */
export const MAX_HTML = 11_000_000;
/** Of the work, and not only of what is kept: a page of 2 MB can hold a million tags, and each closing one looks up to MAX_DEPTH boxes back. */
export const MAX_STEPS = 60_000;
const MAX_ELEMENTS = 6000, MAX_DEPTH = 200, MAX_CSS = 400_000, MAX_TEXT = 400_000;
const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
const RAW = new Set(["script", "style", "textarea", "title", "noscript", "iframe", "noframes", "xmp"]);
const HEAD = new Set(["base", "link", "meta", "title", "style", "script", "noscript"]);
/** What a new one closes by itself, up to the nearest of `within`. */
const ENDS: Record<string, { ends: string[]; within: string[] }> = {
  li: { ends: ["li"], within: ["ul", "ol", "menu"] }, dt: { ends: ["dt", "dd"], within: ["dl"] }, dd: { ends: ["dt", "dd"], within: ["dl"] },
  tr: { ends: ["tr", "td", "th"], within: ["table"] }, td: { ends: ["td", "th"], within: ["tr", "table"] }, th: { ends: ["td", "th"], within: ["tr", "table"] },
  tbody: { ends: ["tbody", "thead", "tfoot", "tr", "td", "th"], within: ["table"] }, tfoot: { ends: ["tbody", "thead", "tfoot", "tr", "td", "th"], within: ["table"] }, option: { ends: ["option"], within: ["select", "datalist"] },
};
const CLOSES_P = new Set("address article aside blockquote details div dl fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr main menu nav ol p pre section table ul".split(" "));
const KEEP = new Set(["style", "alt", "title", "hidden", "placeholder", "value", "type", "checked", "disabled", "colspan", "width", "height", "aria-label", "role", "open", "data-theme", "data-state", "data-active", "aria-hidden", "aria-selected", "aria-current"]);

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", copy: "©", reg: "®", trade: "™", hellip: "…", mdash: "—", ndash: "–", middot: "·", bull: "•", times: "×", euro: "€", pound: "£", yen: "¥", deg: "°", laquo: "«", raquo: "»", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", larr: "←", uarr: "↑", rarr: "→", darr: "↓", check: "✓", ensp: " ", emsp: " ", thinsp: " ", zwnj: "‌", shy: "­" };
export const decode = (s: string): string => (s.includes("&") ? s.replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([a-zA-Z]{2,8}));/g, (all, d?: string, x?: string, n?: string) => {
  if (n) return Object.hasOwn(NAMED, n) ? NAMED[n]! : all;
  const c = d ? Number(d) : parseInt(x!, 16);
  return c > 0 && c <= 0x10ffff && !(c >= 0xd800 && c <= 0xdfff) ? String.fromCodePoint(c) : "�";
}) : s);

const el = (tag: string, up: El | null): El => ({ tag, id: "", classes: [], attrs: {}, kids: [], up });

export function parse(html: string): Page {
  const root = el("html", null), body = el("body", root), page: Page = { root, body, css: [], scripts: 0, sheets: 0, cut: html.length > MAX_HTML, steps: 0 };
  root.kids.push(body);
  let at: El = body, depth = 0, made = 0, cssSize = 0, said = 0, i = 0, inBody = false, dropped = 0;
  const text = page.cut ? "" : html, name = /[a-zA-Z][a-zA-Z0-9:-]*/y, attr = /[\s/]*([^\s=>/"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+)))?/y;
  const say = (raw: string) => {
    if (!raw || dropped) return;
    if ((said += raw.length) > MAX_TEXT) { page.cut = true; return; }
    const t = decode(raw);
    if (!inBody && !t.trim()) return;
    inBody = true;
    if (typeof at.kids.at(-1) === "string") at.kids.push((at.kids.pop() as string) + t); else at.kids.push(t);
  };
  const up = () => { if (at !== body) { at = at.up!; depth--; } };
  /** Out of the nearest `tags`, unless one of `within` comes first. */
  const leave = (tags: string[], within: string[]) => {
    let hit: El | null = null;
    for (let e: El = at; e !== body && !within.includes(e.tag); e = e.up!) if (tags.includes(e.tag)) hit = e;
    if (hit) { while (at !== hit) up(); up(); }
  };
  while (i < text.length) {
    if (++page.steps > MAX_STEPS) { page.cut = true; break; }
    const lt = text.indexOf("<", i);
    if (lt < 0) { say(text.slice(i)); break; }
    if (lt > i) say(text.slice(i, lt));
    const c = text[lt + 1];
    if (c === "!" || c === "?") {
      const end = text.startsWith("<!--", lt) ? text.indexOf("-->", lt + 4) + 2 : text.indexOf(">", lt);
      if (end < lt + 2) break;
      i = end + 1;
      continue;
    }
    const closing = c === "/";
    name.lastIndex = lt + (closing ? 2 : 1);
    const m = name.exec(text);
    if (!m) { say("<"); i = lt + 1; continue; }
    const tag = m[0].toLowerCase();
    i = name.lastIndex;
    if (closing) {
      const end = text.indexOf(">", i);
      if (end < 0) break;
      i = end + 1;
      if (dropped) { dropped--; continue; }
      if (tag === "body" || tag === "html" || tag === "head") continue;
      let e: El | null = at;
      while (e && e !== body && e.tag !== tag) e = e.up;
      if (e && e !== body) { while (at !== e) up(); up(); }
      continue;
    }
    const attrs: Record<string, string> = {};
    let id = "", cls = "", src = "";
    for (;;) {
      attr.lastIndex = i;
      const a = attr.exec(text);
      if (!a || ++page.steps > MAX_STEPS) break;
      i = attr.lastIndex;
      const k = a[1]!.toLowerCase(), v = a[2] ?? a[3] ?? a[4] ?? "";
      if (k === "id") id ||= decode(v.slice(0, 200)); else if (k === "class") cls ||= decode(v.slice(0, 2000));
      else if (k === "src") src ||= v; else if (k === "rel" && tag === "link" && /stylesheet/i.test(v)) page.sheets++;
      else if (KEEP.has(k) && !Object.hasOwn(attrs, k)) attrs[k] = decode(v.slice(0, 4000));
    }
    const gt = text.indexOf(">", i);
    if (gt < 0) break;
    const selfClosed = text[gt - 1] === "/";
    i = gt + 1;
    const fill = (e: El) => { e.id ||= id; if (!e.classes.length) e.classes = cls.split(/\s+/).filter(Boolean).slice(0, 60); for (const [k, v] of Object.entries(attrs)) if (!Object.hasOwn(e.attrs, k)) e.attrs[k] = v; };
    if (tag === "html") { fill(root); continue; }
    if (tag === "head") continue;
    if (tag === "body") { fill(body); inBody = true; continue; }
    let inner = "";
    if (RAW.has(tag)) {
      const end = new RegExp(`</${tag}`, "gi");
      end.lastIndex = i;
      const stop = end.exec(text)?.index ?? text.length;
      if (tag === "style" || tag === "textarea") inner = text.slice(i, stop);
      const close = text.indexOf(">", stop);
      i = close < 0 ? text.length : close + 1;
      if (tag === "script") page.scripts++;
      if (tag === "style") { cssSize += inner.length; if (cssSize <= MAX_CSS) page.css.push(inner); else page.cut = true; }
      if (tag !== "textarea") continue;
    } else if (HEAD.has(tag)) continue;
    inBody = true;
    if (dropped) { if (!VOID.has(tag) && !RAW.has(tag) && !selfClosed) dropped++; continue; }
    if (CLOSES_P.has(tag)) leave(["p"], ["button", "table", "td", "th"]);
    const rule = Object.hasOwn(ENDS, tag) ? ENDS[tag] : undefined;
    if (rule) leave(rule.ends, rule.within);
    if (tag === "tr" && at.tag === "table") { const b = at.kids.filter((k): k is El => typeof k !== "string" && k.tag === "tbody").at(-1) ?? el("tbody", at); if (!at.kids.includes(b)) at.kids.push(b); at = b; depth++; }
    const isVoid = VOID.has(tag) || RAW.has(tag) || (selfClosed && inSvg(at, tag));
    if (++made > MAX_ELEMENTS || depth >= MAX_DEPTH) { page.cut = true; if (!isVoid) dropped = 1; continue; }
    const e = el(tag, at);
    fill(e);
    if (tag === "img" && /^data:image\//i.test(src)) e.attrs.src = src;
    if (inner) e.kids.push(decode(inner.slice(0, 4000)));
    at.kids.push(e);
    if (!isVoid) { at = e; depth++; }
  }
  return page;
}
function inSvg(at: El, tag: string): boolean {
  for (let e: El | null = at; e; e = e.up) if (e.tag === "svg") return true;
  return tag === "svg";
}

export function wordsIn(e: El, most = 400): string {
  let out = "";
  const add = (x: El) => { for (const k of x.kids) { if (out.length > most) return; if (typeof k === "string") out += k; else add(k); } };
  add(e);
  return out.trim().replace(/\s+/g, " ").slice(0, most);
}
/** CSS.escape, which React Native hasn't got. */
export const cssEscape = (s: string): string => [...s].map((c, i, all) => {
  const n = c.codePointAt(0)!;
  if (n === 0) return "�";
  if (n < 0x20 || n === 0x7f || (/[0-9]/.test(c) && (i === 0 || (i === 1 && all[0] === "-")))) return `\\${n.toString(16)} `;
  if (c === "-" && all.length === 1) return "\\-";
  return n >= 0x80 || /[\w-]/.test(c) ? c : `\\${c}`;
}).join("");
/** As lib/designframe.ts cssPath. */
export function pathOf(e: El): string {
  const parts: string[] = [];
  for (let n: El | null = e; n && n.up && parts.length < 6; n = n.up) {
    if (n.id) { parts.unshift(`#${cssEscape(n.id)}`); break; }
    const same = n.up.kids.filter((k) => typeof k !== "string" && k.tag === n!.tag);
    parts.unshift(`${n.tag}:nth-of-type(${same.indexOf(n) + 1})`);
  }
  return parts.join(" > ");
}
/** As its `about`: the element's name and the start of its words. */
export function aboutOf(e: El): string { const w = wordsIn(e, 60); return e.tag + (w ? ` "${w}"` : ""); }
