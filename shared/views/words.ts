/** A view in words: its values, its size, and what a picture shows for somebody who doesn't see it. */
import { overdue, pinsAt, pinText, xLabel, type Card, type ChartEv, type Col, type DataEv, type FlowEv, type FlowNode, type Row } from "./gen/dataview.ts";
import { hostOf } from "./read.ts";

export { pinText, xLabel };

const formats = new Map<string, Intl.NumberFormat>();
function format(key: string, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  let f = formats.get(key);
  if (!f) formats.set(key, f = new Intl.NumberFormat(undefined, options));
  return f;
}
/** `fmt` of the desktop, but with its formats kept: making one for each cell is slow on a phone. views.check.ts holds the two together. */
export function say(v: unknown, how = "number", currency = "", compact = false): string {
  if (typeof v !== "number" || !Number.isFinite(v)) return v === null || v === undefined ? "" : String(v);
  const small: Intl.NumberFormatOptions = compact ? { notation: "compact", maximumFractionDigits: 1 } : {};
  if (how === "percent") return `${format(`%${compact}`, { maximumFractionDigits: 1, ...small }).format(v)}%`;
  if (how === "money" && currency) {
    try { return format(`${currency}${compact}`, { style: "currency", currency, ...small }).format(v); } catch { /* a code this phone doesn't know: as a number */ }
  }
  return how === "money" && !compact ? format("money", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v) : format(`n${compact}`, { maximumFractionDigits: 2, ...small }).format(v);
}
export const numeric = (c: Col): boolean => c.type === "money" || c.type === "number" || c.type === "percent" || c.type === "progress";
/** A cell as it reads. A link reads as whose it is; its whole address is where it can be opened. */
export function cellText(v: Row[string] | undefined, c: Col): string {
  if (v === null || v === undefined) return "";
  if (c.type === "link") return hostOf(String(v));
  return numeric(c) ? say(v, c.type === "progress" ? "percent" : c.type, c.currency) : String(v);
}
export const some = (n: number, one: string, many = `${one}s`): string => `${say(n)} ${n === 1 ? one : many}`;

const CHART: Record<ChartEv["kind"], string> = { bar: "Bar chart", bar_horizontal: "Bar chart", bar_stacked: "Stacked bar chart", line: "Line chart", step: "Step chart", area: "Area chart", donut: "Ring chart", burndown: "Burndown chart" };
export const kindName = (ev: DataEv): string =>
  ev.view === "table" ? "Sheet" : ev.view === "chart" ? (ev.outlook?.length ? "Projection" : CHART[ev.kind]) : ev.view === "kanban" ? "Board" : ev.view === "stats" ? "Figures"
    : ev.view === "diff" ? (ev.files.some((f) => f.old !== null) ? "Code change" : "Code") : ev.kind === "flow" ? "Flow diagram" : "Timeline";
/** How much there is of it: "5 rows", "+2 −2 in 2 files". */
export function sizeOf(ev: DataEv): string {
  switch (ev.view) {
    case "table": return some(ev.rows.length, "row");
    case "chart": return some(ev.points.length, "point");
    case "kanban": return `${some(ev.count, "card")} in ${some(ev.columns.length, "column")}`;
    case "stats": return some(ev.items.length, "figure");
    case "diff": return `${ev.files.some((f) => f.old !== null) ? `${some(ev.added, "line")} added, ${say(ev.removed)} removed, ` : ""}${some(ev.files.length, "file")}`;
    default: return ev.kind === "flow" ? some(ev.nodes.length, "step") : some(ev.items.length, "event");
  }
}

