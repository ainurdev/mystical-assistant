/**
 * A view as a phone may draw it, read out of a `data` event or a kept file.
 *
 * bridge/data_views.py already typed and totalled it, but a kept view is a file anybody could have
 * edited, and a newer desktop may send what this app doesn't know. So everything is looked at again:
 * a field of the wrong kind is left out, a list stops at the desktop's own limit and says so, and
 * what can't be drawn as its kind is drawn as a sheet, or named and not drawn. It never throws.
 *
 * All text is one line of plain text without control characters or the marks that reorder what
 * stands around them. The marks that join letters stay: Persian needs them. Nothing is ever read
 * as markup, and no address in a view is opened or fetched by reading it.
 */
import { chartSheet, type BoardCol, type Card, type ChartEv, type Col, type DataEv, type FlowEv, type Row, type Series, type Stat, type TableEv } from "./gen/dataview.ts";
import type { DiffComment, DiffFile } from "./gen/codediff.ts";

/** The desktop's own limits (data_views.py). */
export const MOST = { rows: 5000, columns: 60, points: 500, series: 8, boardColumns: 30, cards: 1000, stats: 12, steps: 60, arrows: 120, boxes: 12, events: 100, files: 20, lines: 4000, comments: 100, pins: 340, refs: 8 } as const;

export type Kind = DataEv["view"];
export interface View {
  ev: DataEv;
  /** What was left out, in words. Empty: the whole view. */
  short: string[];
}
export interface Unread { ev: null; title: string; why: string }
export type Read = View | Unread;

