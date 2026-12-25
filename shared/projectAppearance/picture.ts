/**
 * Whether bytes are the logo they were asked for, before anything decodes them.
 *
 * A logo's name is the sha256 of its bytes, so the name proves the content whatever sent it. The
 * size comes off the first bytes: a few kilobytes can unpack to gigabytes. An SVG is a document
 * that can carry script and links, so this app never asks for one.
 */
import { LOGO } from "./wire.ts";

/** What the desktop allows for a logo somebody drops there (projectmarks.py LOGO_MAX). A repository's own file may be 4 MB: that one stays letters here. */
export const LOGO_BYTES = 512 * 1024;
/** Four bytes a pixel once decoded, and a sidebar shows dozens. The dashboard shrinks what is dropped to 256 px. */
const PIXELS = 512 * 512, SIDE = 2048;

export type Bad = "damaged" | "too_big";
const ABC = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const CODE = new Int16Array(128).fill(-1);
for (let i = 0; i < 64; i++) CODE[ABC.charCodeAt(i)] = i;

/** Null: not plain base64. */
export function fromBase64(s: string): Uint8Array | null {
  const pad = s.endsWith("==") ? 2 : s.endsWith("=") ? 1 : 0;
  if (!s.length || s.length % 4) return null;
  const out = new Uint8Array((s.length / 4) * 3 - pad);
  for (let i = 0, n = 0; i < s.length; i += 4) {
    let v = 0;
    for (let k = 0; k < 4; k++) {
      const c = i + k >= s.length - pad ? 0 : CODE[s.charCodeAt(i + k)] ?? -1;
      if (c < 0) return null;
      v = v * 64 + c;
    }
    for (let k = 16; k >= 0 && n < out.length; k -= 8) out[n++] = (v >> k) & 255;
  }
  return out;
}

/** Type and size off the front, for the three kinds a phone draws as a still picture. */
export function sizeOf(b: Uint8Array): { mime: string; ext: string; width: number; height: number } | null {
  const at = (i: number) => b[i] ?? NaN, is = (i: number, s: string) => [...s].every((c, k) => at(i + k) === c.charCodeAt(0));
  const be = (i: number, n: number) => { let v = 0; for (let k = 0; k < n; k++) v = v * 256 + at(i + k); return v; };
  const le = (i: number, n: number) => { let v = 0; for (let k = n - 1; k >= 0; k--) v = v * 256 + at(i + k); return v; };
  const made = (ext: string, width: number, height: number) => (width > 0 && height > 0 ? { mime: `image/${ext === "jpg" ? "jpeg" : ext}`, ext, width, height } : null);
  if (at(0) === 0x89 && is(1, "PNG\r\n\x1a\n") && is(12, "IHDR")) return made("png", be(16, 4), be(20, 4));
  if (is(0, "RIFF") && is(8, "WEBP")) {
    // Bit 2 of an extended one: it moves, and every frame would be unpacked.
    if (is(12, "VP8X")) return at(20) & 2 ? null : made("webp", le(24, 3) + 1, le(27, 3) + 1);
    if (is(12, "VP8L") && at(20) === 0x2f) { const v = le(21, 4); return made("webp", (v % 16384) + 1, (Math.floor(v / 16384) % 16384) + 1); }
    if (is(12, "VP8 ") && at(23) === 0x9d && at(24) === 0x01 && at(25) === 0x2a) return made("webp", le(26, 2) % 16384, le(28, 2) % 16384);
    return null;
  }
  if (at(0) !== 0xff || at(1) !== 0xd8) return null;
  for (let i = 2, n = 0; at(i) === 0xff && n < 1000; n++) {
    const m = at(i + 1);
    if (m === 0xff) { i++; continue; }
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd8)) { i += 2; continue; }
    const len = be(i + 2, 2);
    if (!(len >= 2)) return null;
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return made("jpg", be(i + 7, 2), be(i + 5, 2));
    i += 2 + len;
  }
  return null;
}

