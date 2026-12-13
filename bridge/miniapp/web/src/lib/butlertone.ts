// The Butler's colour (bridge/butler.py): every theme gets a `--butler` token, so a Butler
// chat is told apart at a glance in any colouring. Not a new hue per palette: it is one of
// the colours the palette already has (purple, info, ok, warn — never err, which means
// broken), the one furthest in hue from both of its roles, `acc` (you) and `ask` (what waits
// on you), so a Butler never reads as your own row or as a card waiting on you.
//
// The dashboard and the Mini App keep identical copies (lib/butlertone.ts in each); both are checked.

const CANDIDATES = ["purple", "info", "ok", "warn"] as const;

/** Hue (0-360) and saturation (0-1) of "#rrggbb"; null for anything else. */
function hs(hex: string | undefined): { h: number; s: number } | null {
  if (!hex || !/^#[0-9a-f]{6}$/i.test(hex)) return null;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  const l = (max + min) / 2;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: (h * 60 + 360) % 360, s };
}

/** How far apart two colours sit on the hue wheel, 0-180. A grey has no hue: it is far from everything. */
function apart(a: string | undefined, b: string | undefined): number {
  const x = hs(a), y = hs(b);
  if (!x || !y || x.s < 0.15 || y.s < 0.15) return 180;
  const d = Math.abs(x.h - y.h);
  return Math.min(d, 360 - d);
}

/** The palette's colour for a Butler: its candidate furthest from both acc and ask. */
export function butlerTone(pal: Record<string, string>): string {
  let best = pal.purple || pal.info || pal.acc, score = -1;
  for (const k of CANDIDATES) {
    const c = pal[k];
    if (!hs(c)) continue;
    const s = Math.min(apart(c, pal.acc), apart(c, pal.ask));
    if (s > score) { best = c; score = s; }
  }
  return best;
}
