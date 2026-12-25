/**
 * What a picture is and how large, off its first bytes, before anything decodes it. A file of a few
 * kilobytes can unpack to gigabytes, so the size has to be known first, and neither the name nor
 * the content type a desktop sends says it. bridge/imagesize.py reads the same four formats.
 *
 * A GIF is read to its end: the size at its front isn't binding, a frame may be larger and some
 * decoders make room for it, and it is the one kind whose every frame a phone unpacks.
 *
 * Reads single bytes out of the base64, so a large file isn't turned into a second copy.
 */
export interface Head {
  mime: "image/png" | "image/jpeg" | "image/gif" | "image/webp";
  /** As it is shown: a photo turned by its EXIF note has its sides swapped already. */
  width: number;
  height: number;
  /** Of a GIF. The others are drawn as one still picture. */
  frames?: number;
}
/** iPhone lists every frame before it draws the first. Reading stops here too. */
export const FRAMES = 1000;
/** Its parts are 255 bytes each, so 10 MB has some 40,000. One of far more was made to keep a phone busy. */
const STEPS = 100_000;

const ABC = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const CODE = new Map([...ABC].map((c, i) => [c.charCodeAt(0), i]));

/** Bytes in plain base64. */
export const bytesOf = (b64: string): number => Math.floor(b64.length / 4) * 3 - (b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0);

/** Null: not one of the four, cut short, or not base64. */
export function headOf(b64: string): Head | null {
  // Past the end every read is NaN, and no comparison with that is true.
  const at = (i: number): number => {
    const q = Math.floor(i / 3) * 4, r = i % 3;
    const a = CODE.get(b64.charCodeAt(q + r)) ?? NaN, b = CODE.get(b64.charCodeAt(q + r + 1)) ?? NaN;
    const v = r === 0 ? a * 4 + b / 16 : r === 1 ? (a % 16) * 16 + b / 4 : (a % 4) * 64 + b;
    return Math.floor(v);
  };
  const be = (i: number, n: number) => { let v = 0; for (let k = 0; k < n; k++) v = v * 256 + at(i + k); return v; };
  const le = (i: number, n: number) => { let v = 0; for (let k = n - 1; k >= 0; k--) v = v * 256 + at(i + k); return v; };
  const is = (i: number, s: string) => [...s].every((c, k) => at(i + k) === c.charCodeAt(0));
  const made = (mime: Head["mime"], width: number, height: number): Head | null => (width > 0 && height > 0 ? { mime, width, height } : null);

  if (at(0) === 0x89 && is(1, "PNG\r\n\x1a\n") && is(12, "IHDR")) return made("image/png", be(16, 4), be(20, 4));
  if (is(0, "GIF87a") || is(0, "GIF89a")) return gif();
  if (is(0, "RIFF") && is(8, "WEBP")) {
    if (is(12, "VP8X")) return made("image/webp", le(24, 3) + 1, le(27, 3) + 1);
    if (is(12, "VP8L") && at(20) === 0x2f) { const bits = le(21, 4); return made("image/webp", (bits % 16384) + 1, (Math.floor(bits / 16384) % 16384) + 1); }
    if (is(12, "VP8 ") && at(23) === 0x9d && at(24) === 0x01 && at(25) === 0x2a) return made("image/webp", le(26, 2) % 16384, le(28, 2) % 16384);
    return null;
  }
  if (at(0) !== 0xff || at(1) !== 0xd8) return null;
  let turned = false;
  // A real one has a few dozen parts before its size; a made-up one could have millions.
  for (let i = 2, n = 0; at(i) === 0xff && n < 1000; n++) {
    const m = at(i + 1);
    if (m === 0xff) { i++; continue; }
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd8)) { i += 2; continue; }
    const len = be(i + 2, 2);
    if (!(len >= 2)) return null;
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      const h = be(i + 5, 2), w = be(i + 7, 2);
      return turned ? made("image/jpeg", h, w) : made("image/jpeg", w, h);
    }
    if (m === 0xe1 && is(i + 4, "Exif\0\0")) turned = sideways(i + 10);
    i += 2 + len;
  }
  return null;

  /** The largest of the screen and its frames. Cut short, it is what there is: such a file still draws. */
  function gif(): Head | null {
    let w = le(6, 2), h = le(8, 2), frames = 0, steps = 0;
    const table = (i: number) => (at(i) & 0x80 ? 3 * 2 ** ((at(i) & 7) + 1) : 0);
    const past = (i: number) => { for (let n; (n = at(i)) > 0 && steps++ < STEPS; i += 1 + n); return i + 1; };
    for (let i = 13 + table(10); frames <= FRAMES;) {
      if (steps++ > STEPS) { frames = FRAMES + 1; break; }
      const b = at(i);
      if (b === 0x21) i = past(i + 2);
      else if (b === 0x2c) {
        const right = le(i + 1, 2) + le(i + 5, 2), low = le(i + 3, 2) + le(i + 7, 2);
        if (!(right >= 0 && low >= 0)) break;
        w = Math.max(w, right); h = Math.max(h, low); frames++;
        i = past(i + 11 + table(i + 9));
      } else break;
    }
    const head = made("image/gif", w, h);
    return head && { ...head, frames };
  }

  /** Orientation 5 to 8: the camera was held on its side. */
  function sideways(t: number): boolean {
    const num = is(t, "II") ? le : be, dir = t + num(t + 4, 4), n = Math.min(num(dir, 2), 64);
    for (let k = 0; k < n; k++) {
      const e = dir + 2 + k * 12;
      if (num(e, 2) === 0x0112) return num(e + 8, 2) >= 5 && num(e + 8, 2) <= 8;
    }
    return false;
  }
}