const K = new Uint32Array(64), H0 = new Uint32Array(8);
{ // the first 32 bits of the fractional parts of the cube and square roots of the first primes
  const frac = (x: number) => (x - Math.floor(x)) * 2 ** 32;
  for (let p = 2, n = 0; n < 64; p++) {
    let prime = true;
    for (let d = 2; d * d <= p; d++) if (p % d === 0) { prime = false; break; }
    if (!prime) continue;
    if (n < 8) H0[n] = frac(Math.sqrt(p));
    K[n++] = frac(Math.cbrt(p));
  }
}
const timer = globalThis as unknown as { setTimeout(f: () => void, ms: number): unknown };
const breath = () => new Promise<void>((ok) => { timer.setTimeout(ok, 0); });

/** In JavaScript, since the app has no crypto module, and in slices, so a scroll goes on meanwhile. */
export async function sha256(b: Uint8Array): Promise<string> {
  const size = Math.ceil((b.length + 9) / 64) * 64, tail = new Uint8Array(size - (b.length - (b.length % 64)));
  const from = b.length - (b.length % 64);
  tail.set(b.subarray(from));
  tail[b.length - from] = 0x80;
  for (let i = 0, n = b.length * 8; i < 8; i++, n = Math.floor(n / 256)) tail[tail.length - 1 - i] = n % 256;
  const h = H0.slice(), w = new Uint32Array(64);
  for (let at = 0; at < size; at += 64) {
    if (at && at % 65536 === 0) await breath();
    const s = at < from ? b : tail, o = at < from ? at : at - from;
    for (let i = 0; i < 16; i++) w[i] = (s[o + i * 4]! << 24) | (s[o + i * 4 + 1]! << 16) | (s[o + i * 4 + 2]! << 8) | s[o + i * 4 + 3]!;
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15]!, y = w[i - 2]!;
      w[i] = w[i - 16]! + ((x >>> 7 | x << 25) ^ (x >>> 18 | x << 14) ^ (x >>> 3)) + w[i - 7]! + ((y >>> 17 | y << 15) ^ (y >>> 19 | y << 13) ^ (y >>> 10));
    }
    let [a, b2, c, d, e, f, g, k] = h as unknown as [number, number, number, number, number, number, number, number];
    for (let i = 0; i < 64; i++) {
      const t = (k + ((e >>> 6 | e << 26) ^ (e >>> 11 | e << 21) ^ (e >>> 25 | e << 7)) + ((e & f) ^ (~e & g)) + K[i]! + w[i]!) | 0;
      const u = (((a >>> 2 | a << 30) ^ (a >>> 13 | a << 19) ^ (a >>> 22 | a << 10)) + ((a & b2) ^ (a & c) ^ (b2 & c))) | 0;
      k = g; g = f; f = e; e = (d + t) | 0; d = c; c = b2; b2 = a; a = (t + u) | 0;
    }
    [a, b2, c, d, e, f, g, k].forEach((v, i) => { h[i] = h[i]! + v; });
  }
  return [...h].map((v) => v.toString(16).padStart(8, "0")).join("");
}

/** The picture as something to draw, or why it stays letters. */
export async function proveLogo(name: string, base64: string): Promise<{ ok: true; uri: string } | { ok: false; why: Bad }> {
  const no = (why: Bad) => ({ ok: false as const, why }), [, hash, ext] = LOGO.exec(name) ?? [];
  if (base64.length > Math.ceil(LOGO_BYTES / 3) * 4) return no("too_big");
  const bytes = fromBase64(base64), head = bytes && sizeOf(bytes);
  if (!head || head.ext !== ext) return no("damaged");
  if (head.width * head.height > PIXELS || Math.max(head.width, head.height) > SIDE) return no("too_big");
  return (await sha256(bytes)) === hash ? { ok: true, uri: `data:${head.mime};base64,${base64}` } : no("damaged");
}
