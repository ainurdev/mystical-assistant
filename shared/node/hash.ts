/**
 * sha256 for whatever needs one: a received copy's thread (copies.ts, shared/teamShares) and a logo's name
 * (shared/projectAppearance). It stands here because those two stand on this folder, never the other way round.
 */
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
