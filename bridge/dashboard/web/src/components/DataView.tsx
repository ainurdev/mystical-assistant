import { Component, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  chartSheet, delimited, domain, flatten, fmt, hasComments, layoutFlow, matches, nodePath, overdue, pinsAt, pinText, sorted, splitViews, sumOf, ticks, xLabel,
  type BoardCol, type Card, type ChartEv, type Col, type DataEv, type FlowEv, type KanbanEv, type Row, type StatsEv, type TableEv, type TimelineEv,
} from "../lib/dataview";
import { saveView, sendFile, useRefSession } from "../lib/readapi";
import { openItemTab } from "../lib/itemtabs";
import { xlsx } from "../lib/viewexport";
import { usePanZoom } from "../lib/panzoom";
import { DiffView } from "./DiffView";
import { Mark, NoteList } from "./ViewNotes";
import { pdfOf } from "../lib/viewpdf";
import { viewPng } from "../lib/viewpng";

// A sheet, chart, board, diagram, row of figures or diff an agent showed on the turn (show_data
// and show_diff, bridge/data_views.py; the diff draws in components/DiffView). Hand-built SVG, as neither app has a chart library and these four
// don't justify one. The same file is in both apps, styled by dataview.css: it needs no API,
// only what's on the event, so a chat scrolled back to in a year still draws.
//
// Colour: series take --dv-1..8 in fixed order, validated in both modes against the
// surface (the dataviz method's validator). It follows the theme's light or dark, never its
// accent, so a burn line doesn't change colour when you change palette. Text stays in text
// tokens. Status colour is only for a past-due card and a column over its limit, and both say
// so in words. A chart has one axis, always: two units are two charts, and show_data's schema
// tells the agent that.

const series = (i: number) => `var(--dv-${(i % 8) + 1})`;
const ROW = 30;
const WINDOW_FROM = 200;

function useSize(): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement | null>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ob = new ResizeObserver(() => setW(el.clientWidth));
    ob.observe(el);
    setW(el.clientWidth);
    return () => ob.disconnect();
  }, []);
  return [ref, w];
}

// ---- sheet ------------------------------------------------------------------

type Sheet = { columns: Col[]; rows: Row[]; totals: Record<string, number> };

function useSheet(sheet: Sheet) {
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null);
  const [q, setQ] = useState("");
  const rows = useMemo(() => {
    const kept = q ? sheet.rows.filter((r) => matches(r, sheet.columns, q)) : sheet.rows;
    return sorted(kept, sort?.key ?? null, sort?.dir ?? 1);
  }, [sheet, q, sort]);
  const totals = useMemo(() => (q ? sumOf(rows, sheet.columns, sheet.totals) : sheet.totals), [q, rows, sheet]);
  // Ascending, descending, then back to how the agent had it.
  const toggle = (key: string) => setSort((s) => (s?.key !== key ? { key, dir: 1 } : s.dir === 1 ? { key, dir: -1 } : null));
  return { rows, totals, sort, q, setQ, toggle };
}
type SheetState = ReturnType<typeof useSheet>;

function cellText(v: Row[string], c: Col) {
  if (c.type === "progress") return fmt(v, "percent");
  if (c.type === "money" || c.type === "number" || c.type === "percent") return fmt(v, c.type, c.currency);
  return v === null || v === undefined ? "" : String(v);
}

function Cell({ v, c }: { v: Row[string]; c: Col }) {
  if (c.type === "link" && typeof v === "string") {
    let host = v;
    try { host = new URL(v).host; } catch { /* as written */ }
    return <a href={v} target="_blank" rel="noopener noreferrer">{host}</a>;
  }
  if (c.type === "progress" && typeof v === "number") {
    return <span className="dv-progress"><span className="dv-track" aria-hidden><i style={{ width: `${Math.max(0, Math.min(100, v))}%` }} /></span><span className="dv-progress-n">{cellText(v, c)}</span></span>;
  }
  return <>{cellText(v, c)}</>;
}

const numeric = (c: Col) => c.type === "money" || c.type === "number" || c.type === "percent" || c.type === "progress";

