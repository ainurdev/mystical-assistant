// Maps a session/run origin to its surface chip (code + colors) and shared time helpers.
import { useSyncExternalStore } from "react";
import type { ProjectMark } from "../api";
import { inkCss } from "./ink.ts";
export interface Surface {
  code: string;
  label: string;
  color: string; // CSS var reference
  bg: string; // CSS var reference
}

const SURFACES: Record<string, Surface> = {
  vscode: { code: "VS", label: "VS Code", color: "var(--surface-vs)", bg: "var(--surface-vs-bg)" },
  bot: { code: "TG", label: "Telegram", color: "var(--surface-tg)", bg: "var(--surface-tg-bg)" },
  miniapp: { code: "MA", label: "Mini App", color: "var(--surface-ma)", bg: "var(--surface-ma-bg)" },
  dashboard: { code: "WEB", label: "Desktop", color: "var(--surface-web)", bg: "var(--surface-web-bg)" },
  terminal: { code: "CLI", label: "Terminal", color: "var(--muted-foreground)", bg: "rgba(156,149,176,.12)" },
};

const FALLBACK: Surface = {
  code: "··",
  label: "Bridge",
  color: "var(--muted-foreground)",
  bg: "rgba(156,149,176,.12)",
};

/** Wall time the way the answer meta prints it: whole seconds under a minute,
 *  minutes to a tenth from there — `45S`, `6.0M`. The WORK line uses the same
 *  readout, so a turn has one clock. */
export function wall(secs: number): string {
  return secs < 60 ? `${Math.round(secs)}S` : `${(secs / 60).toFixed(1)}M`;
}

export function surfaceFor(origin: string | null | undefined): Surface {
  return SURFACES[origin ?? ""] ?? FALLBACK;
}

/** Surface to show for a session row: where the last prompt came from. Prefer
 *  where it's live *right now* (VS Code / terminal) over where it started.
 *  Bridge-driven (sdk) and offline sessions fall back to their stored origin. */
export function liveSurfaceFor(
  origin: string | null | undefined,
  liveSource?: string | null,
): Surface {
  if (liveSource === "vscode") return surfaceFor("vscode");
  if (liveSource === "cli") return surfaceFor("terminal");
  return surfaceFor(origin);
}

// A stable accent per project (the design colours each repo distinctly). Hashes
// the project name to a fixed phosphor palette so the same repo always looks the
// same across the strip, sidebar, terminal header, and analyze modal.
// The six theme inks, then six in-between hues mixed from them: twelve distinct
// colours that still track the active theme's lightness, so a project name stays
// legible on paper themes the way a literal hex would not.
const PROJ_PALETTE = [
  "var(--acc)", "var(--purple)", "var(--ok)", "var(--info)", "var(--warn)", "var(--err)",
  "color-mix(in srgb, var(--purple), var(--err))",
  "color-mix(in srgb, var(--ok), var(--info))",
  "color-mix(in srgb, var(--warn), var(--err))",
  "color-mix(in srgb, var(--info), var(--purple))",
  "color-mix(in srgb, var(--ok), var(--warn))",
  "color-mix(in srgb, var(--acc), var(--purple))",
];

export interface ProjectTint {
  color: string;
  border: string;
  dim: string;   // same hue, half the voice — secondary marks (branch, open bar)
  faint: string; // quieter still — a detail that only hints at its project
}

// Colours picked in the old analyze-modal picker, per browser in localStorage
// and keyed by basename. Marks (bridge/projectmarks.py) replaced them: App moves
// what this browser picked onto the bridge once (legacyTints) and then forgets
// it. Until that lands, and on a bridge older than marks, an override still
// colours its project.
const TINT_KEY = "hud-project-tints";
type TintOverride = { color?: string };
let tintOverrides: Record<string, TintOverride> = {};
try {
  tintOverrides = (JSON.parse(localStorage.getItem(TINT_KEY) || "{}") as Record<string, TintOverride>) || {};
} catch { /* ignore */ }

let tintVersion = 0;
const tintSubs = new Set<() => void>();

/** The basename of a rel path. What projectTint() hashes and stores overrides
 *  by, so a project keeps its colour when it is renamed. */
