/**
 * Whether bytes are the logo they were asked for, before anything decodes them.
 *
 * A logo's name is the sha256 of its bytes, so the name proves the content whatever sent it. The
 * size comes off the first bytes: a few kilobytes can unpack to gigabytes. An SVG is a document
 * that can carry script and links, so this app never asks for one.
 */
import { sha256 } from "../node/hash.ts";
import { LOGO } from "./wire.ts";

export { sha256 };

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

/** The picture as something to draw, or why it stays letters. */
export async function proveLogo(name: string, base64: string): Promise<{ ok: true; uri: string } | { ok: false; why: Bad }> {
  const no = (why: Bad) => ({ ok: false as const, why }), [, hash, ext] = LOGO.exec(name) ?? [];
  if (base64.length > Math.ceil(LOGO_BYTES / 3) * 4) return no("too_big");
  const bytes = fromBase64(base64), head = bytes && sizeOf(bytes);
  if (!head || head.ext !== ext) return no("damaged");
  if (head.width * head.height > PIXELS || Math.max(head.width, head.height) > SIDE) return no("too_big");
  return (await sha256(bytes)) === hash ? { ok: true, uri: `data:${head.mime};base64,${base64}` } : no("damaged");
}
