/**
 * A chart's drawing as plain shapes, by the desktop's own sums (components/DataView.tsx Plot): the
 * axis covers the same marks, bars and areas start at zero, dates stand as far apart as they are.
 *
 * Other than on the desktop: many bars don't get thinner than a finger can tell apart. They come a
 * page at a time on the same axis, so the drawing never grows past the screen it is on either.
 */
import { domain, ticks, xLabel, type ChartEv } from "./gen/dataview.ts";
import { say } from "./words.ts";

type Pt = [number, number];
export interface Shape { d: string; series: number; dashed?: boolean }
export interface Plot {
  width: number; height: number;
  /** Where the values are drawn. */
  box: { left: number; top: number; width: number; height: number };
  yMarks: { y: number; text: string; zero: boolean }[];
  xMarks: { x: number; text: string }[];
  bars: Shape[]; areas: Shape[]; lines: Shape[];
  dots: { x: number; y: number; series: number }[];
  /** The burndown's straight line. */
  ideal: string;
  refs: { y: number; label: string }[];
  /** `series` null: about the point, not one line. `n` is its number in the list under the chart. */
  pins: { n: number; x: number; y: number; at: number; series: number | null }[];
  band: number;
  x: (i: number) => number; y: (v: number) => number;
  nearest: (px: number) => number;
}
export const flows = (ev: ChartEv): boolean => ev.kind === "line" || ev.kind === "step" || ev.kind === "area" || ev.kind === "burndown";
/** How many points one page of bars holds at this width. Lines are always whole. */
export function perPage(ev: ChartEv, width: number): number {
  if (flows(ev)) return ev.points.length;
  const least = ev.kind === "bar_stacked" ? 14 : Math.max(14, ev.series.length * 8 + 6), fit = Math.max(1, Math.floor((width - 60) / least));
  return Math.min(ev.points.length, fit);
}

const r1 = (v: number) => Math.round(v * 10) / 10;
function bar(x: number, y0: number, y1: number, w: number, round: boolean): string {
  const up = y1 < y0, h = Math.max(Math.abs(y1 - y0), 1), end = up ? y0 - h : y0 + h, r = round ? Math.min(4, w / 2, h) : 0, s = up ? 1 : -1;
  return `M${r1(x)},${r1(y0)}V${r1(end + s * r)}${r ? `Q${r1(x)},${r1(end)} ${r1(x + r)},${r1(end)}` : ""}H${r1(x + w - r)}${r ? `Q${r1(x + w)},${r1(end)} ${r1(x + w)},${r1(end + s * r)}` : ""}V${r1(y0)}Z`;
}
function path(pts: (Pt | null)[], step: boolean): string {
  let d = "", open = false;
  for (const p of pts) {
    if (!p) { open = false; continue; }
    d += !open ? `M${r1(p[0])},${r1(p[1])}` : step ? `H${r1(p[0])}V${r1(p[1])}` : `L${r1(p[0])},${r1(p[1])}`;
    open = true;
  }
  return d;
}