function dirName(name: string | null | undefined): string {
  const clean = (name ?? "").replace(/\/+$/, "");
  return clean.split("/").pop() || clean || "proj";
}

// Display names the bridge remembers per project rel (project_config.json),
// refreshed with the projects listing. Module-level rather than context, so the
// panels that already call projectName() need no new prop.
let projectNames: Record<string, string> = {};
// What each listed rel prints as. Worked out once per listing, not per render:
// a chip or row costs the same single lookup it always did.
let projectLabels: Record<string, string> = {};

/** Apply the bridge's rel -> name map, plus the rels it listed so twins can be
 *  told apart. Rides the tint subscription: both are "how a project is
 *  labelled", both change rarely, both re-render the root. */
export function setProjectNames(map: Record<string, string>, rels: Iterable<string> = []): void {
  projectNames = map;
  projectLabels = projectLabelsFor(rels, map);
  tintVersion++;
  tintSubs.forEach((fn) => fn());
}

/** What to print for each rel: the name it was given, else its basename — and
 *  where two projects would read the same, as many parent folders as it takes
 *  to tell them apart: "efas/app" and "nr/app", not "app" twice. A project with
 *  no twin stays bare. */
export function projectLabelsFor(rels: Iterable<string>, names: Record<string, string> = projectNames): Record<string, string> {
  const twins = new Map<string, string[]>();
  const seen = new Set<string>();
  for (const raw of rels) {
    const rel = raw.replace(/\/+$/, "");
    if (seen.has(rel)) continue;
    seen.add(rel);
    const base = names[rel] || dirName(rel);
    const group = twins.get(base);
    if (group) group.push(rel); else twins.set(base, [rel]);
  }
  const out: Record<string, string> = {};
  for (const [base, group] of twins) {
    if (group.length === 1) { out[group[0]] = base; continue; }
    const parents = group.map((rel) => rel.split("/").filter(Boolean).slice(0, -1));
    const deepest = Math.max(...parents.map((p) => p.length));
    let depth = 1;
    while (depth < deepest && new Set(parents.map((p) => p.slice(-depth).join("/"))).size < group.length) depth++;
    group.forEach((rel, i) => {
      const head = parents[i].slice(-depth).join("/");
      out[rel] = head ? `${head}/${base}` : base;
    });
  }
  return out;
}

// Another machine's projects (bridge/node_api.py projects), by this machine's key for them,
// "@<node>/<path there>" (lib/nodes remoteKey): the names that machine gave them, their marks
// with each logo named "@<node>:<name>" (served from there, api.ts projectLogoUrl), and what
// that machine's own root is called (its name). Kept apart from this machine's: a node's
// "/app" and this machine's "/app" are two projects.
let remoteNames: Record<string, string> = {};
let remoteMarks: Record<string, ProjectMark> = {};
let remoteSig = "";

export function setRemoteProjects(names: Record<string, string>, marks: Record<string, ProjectMark>): void {
  const sig = JSON.stringify([names, marks]);
  if (sig === remoteSig) return;
  remoteSig = sig;
  remoteNames = names;
  remoteMarks = marks;
  tintVersion++;
  tintSubs.forEach((fn) => fn());
}

/** "@node/a/b" → "b"; a node's root ("@node/") is named after the node when known. */
function remoteBase(rel: string): string {
  const path = rel.slice(rel.indexOf("/") + 1);
  return path.split("/").filter(Boolean).pop() || remoteNames[rel.slice(0, rel.indexOf("/") + 1)] || "root";
}

/** A project's display name: the name it was given, else the basename of its
 *  rel path, with parent folders in front when another listed project reads
 *  the same — panels print this where a 4-char tag used to go. Another
 *  machine's project reads the way that machine names it. */
export function projectName(name: string | null | undefined): string {
  const rel = (name ?? "").replace(/\/+$/, "");
  if (rel.startsWith("@")) return remoteNames[rel] || remoteBase(rel.includes("/") ? rel : `${rel}/`);
  return projectLabels[rel] || projectNames[rel] || dirName(name);
}

/** Two letters that stand for a project on a monogram tile: the initials of
 *  its first two words ("top-cbr-mux" → TC, "mystical-assistant" → MA), or the
 *  first two letters of a one-word name ("rivendell" → RI). */