type Body = Record<string, unknown>;
export const isObject = (x: unknown): x is Body => typeof x === "object" && x !== null && !Array.isArray(x);
const MARKS = /[\u061c\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff\ufff9-\ufffb]/g;
/** One line of plain text. */
export function clean(x: unknown, most = 2000): string {
  if (typeof x !== "string") return typeof x === "number" && Number.isFinite(x) ? String(x) : "";
  const s = x.slice(0, most * 2 + 16).replace(MARKS, "").replace(/[\s\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").trim();
  if (s.length <= most) return s;
  // Never half of a character that takes two places.
  const cut = s.slice(0, most - 1);
  return `${/[\ud800-\udbff]$/.test(cut) ? cut.slice(0, -1) : cut}…`;
}
/** Code keeps its spacing. A mark that reorders text is written out, since in code it can hide what a line does. */
export const cleanCode = (s: string): string =>
  s.replace(/[\u061c\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g, (c) => `<U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}>`)
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "\ufffd");
/** A web address, or null. No other scheme gets through, and nothing a browser reads as another host. */
export const link = (x: unknown): string | null =>
  (typeof x === "string" && x.length <= 2000 && /^https?:\/\/[^\s\\/?#]/i.test(x) && !/[\s\\\u0000-\u001f\u007f-\u009f]/.test(x) && x.replace(MARKS, "") === x ? x : null);
/** Whose address it is, without a name or password in front. */
export const hostOf = (url: string): string => /^https?:\/\/(?:[^/?#]*@)?([^/?#]*)/i.exec(url)?.[1] ?? "";

const num = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);
const list = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
const code3 = (x: unknown): string => (typeof x === "string" && /^[A-Z]{3}$/.test(x) ? x : "");
const oneOf = <T extends string>(x: unknown, of: readonly T[], other: T): T => (of.includes(x as T) ? (x as T) : other);
const FORMATS = ["number", "money", "percent", "text"] as const;
const TYPES = ["text", "number", "money", "percent", "progress", "date", "link"] as const;
const CHARTS = ["bar", "bar_horizontal", "bar_stacked", "line", "step", "area", "donut", "burndown"] as const;
const n = (x: number) => x.toLocaleString("en-US");

export function readView(raw: unknown): Read {
  const b = isObject(raw) ? raw : {}, title = clean(b.title, 200) || "Untitled view";
  try {
    return read(b, title);
  } catch {
    return { ev: null, title, why: "It isn't in a form this app can read." };
  }
}

function read(b: Body, title: string): Read {
  const short: string[] = [];
  const most = (x: unknown, limit: number, what: string): unknown[] => {
    const all = list(x);
    if (all.length > limit) short.push(`Only the first ${n(limit)} of ${n(all.length)} ${what} are here.`);
    return all.slice(0, limit);
  };
  const head = { type: "data" as const, title, caption: clean(b.caption, 400), source: clean(b.source, 200), as_of: clean(b.as_of, 40), ref: clean(b.ref, 40) };
  const no = (why: string): Unread => ({ ev: null, title, why });
  const yes = (ev: DataEv): View => ({ ev, short });

  if (b.view === "table") {
    const columns = most(b.columns, MOST.columns, "columns").filter(isObject).filter((c) => typeof c.key === "string" && c.key !== "")
      .map((c): Col => ({ key: c.key as string, label: clean(c.label, 100) || clean(c.key, 100), type: oneOf(c.type, TYPES, "text"), currency: code3(c.currency) }));
    if (!columns.length) return no("It has no columns.");
    const given = most(b.rows, MOST.rows, "rows").filter(isObject), sums = isObject(b.totals) ? b.totals : {};
    const rows = given.map((r) => Object.fromEntries(columns.map((c) => [c.key, cell(Object.hasOwn(r, c.key) ? r[c.key] : null, c.type)])) as Row);
    // A sum over rows that aren't all here would be read as the sum of what is.
    const totals = Object.fromEntries(columns.flatMap((c) => { const v = Object.hasOwn(sums, c.key) && !short.length ? num(sums[c.key]) : null; return v === null ? [] : [[c.key, v]]; }));
    return yes({ ...head, view: "table", columns, rows, totals });
  }

  if (b.view === "chart") {
    const series = most(b.series, MOST.series, "series").filter(isObject).filter((s) => typeof s.key === "string" && s.key !== "" && s.key !== "x")
      .map((s): Series => ({ key: s.key as string, label: clean(s.label, 100) || clean(s.key, 100), ...(s.dashed === true ? { dashed: true } : {}) }));
    const all = list(b.points).length, points = most(b.points, MOST.points, "points").filter(isObject)
      .map((p) => ({ x: clean(p.x, 120), ...Object.fromEntries(series.map((s) => [s.key, Object.hasOwn(p, s.key) ? num(p[s.key]) : null])) }) as Row);
    if (!series.length || !points.length) return no("It has no numbers to draw.");
    const whole = points.length === all, at = (i: unknown): i is number => Number.isInteger(i) && (i as number) >= 0 && (i as number) < points.length;
    list(b.series).filter(isObject).forEach((g) => { const s = series.find((x) => x.key === g.key); if (s && at(g.dash_from)) s.dash_from = g.dash_from; });
    const xs = whole ? list(b.xs).map(num).filter((v) => v !== null) : [], ideal = whole ? list(b.ideal).map(num).filter((v) => v !== null) : [];
    const ev: ChartEv = {
      ...head, view: "chart", kind: oneOf(b.kind, CHARTS, "bar"), x_label: clean(b.x_label, 100), y_label: clean(b.y_label, 100), format: oneOf(b.format, FORMATS, "number"), currency: code3(b.currency), series, points,
      ...(xs.length === points.length && xs.every((v, i) => !i || v >= xs[i - 1]!) ? { xs } : {}),
      ...(ideal.length === points.length ? { ideal } : {}),
      annotations: most(b.annotations, MOST.pins, "notes").filter(isObject).filter((a) => at(a.i)).map((a) => ({
        i: a.i as number, label: clean(a.label, 160), note: clean(a.note, 300), series: series.some((s) => s.key === a.series) ? (a.series as string) : "", ...(num(a.amount) === null ? {} : { amount: a.amount as number }) })),
      lines: most(b.lines, MOST.refs, "lines").filter(isObject).filter((l) => num(l.y) !== null).map((l) => ({ y: l.y as number, label: clean(l.label, 80) })),
      outlook: list(b.outlook).slice(0, MOST.series).filter(isObject).filter((o) => num(o.end) !== null && num(o.low) !== null)
        .map((o) => ({ series: String(o.series), label: clean(o.label, 100), end: o.end as number, low: o.low as number, low_x: clean(o.low_x, 40) })),
    };
    const key = series[0]!.key, pie = ev.kind === "donut" && (series.length > 1 || points.length > MOST.series || points.some((p) => (p[key] as number) < 0));
    if (!CHARTS.includes(b.kind as "bar") || pie) {
      short.push(pie ? "Its numbers don't make a ring, so it is shown as a sheet." : "This app doesn't know this kind of chart, so it is shown as a sheet.");
      return yes({ ...head, view: "table", ...chartSheet(ev) } satisfies TableEv);
    }
    return yes(ev);
  }

  if (b.view === "kanban") {
    let left: number = MOST.cards, had = 0;
    const columns = most(b.columns, MOST.boardColumns, "columns").filter(isObject).map((c): BoardCol => {
      const given = list(c.cards).filter(isObject), cards = given.slice(0, left).map((k): Card => ({
        title: clean(k.title, 300) || "Untitled", key: clean(k.key, 40), assignee: clean(k.assignee, 80), due: clean(k.due, 10) || null, priority: clean(k.priority, 20), note: clean(k.note, 400),
        tags: list(k.tags).slice(0, 8).map((t) => clean(t, 40)).filter(Boolean), url: link(k.url) }));
      had += given.length; left -= cards.length;
      const limit = num(c.limit);
      return { name: clean(c.name, 80) || "Unnamed", cards, limit: limit && limit > 0 ? limit : null };
    });
    if (!columns.length) return no("It has no columns.");
    if (had > MOST.cards) short.push(`Only the first ${n(MOST.cards)} of ${n(had)} cards are here.`);
    return yes({ ...head, view: "kanban", columns, count: columns.reduce((t, c) => t + c.cards.length, 0) });
  }

  if (b.view === "stats") {
    const items = most(b.items, MOST.stats, "figures").filter(isObject).map((s): Stat => {
      const v = num(s.value), format = v === null ? "text" : oneOf(s.format, FORMATS, "number");
      return { label: clean(s.label, 80), value: v === null || format === "text" ? clean(s.value, 80) : v, format, currency: code3(s.currency), delta: num(s.delta), note: clean(s.note, 160) };
    });
    return items.length ? yes({ ...head, view: "stats", items }) : no("It has no figures.");
  }

  if (b.view === "diagram" && b.kind === "timeline") {
    const items = most(b.items, MOST.events, "events").filter(isObject)
      .map((i) => ({ date: clean(i.date, 40), label: clean(i.label, 200), note: clean(i.note, 300), state: oneOf(i.state, ["", "done", "now", "next"] as const, "") }));
    return items.length ? yes({ ...head, view: "diagram", kind: "timeline", items }) : no("It has no events.");
  }

  if (b.view === "diagram" && b.kind === "flow") {
    const seen = new Set<string>(), nodes = most(b.nodes, MOST.steps, "steps").filter(isObject).flatMap((s): FlowEv["nodes"] => {
      const id = typeof s.id === "string" ? s.id : "";
      if (!id || seen.has(id)) return [];
      seen.add(id);
      return [{ id, label: clean(s.label, 120) || clean(id, 80), note: clean(s.note, 160), shape: oneOf(s.shape, ["process", "decision", "terminal"] as const, "process"), group: clean(s.group, 60), comment: clean(s.comment, 1000) }];
    });
    if (!nodes.length) return no("It has no steps.");
    const edges = most(b.edges, MOST.arrows, "arrows").filter(isObject).filter((e) => seen.has(e.from as string) && seen.has(e.to as string)).map((e) => ({ from: e.from as string, to: e.to as string, label: clean(e.label, 60) }));
    const boxed = new Set<string>(), named = new Set<string>();
    const clusters = most(b.clusters, MOST.boxes, "boxes").filter(isObject).flatMap((c) => {
      const id = typeof c.id === "string" ? c.id : "";
      if (!id || named.has(id)) return [];
      named.add(id);
      const inside = list(c.nodes).filter((x): x is string => typeof x === "string" && seen.has(x) && !boxed.has(x) && !!boxed.add(x));
      return inside.length ? [{ id, label: clean(c.label, 80) || clean(id, 80), comment: clean(c.comment, 1000), nodes: [...new Set(inside)] }] : [];
    });
    return yes({ ...head, view: "diagram", kind: "flow", nodes, edges, clusters, groups: [...new Set(nodes.map((s) => s.group).filter(Boolean))], direction: oneOf(b.direction, ["", "right", "down"] as const, "") });
  }

  if (b.view === "diff") {
    const side = (x: unknown): string | null => {
      if (typeof x !== "string") return null;
      const all = x.replace(/\r\n?/g, "\n").split("\n");
      if (all.length > MOST.lines) short.push(`Only the first ${n(MOST.lines)} of ${n(all.length)} lines of a file are here.`);
      return all.slice(0, MOST.lines).join("\n");
    };
    const spot = (x: unknown): [number, number] | null => (Array.isArray(x) && Number.isInteger(x[0]) && Number.isInteger(x[1]) ? [x[0], x[1]] : null);
    const start = (x: unknown) => (Number.isInteger(x) && (x as number) > 0 ? (x as number) : 1);
    const files = most(b.files, MOST.files, "files").filter(isObject).flatMap((f): DiffFile[] => {
      const old = side(f.old), now = side(f.new);
      if (now === null && old === null) return [];
      return [{
        path: clean(f.path, 300) || "file", language: clean(f.language, 40), old: now === null ? null : old, new: now ?? old!, old_start: start(f.old_start), new_start: start(f.new_start),
        comments: most(f.comments, MOST.comments, "comments").filter(isObject).flatMap((c): DiffComment[] => {
          const from = spot(c.from), to = spot(c.to);
          return from && to ? [{ side: c.side === "old" ? "old" : "new", from, to, text: clean(c.text, 1000), at: clean(c.at, 40) }] : [];
        }),
      }];
    });
    return files.length ? yes({ ...head, view: "diff", files, added: num(b.added) ?? 0, removed: num(b.removed) ?? 0, comments: files.reduce((t, f) => t + f.comments.length, 0) }) : no("It has no code.");
  }
  return no("This app doesn't know this kind of view yet. A newer version may.");
}

function cell(v: unknown, type: Col["type"]): string | number | null {
  if (type === "link") return link(v);
  const x = num(v);
  if (type === "number" || type === "money" || type === "percent" || type === "progress") return x ?? (clean(v) || null);
  return x ?? (clean(v) || null);
}

/** What the agent, the store or a kept file adds beside the view itself. */
const BESIDE = new Set(["seq", "turn_id", "at", "saved_from"]);
/** One view, as `_same` in bridge/saved_views.py means it, but by value: a number that went through a phone comes back as 5 where the desktop wrote 5.0. */
export function sameView(a: unknown, b: unknown, top = true): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => sameView(x, b[i], false));
  if (!isObject(a) || !isObject(b)) return false;
  const keys = (o: Body) => Object.keys(o).filter((k) => !(top && BESIDE.has(k))), mine = keys(a);
  return mine.length === keys(b).length && mine.every((k) => Object.hasOwn(b, k) && sameView(a[k], b[k], false));
}
