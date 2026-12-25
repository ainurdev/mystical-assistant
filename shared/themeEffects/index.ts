/* The desktop's screen effects for the phone (DASH-11): which are on, what is drawn, and when the
   moving one rests. No React and no colours: those stay in shared/themes.

   The rules are the dashboard's (App.tsx setTheme, lib/theme.ts themeHasCrt, lib/still.ts). The
   numbers are its index.css: .crt, .sweep and .glow. contract/themeEffects/README.md has what the
   phone does otherwise, and why. */
import type { ThemeFamily } from "../themes/index.ts";

export interface Effects { scanlines: boolean; sweep: boolean; glow: boolean }
export type EffectKey = keyof Effects;

export const NO_EFFECTS: Effects = { scanlines: false, sweep: false, glow: false };
const ALL: Effects = { scanlines: true, sweep: true, glow: true };

/** What was stored. Anything but a plain yes is off: a phone that chose its look before there were
 *  effects keeps that look, and a damaged value can't put something over the screen. */
export function toEffects(v: unknown): Effects {
  const p = (v && typeof v === "object" ? v : {}) as Partial<Record<EffectKey, unknown>>;
  return { scanlines: p.scanlines === true, sweep: p.sweep === true, glow: p.glow === true };
}

/** Only AURORA is a screen of glass. */
export const hasEffects = (family: ThemeFamily): boolean => family === "aurora";

/** The switches after a theme is picked: AURORA comes with all three, its own colours keep yours.
 *  The same object comes back when nothing changes, so there is nothing to save. */
export function afterPick(now: Effects, from: ThemeFamily, to: ThemeFamily): Effects {
  return from === to || !hasEffects(to) ? now : ALL;
}

/** What is drawn now. `plain`: a screen that has to be read as it is, like pairing. */
export function drawn(now: Effects, family: ThemeFamily, plain: boolean): Effects {
  return plain || !hasEffects(family) ? NO_EFFECTS : now;
}

// ---- the numbers ---------------------------------------------------------------------------

/** The dashboard's line fades 0, .22, 0 over 2 px at half opacity: the ink of one flat line of 1 at .11.
 *  At .1 instead, BLUEPRINT's dim text stays over 4.5:1 also where the band is under the line. */
export const LINE = { every: 4, thick: 1, alpha: 0.1 } as const;
export const BAND = { height: 180, alpha: 0.045, passMs: 8_000 } as const;
export const GLOW = { radius: 8, alpha: 0.35 } as const;

/** The lines as one path, `width` wide. Whole pixels of this screen (`density` of them in a unit),
 *  or some lines would be thicker than others and show as a slow wave. */
export function linePath(height: number, width: number, density: number): string {
  if (!(height > 0 && height < 10_000 && density > 0)) return "";
  const px = (n: number) => Math.max(1, Math.round(n * density)) / density, step = px(LINE.every), thick = px(LINE.thick);
  let d = "";
  for (let i = 1; i * step <= height; i++) {
    const y = i * step - thick;
    d += `M0 ${+y.toFixed(3)}h${width}v${+thick.toFixed(3)}h${-width}z`;
  }
  return d;
}

// ---- the sweep's rest ----------------------------------------------------------------------

/** lib/still.ts: a screen nobody touches for this long goes still. */
export const REST_AFTER_MS = 20_000;

export interface SweepHost {
  /** Moves the band down once and says whether it got there. Returns the stop. */
  pass(done: (finished: boolean) => void): () => void;
  /** Whether the band exists at all. */
  show(on: boolean): void;
  now(): number;
}

/** Runs the band while somebody is there. It has no timer: whether to go again is asked only when a
 *  pass ends, so a touch costs a clock reading and a rest costs nothing. The pass under way when
 *  the screen goes still is finished, since a band that froze would lie on the text. */
export function runSweep(host: SweepHost): { touch(): void; end(): void } {
  let last = host.now(), ended = false, stop: (() => void) | null = null;
  function go() {
    const began = host.now();
    let over = false;
    host.show(true);
    const cut = host.pass((finished) => {
      if (over || ended) return;
      over = true;
      stop = null;
      const now = host.now();
      // One that ends at once isn't moving (animations off in the system): going again would spin.
      if (finished && now - began >= BAND.passMs / 2 && now - last < REST_AFTER_MS) go();
      else host.show(false);
    });
    if (!over) stop = cut;
  }
  go();
  return {
    touch() { last = host.now(); if (!stop && !ended) go(); },
    end() { if (ended) return; ended = true; const s = stop; stop = null; s?.(); host.show(false); },
  };
}