export function projectInitials(name: string | null | undefined): string {
  const words = projectName(name).split(/[\s/_.-]+/).filter(Boolean);
  const two = words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? "?").slice(0, 2);
  return two.toUpperCase();
}

/** The name a project was given, or "" — what a rename box starts from, since
 *  the display name may carry a parent folder that was never typed. */
export function projectGivenName(name: string | null | undefined): string {
  return projectNames[(name ?? "").replace(/\/+$/, "")] || "";
}

// Each project's mark from the projects listing: what its tile shows and the
// colour it wears. Rides the tint subscription like the names, but only bumps
// it when a mark changed, not on every 10s poll.
let projectMarks: Record<string, ProjectMark> = {};
let marksSig = "";

export function setProjectMarks(map: Record<string, ProjectMark> | undefined): void {
  if (!map) return;                       // a bridge older than marks sends none
  const sig = JSON.stringify(map);
  if (sig === marksSig) return;
  projectMarks = map;
  marksSig = sig;
  tintVersion++;
  tintSubs.forEach((fn) => fn());
}

/** One project's mark, as the editor just saved it, ahead of the next listing. */
export function putProjectMark(rel: string, mark: ProjectMark | null): void {
  const next = { ...projectMarks };
  if (mark) next[rel.replace(/\/+$/, "")] = mark;
  else delete next[rel.replace(/\/+$/, "")];
  setProjectMarks(next);
}

export function projectMark(name: string | null | undefined): ProjectMark | null {
  const rel = (name ?? "").replace(/\/+$/, "");
  return (rel.startsWith("@") ? remoteMarks[rel] : projectMarks[rel]) ?? null;
}

// The bridge's own checkout (the listing's `self`): the one project whose logo
// is ours, so a family can draw it in its own ink (ProjectTile). Set before the
// marks, whose change re-renders every tile.
let selfProject = "";

export function setSelfProject(rel: string | undefined): void {
  if (rel) selfProject = rel.replace(/\/+$/, "");
}

export function isSelfProject(name: string | null | undefined): boolean {
  return !!selfProject && (name ?? "").replace(/\/+$/, "") === selfProject;
}

/** What this browser picked in the old colour picker, for the listed rels
 *  that have no mark yet (rel -> colour). App saves these as marks once. */