const number = (v: unknown): number | null => (typeof v === "number" ? v : null);
/** Each series in a sentence: where it starts and ends, its highest and its lowest. */
export function chartWords(ev: ChartEv): string[] {
  const v = (x: number) => say(x, ev.format, ev.currency), x = (i: number) => xLabel(ev, ev.points[i]!.x);
  return ev.series.map((s) => {
    const all = ev.points.flatMap((p, i) => { const y = number(p[s.key]); return y === null ? [] : [{ i, y }]; });
    if (!all.length) return `${s.label}: no values.`;
    const by = (f: (a: number, b: number) => boolean) => all.reduce((a, b) => (f(b.y, a.y) ? b : a)), high = by((a, b) => a > b), low = by((a, b) => a < b);
    if (all.length === 1) return `${s.label}: ${v(high.y)} at ${x(high.i)}.`;
    const ends = ev.kind === "bar_horizontal" || ev.kind === "donut" ? "" : `from ${v(all[0]!.y)} at ${x(all[0]!.i)} to ${v(all.at(-1)!.y)} at ${x(all.at(-1)!.i)}, `;
    return `${s.label}: ${ends}highest ${v(high.y)} at ${x(high.i)}, lowest ${v(low.y)} at ${x(low.i)}.`;
  });
}
/** One place along a chart, value by value, as its tip on the desktop lists it. */
export function pointRows(ev: ChartEv, i: number): { label: string; value: string; series: number | null }[] {
  const p = ev.points[i];
  if (!p) return [];
  const v = (x: number | null) => (x === null ? "no value" : say(x, ev.format, ev.currency));
  const rows: ReturnType<typeof pointRows> = ev.series.map((s, j) => ({ label: s.label, value: v(number(p[s.key])), series: j }));
  if (ev.kind === "bar_stacked" && ev.series.length > 1) rows.push({ label: "Total", value: v(ev.series.reduce((t, s) => t + (number(p[s.key]) ?? 0), 0)), series: null });
  if (ev.ideal) rows.push({ label: "Ideal", value: v(ev.ideal[i]!), series: null });
  return rows;
}
export const pinsOf = (ev: ChartEv, i: number): string[] => pinsAt(ev, i).map((p) => [pinText(ev, p), p.note].filter(Boolean).join(". "));

/** A flow without its drawing: the steps in the order they were given, each with where it leads. */
export function steps(ev: FlowEv): { step: FlowNode; box: string; to: { label: string; id: string; name: string }[] }[] {
  const name = new Map(ev.nodes.map((s) => [s.id, s.label]));
  return ev.nodes.map((step) => ({
    step, box: ev.clusters?.find((c) => c.nodes.includes(step.id))?.label ?? "",
    to: ev.edges.filter((e) => e.from === step.id).map((e) => ({ label: e.label, id: e.to, name: name.get(e.to)! })),
  }));
}
export const STEP = { process: "", decision: "Decision", terminal: "Start or end" } as const;
export const STATE = { "": "", done: "Done", now: "Now", next: "Next" } as const;

/** Everything on a card, for one stop of a screen reader. */
export function cardWords(card: Card, column: string, asOf?: string): string {
  return [card.key, card.title, card.priority && `priority ${card.priority}`, card.note, card.tags?.length ? `tagged ${card.tags.join(", ")}` : "", card.assignee, card.due && `${overdue(card.due, column, asOf) ? "overdue, " : ""}due ${card.due}`].filter(Boolean).join(", ");
}
/** Where a comment on code is: "line 12", "old lines 3 to 4", "line 3, characters 35 to 54". */
export function spotOf(c: { side: string; at?: string; from: [number, number]; to: [number, number] }): string {
  const [, a, ca, b, cb] = /^(\d+)(?::(\d+))?(?:-(\d+)(?::(\d+))?)?$/.exec(c.at ?? "") ?? [null, String(c.from[0]), String(c.from[1]), String(c.to[0]), String(c.to[1])], old = c.side === "old" ? "old " : "";
  if (b && b !== a) return `${old}lines ${a} to ${b}`;
  return `${old}line ${a}${ca ? `, ${cb && cb !== ca ? `characters ${ca} to ${cb}` : `character ${ca}`}` : ""}`;
}
/** The day a kept view was kept, off its id: "2026-12-25". */
export const keptOn = (id: string): string => /^\d{4}-\d{2}-\d{2}(?=_)/.exec(id)?.[0] ?? "";