/** `scale`: the phone's text size. `page`: which page of bars. */
export function plot(ev: ChartEv, width: number, height: number, scale = 1, page = 0): Plot {
  const n = ev.points.length, flow = flows(ev), size = perPage(ev, width), from = flow ? 0 : Math.min(page * size, Math.max(0, n - 1)), to = flow ? n : Math.min(n, from + size);
  const [lo, hi] = domain(ev), marks = ticks(lo, hi, height < 240 * scale ? 4 : 5), low = marks[0]!, high = marks.at(-1)!;
  const axis = (v: number) => say(v, ev.format, ev.currency, true), letter = 6.6 * scale;
  const pins = ev.annotations ?? [];
  const left = Math.min(width * 0.4, Math.max(...marks.map((t) => axis(t).length)) * letter + 10), top = pins.length ? 28 : 10, bottom = 12 + 14 * scale;
  const w = Math.max(width - left - 12, 10), h = Math.max(height - top - bottom, 10);
  const y = (v: number) => top + h - ((v - low) / (high - low || 1)) * h, band = w / Math.max(size, 1);
  const xs = flow ? ev.xs : undefined, span = xs ? xs.at(-1)! - xs[0]! || 1 : 1;
  const x = (i: number) => (!flow ? left + band * (i - from + 0.5) : n === 1 ? left + w / 2 : xs ? left + (w * (xs[i]! - xs[0]!)) / span : left + (w * i) / (n - 1));
  const value = (i: number, key: string): number | null => { const v = ev.points[i]?.[key]; return typeof v === "number" ? v : null; };
  const out: Plot = {
    width, height, box: { left, top, width: w, height: h }, band, x, y,
    yMarks: marks.map((t) => ({ y: y(t), text: axis(t), zero: t === 0 })), xMarks: [], bars: [], areas: [], lines: [], dots: [], ideal: "", refs: (ev.lines ?? []).map((l) => ({ y: y(l.y), label: l.label })), pins: [],
    nearest(px) {
      if (!flow) return Math.min(to - 1, Math.max(from, from + Math.floor((px - left) / band)));
      let best = 0;
      for (let i = 1; i < n; i++) if (Math.abs(x(i) - px) < Math.abs(x(best) - px)) best = i;
      return best;
    },
  };

  if (ev.kind === "bar_stacked") {
    const bw = Math.max(3, Math.min(36, band * 0.62));
    for (let i = from; i < to; i++) {
      let up = 0, down = 0;
      const vals = ev.series.map((s) => value(i, s.key) ?? 0), lastUp = vals.map((v) => v > 0).lastIndexOf(true), lastDown = vals.map((v) => v < 0).lastIndexOf(true);
      vals.forEach((v, j) => {
        if (!v) return;
        const a = v > 0 ? up : down, b = a + v, end = j === (v > 0 ? lastUp : lastDown);
        if (v > 0) up = b; else down = b;
        out.bars.push({ d: bar(x(i) - bw / 2, y(a), y(b) + (end ? 0 : v > 0 ? 2 : -2), bw, end), series: j });
      });
    }
  } else if (!flow) {
    const k = ev.series.length, bw = Math.max(2, Math.min(28, (band * 0.72 - 2 * (k - 1)) / k)), all = bw * k + 2 * (k - 1);
    for (let i = from; i < to; i++) ev.series.forEach((s, j) => { const v = value(i, s.key); if (v !== null) out.bars.push({ d: bar(x(i) - all / 2 + j * (bw + 2), y(0), y(v), bw, true), series: j }); });
  } else {
    ev.series.forEach((s, j) => {
      const pts = ev.points.map((_, i): Pt | null => { const v = value(i, s.key); return v === null ? null : [x(i), y(v)]; });
      if (ev.kind === "area") {
        const ground = r1(y(Math.max(low, 0))), runs: Pt[][] = [[]];
        for (const p of pts) if (p) runs.at(-1)!.push(p); else runs.push([]);
        out.areas.push({ d: runs.filter((r) => r.length > 1).map((r) => `M${r1(r[0]![0])},${ground}L${r.map((q) => q.map(r1).join(",")).join("L")}L${r1(r.at(-1)![0])},${ground}Z`).join(""), series: j });
      }
      const step = ev.kind === "step";
      if (s.dash_from === undefined) out.lines.push({ d: path(pts, step), series: j, dashed: !!s.dashed });
      else out.lines.push({ d: path(pts.slice(0, s.dash_from + 1), step), series: j }, { d: path(pts.slice(s.dash_from), step), series: j, dashed: true });
      if (n <= 16) for (const p of pts) if (p) out.dots.push({ x: p[0], y: p[1], series: j });
    });
    if (ev.ideal) out.ideal = path(ev.ideal.map((v, i): Pt => [x(i), y(v)]), false);
  }

  let end = -Infinity;
  for (let i = from; i < to; i++) {
    const full = [...xLabel(ev, ev.points[i]!.x)], text = full.length > 14 ? `${full.slice(0, 13).join("")}…` : full.join(""), half = Math.min(text.length, 14) * 3.3 * scale;
    const at = Math.max(half, Math.min(width - half, x(i)));
    if (at - half < end + 8 || Math.abs(at - x(i)) > Math.max(half, 20)) continue;
    end = at + half;
    out.xMarks.push({ x: at, text });
  }

  const seats = new Map<number, number>();
  pins.forEach((p, k) => {
    if (p.i < from || p.i >= to) return;
    const vals = (p.series ? [p.series] : ev.series.map((s) => s.key)).map((key) => value(p.i, key)).filter((v) => v !== null);
    const v = ev.kind === "bar_stacked" ? vals.reduce((t, a) => t + Math.max(a, 0), 0) : vals.length ? Math.max(...vals) : low, nth = seats.get(p.i) ?? 0;
    seats.set(p.i, nth + 1);
    out.pins.push({ n: k + 1, x: x(p.i), y: y(v), at: Math.max(top - 16, y(v) - 16 - nth * 19), series: p.series ? ev.series.findIndex((s) => s.key === p.series) : null });
  });
  return out;
}

/** A ring's slices as arcs round (0, 0), each with its share. Only for whole, positive numbers of one series. */
export function ring(ev: ChartEv, radius: number): { total: number; slices: { d: string; value: number; share: number }[] } {
  const key = ev.series[0]!.key, vals = ev.points.map((p) => (typeof p[key] === "number" ? (p[key] as number) : 0)), total = vals.reduce((a, b) => a + b, 0);
  const gap = vals.filter((v) => v > 0).length > 1 ? 2 / radius : 0;
  let from = -Math.PI / 2;
  return { total, slices: vals.map((value) => {
    const sweep = total ? (value / total) * Math.PI * 2 : 0, a = from + gap / 2, b = from + Math.max(sweep - gap / 2, gap / 2);
    from += sweep;
    if (!sweep) return { d: "", value, share: 0 };
    const end = sweep >= Math.PI * 2 ? b - 0.0001 : b, p = (t: number) => `${(radius * Math.cos(t)).toFixed(2)},${(radius * Math.sin(t)).toFixed(2)}`;
    return { d: `M${p(a)}A${radius},${radius} 0 ${end - a > Math.PI ? 1 : 0} 1 ${p(end)}`, value, share: (value / total) * 100 };
  }) };
}

/** The desktop's series colours (dataview.css), in their fixed order. They follow light or dark, never the accent. */
export const COLORS = {
  dark: ["#199e70", "#d95926", "#3987e5", "#c98500", "#d55181", "#008300", "#9085e9", "#e66767"],
  light: ["#1baf7a", "#eb6834", "#2a78d6", "#eda100", "#e87ba4", "#008300", "#6250d6", "#e34948"],
} as const;
export const colorOf = (light: boolean, i: number): string => COLORS[light ? "light" : "dark"][((i % 8) + 8) % 8]!;