export function legacyTints(rels: Iterable<string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rel of rels) {
    const c = tintOverrides[dirName(rel)]?.color;
    const m = projectMarks[rel];
    // A repo wearing its own icon has no mark of its own yet: App moves the colour onto that icon.
    if (c && /^(#[0-9a-fA-F]{6}|var\(--[a-z0-9-]{1,24}\))$/.test(c) && (!m || (m.auto && !m.source))) out[rel] = c;
  }
  return out;
}

export function forgetLegacyTints(): void {
  tintOverrides = {};
  try { localStorage.removeItem(TINT_KEY); } catch { /* ignore */ }
}

/** Subscribe to tint-override changes — call once near the root so a saved
 *  colour re-renders every projectTint() consumer immediately. */
export function useProjectTints(): number {
  return useSyncExternalStore(
    (fn) => { tintSubs.add(fn); return () => { tintSubs.delete(fn); }; },
    () => tintVersion,
  );
}

/** The colour a project's name hashes to: what it wears with no colour of its own. */
export function hashTint(name: string | null | undefined): string {
  const base = dirName(name);
  let h = 0;
  for (let i = 0; i < base.length; i++) h = (h * 31 + base.charCodeAt(i)) >>> 0;
  return PROJ_PALETTE[h % PROJ_PALETTE.length];
}

export function projectTint(name: string | null | undefined): ProjectTint {
  const ov = tintOverrides[dirName(name)];
  // A brand hex prints clamped to what the ground can carry (lib/ink); the
  // theme's own inks already are.
  const color = inkCss(projectMark(name)?.color || ov?.color || hashTint(name));
  // Translucent border. Most palette entries are CSS var() strings, so hex-slicing
  // them yielded rgba(NaN,NaN,NaN,.45) (dropped by the browser); color-mix works
  // for both var() and literal hex.
  return {
    color,
    border: `color-mix(in srgb, ${color} 45%, transparent)`,
    dim: `color-mix(in srgb, ${color} 55%, var(--txd))`,
    faint: `color-mix(in srgb, ${color} 30%, var(--txd))`,
  };
}

/* --- the wall clock -------------------------------------------------------
   12H is the header clock's switch, and a turn's two times have to answer to
   it as well — so the flag is a store, not a prop threaded down through the
   transcript. SETTINGS ▸ CLOCK & WEATHER writes it; the Clock, the Almanac,
   PromptBubble and the RESULT box read it, and
   subscribe so a flick of the switch re-stamps a transcript already on screen. */
const CLOCK12_KEY = "hud-clock12";
let clock12 = (() => {
  try { return localStorage.getItem(CLOCK12_KEY) === "1"; } catch { return false; }
})();
const clockSubs = new Set<() => void>();

export function setClock12(on: boolean): void {
  clock12 = on;
  try { localStorage.setItem(CLOCK12_KEY, on ? "1" : ""); } catch { /* ignore */ }
  clockSubs.forEach((fn) => fn());
}

export function useClock12(): boolean {
  return useSyncExternalStore(
    (fn) => { clockSubs.add(fn); return () => { clockSubs.delete(fn); }; },
    () => clock12,
  );
}

/** When a prompt was sent, when its answer landed — in whichever of the two
 *  spellings the header clock is wearing. */
export function hhmm(sec: number, h12 = clock12): string {
  return new Date(sec * 1000).toLocaleTimeString([], h12
    ? { hour: "numeric", minute: "2-digit", hour12: true }
    : { hour: "2-digit", minute: "2-digit", hour12: false });
}

export function ago(sec: number | null, now = Date.now() / 1000): string {
  if (!sec) return "";
  const s = Math.max(0, now - sec);
  if (s < 60) return "now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

/** "2H14M", or "5D08H" past a day — the HUD's countdown spelling. Weekly
    windows reset days out, and "128H03M" is not a number anyone reads. */
export function fmtReset(iso: string | null | undefined): string {
  if (!iso) return "—";
  const ms = new Date(iso).getTime() - Date.now();
  if (!isFinite(ms) || ms <= 0) return "now";
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  if (h >= 24) return `${Math.floor(h / 24)}D${String(h % 24).padStart(2, "0")}H`;
  return `${h}H${String(m).padStart(2, "0")}M`;
}

/** One of a login's usage windows: how much is left and when it refills. */
export interface UsageWindow { tag: "5H" | "WK"; left: number; severity: string; reset: string }

/** An account's two usage windows, 5-hour then weekly. Both, because the
    weekly cap is usually the binding one but resets days out, so only the
    5-hour line answers "when does this login work again". Empty when the
    meter won't read — the caller says why. */
export function usageWindows(a: {
  five_hour?: { percent: number; resets_at: string | null; severity?: string } | null;
  seven_day?: { percent: number; resets_at: string | null; severity?: string } | null;
}): UsageWindow[] {
  return ([["5H", a.five_hour], ["WK", a.seven_day]] as const)
    .filter(([, b]) => b)
    .map(([tag, b]) => ({
      tag, left: Math.max(0, 100 - Math.round(b!.percent)),
      severity: b!.severity ?? "normal", reset: fmtReset(b!.resets_at),
    }));
}

/** The same windows as an account row's labels: ["5H 95% 0H31M", "WK 70% 5D07H"]. */
export function windowLabels(a: Parameters<typeof usageWindows>[0]): string[] {
  return usageWindows(a).map((w) => `${w.tag} ${w.left}% ${w.reset}`);
}

/** "2h 14m" / "47m" / "30s" from a positive duration in seconds. */
export function fmtDuration(sec: number): string {
  if (sec <= 0) return "now";
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${Math.floor(sec)}s`;
}

/** "950" / "12.3k" / "1.20M" — a token count at a glance (SPEND, RIVENDELL). */
export function kilo(n: number): string {
  if (n < 1000) return `${n}`;
  if (n < 1_000_000) return `${(n / 1000).toFixed(1)}k`;
  return `${(n / 1_000_000).toFixed(2)}M`;
}
