/**
 * Pictures made of numbers, the same every time. DEVELOPMENT AND TESTS ONLY. No file is read and
 * nothing of a real screen is in them: a chart of invented bars, with a grid fine enough to tell
 * whether a zoom is sharp.
 */
const ABC = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
export function toBase64(b: ArrayLike<number>): string {
  const out: string[] = [];
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i]! << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
    out.push(ABC[n >> 18]! + ABC[(n >> 12) & 63]! + (i + 1 < b.length ? ABC[(n >> 6) & 63]! : "=") + (i + 2 < b.length ? ABC[n & 63]! : "="));
  }
  return out.join("");
}
const be = (n: number): number[] => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const text = (s: string): number[] => [...s].map((c) => c.charCodeAt(0));

const TABLE = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function chunk(name: string, data: Uint8Array): Uint8Array {
  const body = new Uint8Array(4 + data.length);
  body.set(text(name)); body.set(data, 4);
  let crc = 0xffffffff;
  for (const b of body) crc = TABLE[(crc ^ b) & 255]! ^ (crc >>> 8);
  const out = new Uint8Array(12 + data.length);
  out.set(be(data.length)); out.set(body, 4); out.set(be((crc ^ 0xffffffff) >>> 0), 8 + data.length);
  return out;
}
function join(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
const SIGN = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** A PNG of sixteen colours, not compressed, so no zlib is needed. `seed` changes the bars. */
export function samplePng(width: number, height: number, seed = 1): string {
  const row = 1 + Math.ceil(width / 2), raw = new Uint8Array(row * height);
  const bar = (k: number) => ((k * 7 + seed * 5) % 11 + 2) / 14;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const k = Math.floor((x / width) * 12), inBar = x % Math.ceil(width / 12) > width / 48, up = 1 - y / height < bar(k);
    const c = inBar && up ? 3 + ((k + seed) % 6) : x % 40 === 0 || y % 40 === 0 ? 2 : ((x >> 2) + (y >> 2)) & 1;
    raw[y * row + 1 + (x >> 1)]! |= x & 1 ? c : c << 4;
  }
  const packed: Uint8Array[] = [Uint8Array.from([0x78, 0x01])];
  for (let i = 0; i < raw.length; i += 65535) {
    const part = raw.subarray(i, i + 65535), n = part.length;
    packed.push(Uint8Array.from([i + 65535 >= raw.length ? 1 : 0, n & 255, n >> 8, ~n & 255, (~n >> 8) & 255]), part);
  }
  let a = 1, b = 0;
  for (const v of raw) { a = (a + v) % 65521; b = (b + a) % 65521; }
  packed.push(Uint8Array.from(be(((b << 16) | a) >>> 0)));
  const colours = [0x14161c, 0x181a21, 0x2c303b, 0x4fa3ff, 0x30d158, 0xf5c542, 0xff8c5a, 0xc49bff, 0x4fd8e8].flatMap((n) => be(n).slice(1));
  return toBase64(join([SIGN, chunk("IHDR", Uint8Array.from([...be(width), ...be(height), 4, 3, 0, 0, 0])), chunk("PLTE", Uint8Array.from(colours)), chunk("IDAT", join(packed)), chunk("IEND", new Uint8Array(0))]));
}

/** Only the first bytes of a file: enough to say its size, and nothing to decode. */
export const heads = {
  png: (w: number, h: number) => toBase64([...SIGN, ...be(13), ...text("IHDR"), ...be(w), ...be(h), 8, 6, 0, 0, 0]),
  /** `frames`: each one's left, top, width and height. */
  gif: (w: number, h: number, frames: [number, number, number, number][] = []) => {
    const two = (n: number) => [n & 255, n >> 8];
    return toBase64([...text("GIF89a"), ...two(w), ...two(h), 0x80, 0, 0, 0, 0, 0, 255, 255, 255, 0x21, 0xff, 11, ...text("NETSCAPE2.0"), 3, 1, 0, 0, 0,
      ...frames.flatMap((f) => [0x21, 0xf9, 4, 0, 5, 0, 0, 0, 0x2c, ...f.flatMap(two), 0, 2, 2, 0x4c, 1, 0]), 0x3b]);
  },
  webp: (w: number, h: number) => toBase64([...text("RIFF"), 0, 0, 0, 0, ...text("WEBPVP8X"), 10, 0, 0, 0, 0, 0, 0, 0, ...[w - 1, h - 1].flatMap((n) => [n & 255, (n >> 8) & 255, n >> 16])]),
  /** `turn`: its EXIF orientation, 1 to 8. */
  jpeg: (w: number, h: number, turn = 1) => toBase64([0xff, 0xd8,
    0xff, 0xe1, 0, 34, ...text("Exif"), 0, 0, ...text("MM"), 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, turn, 0, 0, 0, 0, 0, 0,
    0xff, 0xdb, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 0x11, 0]),
};