function SheetTable({ cols, st, full }: { cols: Col[]; st: SheetState; full: boolean }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [top, setTop] = useState(0);
  const big = st.rows.length > WINDOW_FROM;
  const seen = ref.current?.clientHeight || 420;
  const from = big ? Math.max(0, Math.floor(top / ROW) - 20) : 0;
  const to = big ? Math.min(st.rows.length, from + Math.ceil(seen / ROW) + 40) : st.rows.length;
  const hasTotals = cols.some((c) => c.key in st.totals);
  return (
    <div className="dv-sheet" data-full={full || undefined} ref={ref} onScroll={big ? (e) => setTop(e.currentTarget.scrollTop) : undefined}
      tabIndex={0} role="region" aria-label="Sheet">
      <table>
        <thead>
          <tr>
            {cols.map((c) => {
              const on = st.sort?.key === c.key;
              return (
                <th key={c.key} data-n={numeric(c) || undefined} aria-sort={on ? (st.sort!.dir === 1 ? "ascending" : "descending") : undefined}>
                  <button type="button" title={`Sort by ${c.label || "this column"}`} onClick={() => st.toggle(c.key)}>
                    {c.label}<span className="dv-sort" data-on={on || undefined} aria-hidden>{on ? (st.sort!.dir === 1 ? "▲" : "▼") : "↕"}</span>
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {from > 0 ? <tr style={{ height: from * ROW }} aria-hidden /> : null}
          {st.rows.slice(from, to).map((r, i) => (
            <tr key={from + i}>
              {cols.map((c) => {
                const text = cellText(r[c.key], c);
                return <td key={c.key} data-n={numeric(c) || undefined} title={text.length > 30 ? text : undefined}><Cell v={r[c.key]} c={c} /></td>;
              })}
            </tr>
          ))}
          {to < st.rows.length ? <tr style={{ height: (st.rows.length - to) * ROW }} aria-hidden /> : null}
          {!st.rows.length ? <tr><td colSpan={cols.length} className="dv-none">No rows match.</td></tr> : null}
        </tbody>
        {hasTotals ? (
          <tfoot>
            <tr>
              {cols.map((c, i) => (
                <td key={c.key} data-n={numeric(c) || undefined}>
                  {c.key in st.totals ? fmt(st.totals[c.key], c.type, c.currency) : i === 0 ? (st.q ? "SHOWN" : "TOTAL") : ""}
                </td>
              ))}
            </tr>
          </tfoot>
        ) : null}
      </table>
    </div>
  );
}

// The Mini App is a webview that drops a blob download without a word.
const canDownload = () => !(window as unknown as { Telegram?: { WebApp?: { initData?: string } } }).Telegram?.WebApp?.initData;

// ---- chart ------------------------------------------------------------------

function barPath(x: number, y0: number, y1: number, w: number, round: boolean): string {
  const up = y1 < y0;
  const h = Math.max(Math.abs(y1 - y0), 1);
  const yEnd = up ? y0 - h : y0 + h;
  const r = round ? Math.min(4, w / 2, h) : 0;
  const s = up ? 1 : -1;
  return `M${x},${y0}V${yEnd + s * r}` + (r ? `Q${x},${yEnd} ${x + r},${yEnd}` : "") + `H${x + w - r}`
    + (r ? `Q${x + w},${yEnd} ${x + w},${yEnd + s * r}` : "") + `V${y0}Z`;
}

function lines(pts: ([number, number] | null)[], step = false): string {
  let d = "", open = false;
  for (const p of pts) {
    if (!p) { open = false; continue; }
    // A step holds its value until the moment it changes.
    d += !open ? `M${p[0]},${p[1]}` : step ? `H${p[0]}V${p[1]}` : `L${p[0]},${p[1]}`;
    open = true;
  }
  return d;
}

function Legend({ items }: { items: { label: string; color: string; dashed?: boolean }[] }) {
  return (
    <ul className="dv-legend">
      {items.map((it) => (
        <li key={it.label}><span className="dv-swatch" data-dashed={it.dashed || undefined} style={it.dashed ? { borderTopColor: it.color } : { background: it.color }} />{it.label}</li>
      ))}
    </ul>
  );
}

function Plot({ ev, full }: { ev: ChartEv; full: boolean }) {
  const [ref, w] = useSize();
  const [at, setAt] = useState<number | null>(null);
  const n = ev.points.length;
  const H = full ? Math.max(360, window.innerHeight - 190) : w && w < 480 ? 220 : 280;
  const [lo, hi] = domain(ev);
  const marks = ticks(lo, hi, H < 240 ? 4 : 5);
  const yLo = marks[0], yHi = marks[marks.length - 1];
  const axis = (v: number) => fmt(v, ev.format, ev.currency, true);
  const flowing = ev.kind === "line" || ev.kind === "step" || ev.kind === "area" || ev.kind === "burndown";
  const pins = ev.annotations ?? [];
  const labelled = flowing && w >= 480 && ev.series.length <= 4;
  const m = { l: Math.max(...marks.map((t) => axis(t).length)) * 6.6 + 10, r: labelled ? 96 : 12, t: pins.length ? 26 : 10, b: ev.x_label ? 42 : 24 };
  const pw = Math.max(w - m.l - m.r, 10), ph = H - m.t - m.b;
  const y = (v: number) => m.t + ph - ((v - yLo) / (yHi - yLo || 1)) * ph;
  const band = pw / Math.max(n, 1);
  const xs = flowing ? ev.xs : undefined;
  const span = xs ? xs[xs.length - 1] - xs[0] || 1 : 1;
  const x = (i: number) => (!flowing ? m.l + band * (i + 0.5) : n === 1 ? m.l + pw / 2
    : xs ? m.l + (pw * (xs[i] - xs[0])) / span : m.l + (pw * i) / (n - 1));
  const nearest = (px: number) => {
    if (!flowing) return Math.min(n - 1, Math.max(0, Math.floor((px - m.l) / band)));
    let best = 0;
    for (let i = 1; i < n; i++) if (Math.abs(x(i) - px) < Math.abs(x(best) - px)) best = i;
    return best;
  };
  const pos = (e: React.PointerEvent<SVGSVGElement>) => e.clientX - e.currentTarget.getBoundingClientRect().left;
  const clip = (s: string, c: number) => (s.length > c ? `${s.slice(0, c - 1)}…` : s);
  const num = (v: unknown): number | null => (typeof v === "number" ? v : null);

  const bars: ReactNode[] = [];
  if (w && ev.kind === "bar") {
    const k = ev.series.length;
    const bw = Math.max(2, Math.min(28, (band * 0.72 - 2 * (k - 1)) / k));
    const span = bw * k + 2 * (k - 1);
    ev.points.forEach((p, i) => ev.series.forEach((s, j) => {
      const v = num(p[s.key]);
      if (v === null) return;
      bars.push(<path key={`${i}-${j}`} d={barPath(x(i) - span / 2 + j * (bw + 2), y(0), y(v), bw, true)} fill={series(j)} />);
    }));
  }
  if (w && ev.kind === "bar_stacked") {
    const bw = Math.max(3, Math.min(36, band * 0.62));
    ev.points.forEach((p, i) => {
      let up = 0, down = 0;
      const vals = ev.series.map((s) => num(p[s.key]));
      const lastUp = vals.map((v) => (v ?? 0) > 0).lastIndexOf(true), lastDown = vals.map((v) => (v ?? 0) < 0).lastIndexOf(true);
      vals.forEach((v, j) => {
        if (!v) return;
        const from = v > 0 ? up : down, to = from + v;
        if (v > 0) up = to; else down = to;
        // the 2px of surface between segments comes off the segment's far end
        const top = j === (v > 0 ? lastUp : lastDown);
        const y1 = y(to) + (top ? 0 : v > 0 ? 2 : -2);
        bars.push(<path key={`${i}-${j}`} d={barPath(x(i) - bw / 2, y(from), y1, bw, top)} fill={series(j)} />);
      });
    });
  }

  const flows: ReactNode[] = [];
  const ends: { x: number; y: number; label: string }[] = [];
  if (w && flowing) {
    ev.series.forEach((s, j) => {
      const pts = ev.points.map((p, i) => { const v = num(p[s.key]); return v === null ? null : ([x(i), y(v)] as [number, number]); });
      if (ev.kind === "area") {
        let run: [number, number][] = [];
        const fills: string[] = [];
        for (const p of [...pts, null]) {
          if (p) { run.push(p); continue; }
          if (run.length > 1) fills.push(`M${run[0][0]},${y(Math.max(yLo, 0))}L${run.map((q) => q.join(",")).join("L")}L${run[run.length - 1][0]},${y(Math.max(yLo, 0))}Z`);
          run = [];
        }
        flows.push(<path key={`f${j}`} d={fills.join("")} fill={series(j)} opacity={0.16} />);
      }
      const stepped = ev.kind === "step";
      const dash = s.dashed ? "6 5" : undefined;
      if (s.dash_from !== undefined) {
        // What happened is solid; from here on it's a forecast.
        flows.push(<path key={`l${j}`} d={lines(pts.slice(0, s.dash_from + 1), stepped)} fill="none" stroke={series(j)} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />);
        flows.push(<path key={`lf${j}`} d={lines(pts.slice(s.dash_from), stepped)} fill="none" stroke={series(j)} strokeWidth={2} strokeDasharray="6 5" strokeLinejoin="round" />);
      } else {
        flows.push(<path key={`l${j}`} d={lines(pts, stepped)} fill="none" stroke={series(j)} strokeWidth={2} strokeDasharray={dash} strokeLinejoin="round" strokeLinecap={dash ? undefined : "round"} />);
      }
      if (n <= 16) pts.forEach((p, i) => { if (p) flows.push(<circle key={`d${j}-${i}`} cx={p[0]} cy={p[1]} r={4} fill={series(j)} stroke="var(--dv-surface)" strokeWidth={2} />); });
      const last = pts.filter(Boolean).pop();
      // at the line's own end: a burndown stops at today, well short of the axis
      if (last && !ev.outlook) ends.push({ x: last[0], y: last[1], label: s.label });
    });
    if (ev.ideal) {
      flows.unshift(<path key="ideal" d={lines(ev.ideal.map((v, i) => [x(i), y(v)]))} fill="none" stroke="var(--txd)" strokeWidth={1.5} strokeDasharray="4 4" />);
      ends.push({ x: x(n - 1), y: y(ev.ideal[ev.ideal.length - 1]), label: "Ideal" });
    }
  }
  ends.sort((a, b) => a.y - b.y).forEach((e, i) => { if (i && e.y - ends[i - 1].y < 14) e.y = ends[i - 1].y + 14; });

  const point = at === null ? null : ev.points[at];
  const sum = point && ev.kind === "bar_stacked" ? ev.series.reduce((t, s) => t + (num(point[s.key]) ?? 0), 0) : null;
  const keys = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const d = e.key === "ArrowRight" ? 1 : -1;
    setAt((i) => (i === null ? (d > 0 ? 0 : n - 1) : Math.min(n - 1, Math.max(0, i + d))));
  };
  const legend: { label: string; color: string; dashed?: boolean }[] = ev.series.map((s, i) => ({ label: s.label, color: series(i), dashed: s.dashed }));
  // Labels along the axis wherever they fit: on a time axis some dates sit close together.
  let lastEnd = -Infinity;
  const xMarks = w ? ev.points.flatMap((p, i) => {
    const text = clip(xLabel(ev, p.x), 14);
    const half = text.length * 3.3;
    if (x(i) - half < lastEnd + 8 || x(i) + half > w) return [];
    lastEnd = x(i) + half;
    return [{ i, text }];
  }) : [];
  // Where each pin stands: over its value, stacked if a point has several.
  const seat = new Map<number, number>();
  const pinAt = pins.map((p, k) => {
    const pt = ev.points[p.i];
    const keys = p.series ? [p.series] : ev.series.map((s) => s.key);
    const vals = keys.map((key) => num(pt?.[key])).filter((v): v is number => v !== null);
    const v = ev.kind === "bar_stacked" ? vals.reduce((t, a) => t + Math.max(a, 0), 0) : vals.length ? Math.max(...vals) : yLo;
    const nth = seat.get(p.i) ?? 0;
    seat.set(p.i, nth + 1);
    const color = p.series ? series(ev.series.findIndex((s) => s.key === p.series)) : "var(--txm)";
    return { n: k + 1, x: x(p.i), y: y(v), cy: Math.max(m.t - 16, y(v) - 16 - nth * 19), color };
  });
  if (ev.ideal) legend.push({ label: "Ideal", color: "var(--txd)", dashed: true } as (typeof legend)[number]);

  return (
    <div className="dv-chart">
      {legend.length > 1 ? <Legend items={legend} /> : null}
      {ev.y_label ? <div className="dv-axis-name">{ev.y_label}</div> : null}
      <div className="dv-plot" ref={ref} style={{ height: H }} tabIndex={0} onKeyDown={keys} onBlur={() => setAt(null)}
        role="img" aria-label={`${ev.title}: ${n} points. The arrow keys step through them, and the table view lists them.`}>
        {w ? (
          <svg width={w} height={H} style={{ touchAction: "pan-y" }}
            onPointerMove={(e) => { if (e.pointerType === "mouse") setAt(nearest(pos(e))); }}
            onPointerLeave={(e) => { if (e.pointerType === "mouse") setAt(null); }}
            onPointerDown={(e) => { if (e.pointerType === "mouse") return; const i = nearest(pos(e)); setAt((c) => (c === i ? null : i)); }}>
            {marks.map((t) => (
              <g key={t}>
                <line x1={m.l} x2={m.l + pw} y1={y(t)} y2={y(t)} stroke={t === 0 ? "var(--dv-zero)" : "var(--dv-grid)"} strokeWidth={1} />
                <text x={m.l - 8} y={y(t) + 3.5} textAnchor="end" className="dv-tick">{axis(t)}</text>
              </g>
            ))}
            {xMarks.map((l) => <text key={l.i} x={x(l.i)} y={m.t + ph + 16} textAnchor="middle" className="dv-tick">{l.text}</text>)}
            {(ev.lines ?? []).map((l, i) => (
              <g key={`r${i}`}>
                <line x1={m.l} x2={m.l + pw} y1={y(l.y)} y2={y(l.y)} stroke="var(--txm)" strokeWidth={1} strokeDasharray="2 4" />
                {l.label ? <text x={m.l + pw} y={y(l.y) - 4} textAnchor="end" className="dv-tick">{l.label}</text> : null}
              </g>
            ))}
            {ev.x_label ? <text x={m.l + pw / 2} y={H - 4} textAnchor="middle" className="dv-tick">{ev.x_label}</text> : null}
            {at !== null && !flowing ? <rect x={m.l + band * at} y={m.t} width={band} height={ph} fill="var(--dv-hover)" /> : null}
            {bars}
            {flows}
            {pinAt.map((p) => (
              <g key={`p${p.n}`}>
                <line x1={p.x} x2={p.x} y1={p.cy + 8} y2={p.y} stroke={p.color} strokeWidth={1} />
                <circle cx={p.x} cy={p.cy} r={8} fill="var(--dv-surface)" stroke={p.color} strokeWidth={1.5} />
                <text x={p.x} y={p.cy + 3.5} textAnchor="middle" className="dv-pin">{p.n}</text>
              </g>
            ))}
            {labelled ? ends.map((e) => <text key={e.label} x={e.x + 8} y={e.y + 3.5} className="dv-end">{clip(e.label, 12)}</text>) : null}
            {at !== null && flowing ? (
              <g>
                <line x1={x(at)} x2={x(at)} y1={m.t} y2={m.t + ph} stroke="var(--dv-zero)" strokeWidth={1} />
                {ev.series.map((s, j) => { const v = num(point?.[s.key]); return v === null ? null : <circle key={j} cx={x(at)} cy={y(v)} r={5} fill={series(j)} stroke="var(--dv-surface)" strokeWidth={2} />; })}
              </g>
            ) : null}
          </svg>
        ) : null}
        {point && at !== null ? (
          <div className="dv-tip" style={x(at) > w / 2 ? { right: w - x(at) + 12 } : { left: x(at) + 12 }}>
            <div className="dv-tip-x">{xLabel(ev, point.x)}</div>
            {ev.series.map((s, j) => (
              <div key={s.key} className="dv-tip-row"><span className="dv-swatch" style={{ background: series(j) }} /><span>{s.label}</span><b>{num(point[s.key]) === null ? "–" : fmt(point[s.key], ev.format, ev.currency)}</b></div>
            ))}
            {sum !== null && ev.series.length > 1 ? <div className="dv-tip-row dv-tip-sum"><span className="dv-swatch" data-none /><span>Total</span><b>{fmt(sum, ev.format, ev.currency)}</b></div> : null}
            {ev.ideal ? <div className="dv-tip-row"><span className="dv-swatch" data-dashed /><span>Ideal</span><b>{fmt(ev.ideal[at], ev.format, ev.currency)}</b></div> : null}
            {pinsAt(ev, at).map((p, k) => (
              <div key={k} className="dv-tip-pin">{pinText(ev, p)}{p.note ? <span> {p.note}</span> : null}</div>
            ))}
          </div>
        ) : null}
      </div>
      {pins.length ? (
        <ol className="dv-pins">
          {pins.map((p, k) => {
            const owner = p.series ? ev.series.find((s) => s.key === p.series)?.label : "";
            return (
              <li key={k} data-on={at === p.i || undefined} onPointerEnter={() => setAt(p.i)} onPointerLeave={() => setAt(null)}>
                <span className="dv-pin-n">{k + 1}</span>
                <span className="dv-pin-x">{xLabel(ev, ev.points[p.i]?.x)}</span>
                <span className="dv-pin-what">{pinText(ev, p)}{owner ? <em> {owner}</em> : null}{p.note ? <span className="dv-pin-note"> {p.note}</span> : null}</span>
              </li>
            );
          })}
        </ol>
      ) : null}
    </div>
  );
}

/** Long labels read along a row. Each value is written out, as there's no axis to read it off. */
function HBars({ ev }: { ev: ChartEv }) {
  const [lo, hi] = domain(ev);
  const range = hi - lo || 1;
  const zero = ((0 - lo) / range) * 100;
  return (
    <div className="dv-chart">
      {ev.series.length > 1 ? <Legend items={ev.series.map((s, i) => ({ label: s.label, color: series(i) }))} /> : null}
      <div className="dv-hbars" role="img" aria-label={ev.title}>
        {ev.points.map((p, i) => (
          <div key={i} className="dv-hrow">
            <div className="dv-hlabel" title={String(p.x)}>{String(p.x)}</div>
            <div className="dv-hgroup">
              {ev.series.map((s, j) => {
                const v = typeof p[s.key] === "number" ? (p[s.key] as number) : null;
                const size = v === null ? 0 : (Math.abs(v) / range) * 100;
                return (
                  <div key={s.key} className="dv-hline">
                    <div className="dv-htrack">
                      <i style={{ left: `${v !== null && v < 0 ? zero - size : zero}%`, width: `${size}%`, background: series(j) }} />
                    </div>
                    <span className="dv-hval">{v === null ? "–" : fmt(v, ev.format, ev.currency)}</span>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** The numbers a projection worked out, in words: what's left, and how close it gets to nothing. */
function Summaries({ ev }: { ev: ChartEv }) {
  return (
    <ul className="dv-sums">
      {(ev.outlook ?? []).map((s) => {
        const j = ev.series.findIndex((c) => c.key === s.series);
        return (
          <li key={s.series}>
            <span className="dv-swatch" style={{ background: series(j) }} />
            <span className="dv-sum-name">{s.label}</span>
            <span>ends at <b>{fmt(s.end, ev.format, ev.currency)}</b></span>
            <span data-low={s.low < 0 || undefined}>{s.low < 0 ? "⚠ goes below zero: " : "lowest "}<b>{fmt(s.low, ev.format, ev.currency)}</b> on {xLabel(ev, s.low_x)}</span>
          </li>
        );
      })}
    </ul>
  );
}

function Donut({ ev }: { ev: ChartEv }) {
  const [at, setAt] = useState<number | null>(null);
  const key = ev.series[0].key;
  const vals = ev.points.map((p) => (typeof p[key] === "number" ? (p[key] as number) : 0));
  const total = vals.reduce((a, b) => a + b, 0);
  const S = 200, R = 84, W = 22, c = S / 2;
  let from = -Math.PI / 2;
  const gap = vals.filter((v) => v > 0).length > 1 ? 2 / R : 0;      // 2px of surface between slices
  const arcs = vals.map((v, i) => {
    const sweep = total ? (v / total) * Math.PI * 2 : 0;
    const a = from + gap / 2, b = from + Math.max(sweep - gap / 2, gap / 2);
    from += sweep;
    if (!sweep) return null;
    // A full circle isn't an arc to SVG: stop just short of it.
    const end = sweep >= Math.PI * 2 ? b - 0.0001 : b;
    const d = `M${c + R * Math.cos(a)},${c + R * Math.sin(a)}A${R},${R} 0 ${end - a > Math.PI ? 1 : 0} 1 ${c + R * Math.cos(end)},${c + R * Math.sin(end)}`;
    return <path key={i} d={d} fill="none" stroke={series(i)} strokeWidth={at === i ? W + 4 : W} opacity={at === null || at === i ? 1 : 0.35}
      onPointerEnter={() => setAt(i)} onPointerLeave={() => setAt(null)} />;
  });
  const pct = (v: number) => (total ? `${fmt((v / total) * 100, "percent")}` : "");
  const shown = at === null ? total : vals[at];
  return (
    <div className="dv-donut">
      <svg viewBox={`0 0 ${S} ${S}`} role="img" aria-label={`${ev.title}: ${ev.points.map((p, i) => `${p.x} ${pct(vals[i])}`).join(", ")}`}>
        {arcs}
        <text x={c} y={c - 2} textAnchor="middle" className="dv-center">{fmt(shown, ev.format, ev.currency, String(Math.round(shown)).length > 6)}</text>
        <text x={c} y={c + 15} textAnchor="middle" className="dv-tick">{at === null ? "TOTAL" : pct(vals[at])}</text>
      </svg>
      <ul className="dv-slices">
        {ev.points.map((p, i) => (
          <li key={i} data-on={at === i || undefined} onPointerEnter={() => setAt(i)} onPointerLeave={() => setAt(null)}>
            <span className="dv-swatch" style={{ background: series(i) }} /><span className="dv-slice-name">{String(p.x)}</span>
            <b>{fmt(vals[i], ev.format, ev.currency)}</b><span className="dv-slice-pct">{pct(vals[i])}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---- board ------------------------------------------------------------------

function CardView({ card, column, asOf }: { card: Card; column: string; asOf?: string }) {
  const late = overdue(card.due, column, asOf);
  const title = card.url ? <a href={card.url} target="_blank" rel="noopener noreferrer">{card.title}</a> : card.title;
  return (
    <li className="dv-card">
      {card.key || card.priority ? <div className="dv-card-top"><span>{card.key}</span>{card.priority ? <span className="dv-prio">{card.priority.toUpperCase()}</span> : null}</div> : null}
      <div className="dv-card-title">{title}</div>
      {card.note ? <div className="dv-card-note">{card.note}</div> : null}
      {card.tags?.length ? <div className="dv-tags">{card.tags.map((t) => <span key={t}>{t}</span>)}</div> : null}
      {card.assignee || card.due ? (
        <div className="dv-card-foot"><span>{card.assignee}</span>{card.due ? <span data-late={late || undefined}>{late ? "⚠ overdue " : ""}{card.due}</span> : null}</div>
      ) : null}
    </li>
  );
}

function Board({ ev, full }: { ev: KanbanEv; full: boolean }) {
  return (
    <div className="dv-board" data-full={full || undefined} tabIndex={0} role="region" aria-label="Board">
      {ev.columns.map((c: BoardCol) => {
        const over = !!c.limit && c.cards.length > c.limit;
        return (
          <section key={c.name} className="dv-col">
            <header>
              <span className="dv-col-name">{c.name}</span>
              <span className="dv-col-n" data-over={over || undefined}>{over ? "⚠ " : ""}{c.cards.length}{c.limit ? ` / ${c.limit}` : ""}</span>
            </header>
            {c.cards.length ? <ul>{c.cards.map((k, i) => <CardView key={`${k.key}-${i}`} card={k} column={c.name} asOf={ev.as_of} />)}</ul> : <div className="dv-empty">Nothing here</div>}
          </section>
        );
      })}
    </div>
  );
}

// ---- figures ----------------------------------------------------------------

function Tiles({ ev }: { ev: StatsEv }) {
  return (
    <dl className="dv-tiles">
      {ev.items.map((s) => {
        const value = s.format === "text" ? String(s.value) : fmt(s.value, s.format, s.currency);
        return (
          <div key={s.label} className="dv-tile">
            <dt>{s.label}</dt>
            <dd>{value}</dd>
            {typeof s.delta === "number" ? <div className="dv-delta">{s.delta > 0 ? "▲ +" : s.delta < 0 ? "▼ " : ""}{fmt(s.delta, s.format === "text" ? "number" : s.format, s.currency)}</div> : null}
            {s.note ? <div className="dv-note">{s.note}</div> : null}
          </div>
        );
      })}
    </dl>
  );
}

// ---- diagrams ---------------------------------------------------------------

/** What a step or a box says when you hover it, tap it or tab to it: the full label and note
 *  (the drawing cuts them to fit), then the comment, which is only ever shown here. */
type FlowTip = { kind: "node" | "box"; id: string; left: number; top: number; title: string; note: string; comment: string; count?: number };

/** Also draws a Mermaid flowchart in Markdown (lib/mermaid), inside a `.dv` frame for its tokens. */
export function Flow({ ev, full, print, notes }: { ev: FlowEv; full: boolean; print?: boolean; notes?: boolean }) {
  const [ref, w] = useSize();
  const host = useRef<HTMLDivElement | null>(null);
  const [tip, setTip] = useState<FlowTip | null>(null);
  const layout = useMemo(() => {
    const right = layoutFlow(ev, "right");
    if (ev.direction) return layoutFlow(ev, ev.direction);
    if (print || (w && right.width <= w)) return right;
    if (w >= 560 && full) return right;
    // Neither fits: the narrower one scrolls less. A chain goes down; a fan (many steps off
    // one, like a map of channels) stays across, where down would be a row of them all.
    const down = layoutFlow(ev, "down");
    return down.width <= right.width ? down : right;
  }, [ev, w, full, print]);
  // Shrink a little to fit rather than pan, and past that pan rather than go unreadable. In a
  // chat the frame is as tall as the drawing at that size, up to most of the screen.
  const scale = print || !w || layout.width <= w ? 1 : Math.max(0.8, w / layout.width);
  const pz = usePanZoom(layout.width, layout.height, full, !!print, () => setTip(null));
  const tall = Math.max(140, Math.min(layout.height * scale + 2, Math.round(window.innerHeight * 0.7)));
  const shown = (g: string) => (g ? series(ev.groups.indexOf(g)) : "var(--dv-zero)");
  // Exported with its comments: each commented box and step gets a number, in reading order,
  // and the comments are listed under the drawing, since a picture has no hover.
  const marks = useMemo(() => {
    if (!notes) return null;
    const said = [
      ...layout.clusters.filter((c) => c.comment).map((c) => ({ key: `c${c.id}`, x: c.x, y: c.y, title: c.label, text: c.comment! })),
      ...layout.nodes.filter((n) => n.comment).map((n) => ({ key: `n${n.id}`, x: n.x, y: n.y, title: n.label, text: n.comment! })),
    ].sort((a, b) => a.y - b.y || a.x - b.x);
    return new Map(said.map((m, i) => [m.key, { ...m, n: i + 1 }]));
  }, [notes, layout]);
  // The wires that touch what's under the pointer stand out, so a step's paths read at a glance.
  const lit = useMemo(() => {
    if (!tip) return null;
    const ids = new Set(tip.kind === "node" ? [tip.id] : layout.clusters.find((c) => c.id === tip.id)?.nodes ?? []);
    return new Set(layout.arrows.flatMap((a, i) => (ids.has(a.from) || ids.has(a.to) ? [i] : [])));
  }, [tip, layout]);
  const open = (el: Element, t: Omit<FlowTip, "left" | "top">) => {
    const box = host.current?.getBoundingClientRect(), r = el.getBoundingClientRect();
    if (!box) return;
    const left = Math.max(0, Math.min(r.left - box.left, box.width - 280));
    setTip({ ...t, left, top: r.bottom - box.top + 6 });
  };
  const close = () => setTip(null);
  const hoverable = (has: boolean, t: () => Omit<FlowTip, "left" | "top">) => (has ? {
    tabIndex: 0, className: "dv-flow-hit",
    onMouseEnter: (e: React.MouseEvent) => open(e.currentTarget, t()),
    onMouseLeave: close,
    onFocus: (e: React.FocusEvent) => open(e.currentTarget, t()),
    onBlur: close,
    // A tap on a phone: no hover there, so a tap opens it and a second tap closes it.
    onClick: (e: React.MouseEvent) => { e.stopPropagation(); if (tip?.id === t().id && tip.kind === t().kind) close(); else open(e.currentTarget, t()); },
  } : {});
  return (
    <div className="dv-chart dv-flow-host" ref={host}>
      {ev.groups.length > 1 ? <Legend items={ev.groups.map((g, i) => ({ label: g, color: series(i) }))} /> : null}
      <div className="dv-flow" ref={ref}>
        {w || print ? (
          <div className="dv-pan" ref={pz.ref} tabIndex={print ? undefined : 0} role="img" data-full={full || undefined} {...pz.handlers}
            style={print ? undefined : full ? undefined : { height: tall }}
            aria-label={`${ev.title}: ${ev.nodes.map((n) => n.label).join(", ")}. Drag to move, pinch or ctrl and scroll to zoom.`}>
          <svg {...(print ? { width: layout.width, height: layout.height, viewBox: `0 0 ${layout.width} ${layout.height}` } : { width: "100%", height: "100%" })}>
          <g transform={print || !pz.view ? undefined : `translate(${pz.view.x} ${pz.view.y}) scale(${pz.view.k})`} opacity={print || pz.view ? 1 : 0}>
            {layout.clusters.map((c) => (
              <g key={`c${c.id}`} {...(print ? {} : hoverable(true, () => ({ kind: "box", id: c.id, title: c.label, note: "", comment: c.comment ?? "", count: c.nodes.length })))}>
                <rect x={c.x} y={c.y} width={c.w} height={c.h} rx={4} className="dv-box" data-on={tip?.kind === "box" && tip.id === c.id ? "" : undefined} />
                <text x={c.x + 10} y={c.y + 17} className="dv-box-name">{c.label}</text>
                {marks?.get(`c${c.id}`) ? <Mark x={c.x + 10 + c.label.length * 6.6 + 12} y={c.y + 13} n={marks.get(`c${c.id}`)!.n} />
                  : c.comment ? <circle cx={c.x + 10 + c.label.length * 6.6 + 7} cy={c.y + 13} r={3} className="dv-said-dot" /> : null}
              </g>
            ))}
            {layout.arrows.map((a, i) => {
              const on = lit?.has(i), off = lit && !on;
              const ink = on ? "var(--txb)" : "var(--txd)";
              return (
                <g key={i} opacity={off ? 0.3 : 1}>
                  <path d={a.d} fill="none" stroke={ink} strokeWidth={on ? 2 : 1.5} strokeLinejoin="round" strokeDasharray={a.back || a.dashed ? "4 4" : undefined} />
                  {a.head ? <path d={a.head} fill={ink} /> : null}
                  {a.tail ? <path d={a.tail} fill={ink} /> : null}
                </g>
              );
            })}
            {layout.nodes.map((n) => {
              const cut = n.lines.join(" ") !== n.label || (n.note && n.notes.join(" ") !== n.note);
              const has = !print && !!(n.comment || cut);
              const total = n.lines.length * 15 + n.notes.length * 13;
              return (
                <g key={n.id} {...hoverable(has, () => ({ kind: "node", id: n.id, title: n.label, note: n.note, comment: n.comment ?? "" }))}>
                  <path d={nodePath(n)} fill="var(--dv-surface)" stroke={shown(n.group)} strokeWidth={n.group ? 2 : 1} />
                  {n.lines.map((l, i) => (
                    <text key={i} x={n.x + n.w / 2} y={n.y + (n.h - total) / 2 + 12 + i * 15} textAnchor="middle" className="dv-node">{l}</text>
                  ))}
                  {n.notes.map((l, i) => (
                    <text key={`n${i}`} x={n.x + n.w / 2} y={n.y + (n.h - total) / 2 + n.lines.length * 15 + 10 + i * 13} textAnchor="middle" className="dv-tick">{l}</text>
                  ))}
                  {marks?.get(`n${n.id}`) ? <Mark x={n.x + n.w - (n.shape === "terminal" ? 16 : n.shape === "decision" ? 20 : 9)} y={n.y + 2} n={marks.get(`n${n.id}`)!.n} />
                    : n.comment ? <circle cx={n.x + n.w - (n.shape === "terminal" ? 16 : n.shape === "decision" ? 20 : 9)} cy={n.y + 9} r={3} className="dv-said-dot" /> : null}
                </g>
              );
            })}
            {layout.arrows.map((a, i) => (a.label ? (
              <g key={`l${i}`} opacity={lit && !lit.has(i) ? 0.4 : 1}>
                <rect x={a.lx - a.label.length * 3.2 - 4} y={a.ly - 8} width={a.label.length * 6.4 + 8} height={15} fill="var(--dv-surface)" />
                <text x={a.lx} y={a.ly + 3.5} textAnchor="middle" className="dv-tick">{a.label}</text>
              </g>
            ) : null))}
          </g>
          </svg>
          {print ? null : (
            <div className="dv-zoom" onPointerDown={(e) => e.stopPropagation()}>
              <button type="button" className="dv-btn" aria-label="Zoom out" onClick={() => pz.zoomBy(1 / 1.25)}>−</button>
              <button type="button" className="dv-btn dv-zoom-k" aria-label="Back to where it started" title="Back to where it started" onClick={pz.reset}>{Math.round((pz.view?.k ?? 1) * 100)}%</button>
              <button type="button" className="dv-btn" aria-label="Zoom in" onClick={() => pz.zoomBy(1.25)}>+</button>
              <button type="button" className="dv-btn" onClick={pz.fit}>FIT</button>
            </div>
          )}
          </div>
        ) : null}
      </div>
      {marks?.size ? <NoteList notes={[...marks.values()].map((m) => ({ n: m.n, title: m.title, text: m.text }))} /> : null}
      {tip && !print ? (
        <div className="dv-tip dv-flow-tip" role="tooltip" style={{ left: tip.left, top: tip.top }}>
          <div className="dv-tip-x">{tip.title}</div>
          {tip.note ? <div className="dv-flow-tip-note">{tip.note}</div> : null}
          {tip.comment ? <div className="dv-flow-tip-said">{tip.comment}</div> : null}
          {tip.count !== undefined ? <div className="dv-flow-tip-note">{tip.count === 1 ? "1 step" : `${tip.count} steps`}</div> : null}
        </div>
      ) : null}
    </div>
  );
}

const STATE = { done: "Done", now: "Now", next: "Next" };

function Timeline({ ev }: { ev: TimelineEv }) {
  return (
    <ol className="dv-time">
      {ev.items.map((it, i) => (
        <li key={i} data-state={it.state || undefined}>
          <span className="dv-time-dot" aria-hidden />
          <div className="dv-time-when">{it.date}{it.state ? <span className="dv-time-state">{STATE[it.state]}</span> : null}</div>
          <div className="dv-time-what">{it.label}</div>
          {it.note ? <div className="dv-time-note">{it.note}</div> : null}
        </li>
      ))}
    </ol>
  );
}

// ---- the frame ---------------------------------------------------------------

const noSheet: Sheet = { columns: [], rows: [], totals: {} };
const PRINT_ROWS = 200;
const nameOf = (title: string, ext: string) => `${title.replace(/[^\w-]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "view"}.${ext}`;

function Body({ ev, sheet, st, full, asTable, print, notes }: { ev: DataEv; sheet: Sheet; st: SheetState; full: boolean; asTable: boolean; print?: boolean; notes?: boolean }) {
  if (ev.view === "table" || (ev.view === "chart" && asTable)) return <SheetTable cols={sheet.columns} st={st} full={full} />;
  if (ev.view === "chart") {
    if (ev.kind === "donut") return <Donut ev={ev} />;
    if (ev.kind === "bar_horizontal") return <HBars ev={ev} />;
    return <>{ev.outlook?.length ? <Summaries ev={ev} /> : null}<Plot ev={ev} full={full} /></>;
  }
  if (ev.view === "kanban") return <Board ev={ev} full={full} />;
  if (ev.view === "stats") return <Tiles ev={ev} />;
  if (ev.view === "diagram") return ev.kind === "flow" ? <Flow ev={ev} full={full} print={print} notes={notes} /> : <Timeline ev={ev} />;
  if (ev.view === "diff") return <DiffView ev={ev} full={full} print={print} notes={notes} />;
  return null;
}

function Foot({ ev, st, total, cut }: { ev: DataEv; st: SheetState; total: number; cut?: number }) {
  return (
    <footer className="dv-foot">
      {ev.view === "table" ? <span>{cut ? `first ${cut} of ${total}` : st.q ? `${st.rows.length} of ${total}` : total} rows</span> : null}
      {ev.view === "kanban" ? <span>{ev.count} cards</span> : null}
      {ev.source ? <span>{ev.source}</span> : null}
      {ev.as_of ? <span>as of {ev.as_of}</span> : null}
    </footer>
  );
}

/** The whole view, off screen, with nothing scrolled away: what a PNG is painted from. */
function PrintCopy({ ev, sheet, st, asTable, notes, onDone }: { ev: DataEv; sheet: Sheet; st: SheetState; asTable: boolean; notes: boolean; onDone: (b: Blob | Error) => void }) {
  const ref = useRef<HTMLElement>(null);
  const cut = st.rows.length > PRINT_ROWS ? PRINT_ROWS : 0;
  const shown = useMemo(() => (cut ? { ...st, rows: st.rows.slice(0, cut) } : st), [st, cut]);
  useEffect(() => {
    let live = true;
    const t = window.setTimeout(() => {
      if (!ref.current || !live) return;
      viewPng(ref.current).then(onDone, (e) => onDone(e instanceof Error ? e : new Error("Couldn't make the picture.")));
    }, 160);      // a chart measures itself, then draws
    return () => { live = false; window.clearTimeout(t); };
  }, [onDone]);
  return createPortal(
    <section ref={ref} className="dv" data-print="" data-view={ev.view} aria-hidden>
      <header className="dv-head"><h4>{ev.title}</h4></header>
      {ev.caption ? <p className="dv-caption">{ev.caption}</p> : null}
      <div className="dv-body"><Body ev={ev} sheet={sheet} st={shown} full={false} asTable={asTable} print notes={notes} /></div>
      <Foot ev={ev} st={shown} total={sheet.rows.length} cut={cut} />
    </section>,
    document.body,
  );
}

type Item = { label: string; run: () => void | Promise<void> };

function ToolMenu({ label, items }: { label: string; items: Item[] }) {
  const [at, setAt] = useState<DOMRect | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!at) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setAt(null); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setAt(null); };
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener("pointerdown", away, true); window.removeEventListener("keydown", key); };
  }, [at]);
  const width = 200;
  return (
    <>
      <button type="button" className="dv-btn" aria-haspopup="menu" aria-expanded={!!at} onClick={(e) => setAt(at ? null : e.currentTarget.getBoundingClientRect())}>{label}</button>
      {at ? createPortal(
        <div ref={box} className="rd-menu dv-menu" role="menu" style={{ width, left: Math.max(8, Math.min(at.right - width, window.innerWidth - width - 8)),
          ...(at.bottom + 200 < window.innerHeight ? { top: at.bottom + 4 } : { bottom: window.innerHeight - at.top + 4 }) }}>
          {items.map((it) => <button key={it.label} type="button" role="menuitem" onClick={() => { setAt(null); void it.run(); }}>{it.label}</button>)}
        </div>, document.body) : null}
    </>
  );
}

/** An action run once, on mount, by its menu label ("PNG image", "Send to Telegram"): a row that
 *  doesn't draw the view (PROJECT ▸ Views) mounts one out of sight for it, and hears how it went. */
export type RunOnce = { label: string; done: (said: string) => void };

function Frame({ ev, savedId, onRemove, inTab, run }: { ev: DataEv; savedId?: string; onRemove?: (id: string) => void; inTab?: boolean; run?: RunOnce }) {
  const session = useRefSession();
  const ran = useRef(run);
  const [expanded, setFull] = useState(false);
  // A tab is EXPAND's room without leaving the window: the same full body, in the pane.
  const full = expanded || !!inTab;
  const [keptAs, setKeptAs] = useState(savedId ?? "");
  const [asTable, setAsTable] = useState(false);
  const [said, setSaid] = useState("");
  const [savedHere, setSavedHere] = useState(false);
  const [printing, setPrinting] = useState<{ done: (b: Blob | Error) => void; notes: boolean } | null>(null);
  const sheet = useMemo<Sheet>(() => (ev.view === "table" ? (ev as TableEv) : ev.view === "chart" ? chartSheet(ev) : noSheet), [ev]);
  const st = useSheet(sheet);
  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setFull(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expanded]);
  const tell = useCallback((text: string, stay = false) => {
    if (!stay && ran.current) { const r = ran.current; ran.current = undefined; r.done(text); }
    setSaid(text);
    if (!stay) window.setTimeout(() => setSaid((s) => (s === text ? "" : s)), 3500);
  }, []);
  const png = useCallback((notes = false) => new Promise<Blob>((resolve, reject) => {
    setPrinting({ notes, done: (b: Blob | Error) => {
      setPrinting(null);
      if (b instanceof Error) reject(b); else resolve(b);
    } });
  }), []);
  const commented = hasComments(ev);
  const flat = () => (ev.view === "table" ? { columns: sheet.columns, rows: st.rows, totals: st.q ? st.totals : sheet.totals } : flatten(ev));
  const attempt = async (doing: string, f: () => Promise<string>) => {
    tell(doing, true);
    try { tell(await f()); } catch (e) { tell(e instanceof Error ? e.message : "That didn't work."); }
  };
  // A Telegram webview drops a download without a word, so there it arrives as a message.
  const deliver = async (blob: Blob, name: string): Promise<string> => {
    if (!canDownload()) {
      await sendFile(name, blob, ev.title);
      return "Sent to your Telegram";
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    return `Saved ${name}`;
  };
  const exportItems: Item[] = [
    { label: "PNG image", run: () => attempt("Drawing…", async () => deliver(await png(), nameOf(ev.title, "png"))) },
    ...(commented ? [{ label: "PNG + comments", run: () => attempt("Drawing…", async () => deliver(await png(true), nameOf(`${ev.title} comments`, "png"))) }] : []),
    { label: "PDF", run: () => attempt("Drawing…", async () => deliver(await pdfOf(await png(), ev.title), nameOf(ev.title, "pdf"))) },
    ...(commented ? [{ label: "PDF + comments", run: () => attempt("Drawing…", async () => deliver(await pdfOf(await png(true), ev.title), nameOf(`${ev.title} comments`, "pdf"))) }] : []),
    { label: "Excel (.xlsx)", run: () => attempt("Exporting…", async () => {
      const f = flat();
      return deliver(new Blob([xlsx(ev.title, f.columns, f.rows, f.totals) as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), nameOf(ev.title, "xlsx"));
    }) },
    { label: "CSV", run: () => attempt("Exporting…", async () => {
      const f = flat();
      return deliver(new Blob([delimited(f.columns, f.rows, ",")], { type: "text/csv;charset=utf-8" }), nameOf(ev.title, "csv"));
    }) },
  ];
  const copyImage = () => attempt("Drawing…", async () => {
    // WebKit wants the write started inside the press, with the picture still on its way.
    if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) throw new Error("This window can't copy pictures. Use Export.");
    await navigator.clipboard.write([new ClipboardItem({ "image/png": png() })]);
    return "Picture copied";
  });
  const canNativeShare = !!navigator.canShare?.({ files: [new File([""], "x.png", { type: "image/png" })] });
  const shareItems: Item[] = [
    { label: "Copy picture", run: copyImage },
    { label: "Copy as text", run: () => attempt("Copying…", async () => {
      const f = flat();
      await navigator.clipboard.writeText(delimited(f.columns, f.rows, "\t"));
      return "Copied: it pastes into a spreadsheet";
    }) },
    { label: "Send to Telegram", run: () => attempt("Sending…", async () => {
      await sendFile(nameOf(ev.title, "png"), await png(), ev.title);
      return "Sent to your Telegram";
    }) },
    ...(canNativeShare ? [{ label: "Share…", run: () => attempt("Drawing…", async () => {
      await navigator.share({ title: ev.title, files: [new File([await png()], nameOf(ev.title, "png"), { type: "image/png" })] });
      return "Shared";
    }) }] : []),
  ];
  const save = () => attempt("Saving…", async () => {
    if (!session) throw new Error("Open a chat in a project to keep this.");
    setKeptAs(await saveView(session, ev));
    setSavedHere(true);
    window.dispatchEvent(new Event("mystical:saved-views"));
    return "Saved to this project's views";
  });
  // A tab reads the view back from the project's saved views, so one not kept yet is kept first.
  const toTab = () => attempt("Opening…", async () => {
    if (!session) throw new Error("Open a chat in a project to open this in a tab.");
    let id = keptAs;
    if (!id) {
      id = await saveView(session, ev);
      if (!id) throw new Error("The bridge didn't say where it kept the view. ⟳ makes the new bridge live.");
      setKeptAs(id); setSavedHere(true);
      window.dispatchEvent(new Event("mystical:saved-views"));
    }
    setFull(false);
    openItemTab({ kind: "view", session, id }, ev.title);
    return "Opened in a tab (kept in this project's views)";
  });
  useEffect(() => {
    if (!run) return;
    const it = [...exportItems, ...shareItems].find((x) => x.label === run.label);
    if (it) void it.run(); else tell("That can't be done with this view.");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on mount
  }, []);
  const tabular = ev.view === "table" || (ev.view === "chart" && asTable);
  const panel = (
    <section className="dv" data-view={ev.view} data-full={full || undefined} data-tab={inTab || undefined}>
      <header className="dv-head">
        <h4>{ev.title}</h4>
        <div className="dv-tools">
          {said ? <span className="dv-said" role="status">{said}</span> : null}
          {tabular && sheet.rows.length > 3 ? <input className="dv-filter" type="search" placeholder="Search" aria-label="Search rows" value={st.q} onChange={(e) => st.setQ(e.target.value)} /> : null}
          {ev.view === "chart" ? <button type="button" className="dv-btn" aria-pressed={asTable} onClick={() => setAsTable((v) => !v)}>{asTable ? "CHART" : "TABLE"}</button> : null}
          {inTab ? null : savedId ? <button type="button" className="dv-btn" onClick={() => onRemove?.(savedId)}>REMOVE</button>
            : <button type="button" className="dv-btn" disabled={savedHere} onClick={() => void save()}>{savedHere ? "SAVED" : "SAVE"}</button>}
          <ToolMenu label="SHARE" items={shareItems} />
          <ToolMenu label={canDownload() ? "EXPORT" : "EXPORT TO TELEGRAM"} items={exportItems} />
          {!inTab && ev.view !== "stats" ? <button type="button" className="dv-btn" onClick={() => setFull((v) => !v)}>{expanded ? "CLOSE" : "EXPAND"}</button> : null}
          {!inTab ? <button type="button" className="dv-btn" title="Open in a Main-area tab: it keeps its place, zoom and filter while you switch away" onClick={() => void toTab()}>TAB</button> : null}
        </div>
      </header>
      {ev.caption ? <p className="dv-caption">{ev.caption}</p> : null}
      <div className="dv-body"><Body ev={ev} sheet={sheet} st={st} full={full} asTable={asTable} /></div>
      <Foot ev={ev} st={st} total={sheet.rows.length} />
      {printing ? <PrintCopy ev={ev} sheet={sheet} st={st} asTable={asTable} notes={printing.notes} onDone={printing.done} /> : null}
    </section>
  );
  return expanded && !inTab ? createPortal(panel, document.body) : panel;
}

class Quiet extends Component<{ title: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed ? <div className="dv-failed">Couldn't draw {this.props.title || "this view"}.</div> : this.props.children;
  }
}

/** An answer with its views where the agent named them ([[view:v1]]). */
export function AnswerParts({ text, views, draw }: { text: string; views?: Map<string, ReactNode>; draw: (md: string, key: number) => ReactNode }) {
  if (!views?.size) return <>{draw(text, 0)}</>;
  return <>{splitViews(text).map((p, i) => (typeof p === "string" ? draw(p, i) : <div key={i} className="dv-inline">{views.get(p.ref) ?? null}</div>))}</>;
}

export function DataView({ ev, savedId, onRemove, inTab, run }: { ev: DataEv; savedId?: string; onRemove?: (id: string) => void; inTab?: boolean; run?: RunOnce }) {
  return <Quiet title={ev.title}><Frame ev={ev} savedId={savedId} onRemove={onRemove} inTab={inTab} run={run} /></Quiet>;
}
