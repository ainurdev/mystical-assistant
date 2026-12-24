/**
 * Reading what a person typed to pair: an address and a code.
 *
 * The rules are the desktop's own (bridge/node_trust.py classify and normalize_code,
 * bridge/node_cloudflare_client.py parse_address at 89bc66d1). A direct address is an IP
 * address: the desktop's client refuses names there too. No URL class, because React
 * Native's own is incomplete.
 */
import type { DialAddress } from "./link.ts";

export const DEFAULT_PORT = 8792;
export type AddressError = "empty" | "port" | "not_private" | "cloudflare_shape" | "cloudflare_token" | "wrong_network";
export type Parsed = { ok: true; address: DialAddress } | { ok: false; error: AddressError };

const HOST = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;

function v4(host: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return null;
  const n = m.slice(1).map(Number);
  return n.every((x, i) => x <= 255 && String(x) === m[i + 1]) ? n : null;
}

/** The network a direct address is on, or null for one the desktop wouldn't take. */
export function networkOf(host: string): "lan" | "tailscale" | null {
  const ip = v4(host);
  if (ip) {
    const [a, b] = ip as [number, number, number, number];
    if (a === 100 && b >= 64 && b <= 127) return "tailscale";
    if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254)) return "lan";
    return null;
  }
  const h = host.toLowerCase();
  if (!/^[0-9a-f:]+(%[\w.-]+)?$/.test(h) || !h.includes(":")) return null;
  if (h.startsWith("fd7a:115c:a1e0:")) return "tailscale";
  return /^f[cd][0-9a-f]{2}:|^fe[89ab][0-9a-f]:/.test(h) ? "lan" : null;
}

/** `want`: the network picked beside the field. An address on another one is a mistake, not a fallback. */
export function parseAddress(text: string, want?: "lan" | "tailscale" | "cloudflare"): Parsed {
  const t = text.trim();
  const no = (error: AddressError): Parsed => ({ ok: false, error });
  if (!t) return no("empty");
  if (/^https:\/\//i.test(t)) {
    if (want && want !== "cloudflare") return no("wrong_network");
    const m = /^https:\/\/([^/?#]+)\/node\/cf(?:#(.*))?$/i.exec(t);
    const host = (m?.[1] ?? "").toLowerCase().replace(/\.$/, "");
    if (!m || !HOST.test(host)) return no("cloudflare_shape");
    if (!/^[A-Za-z0-9_-]{43}$/.test(m[2] ?? "")) return no("cloudflare_token");
    return { ok: true, address: { transport: "cloudflare", address: `https://${host}/node/cf#${m[2]}` } };
  }
  if (want === "cloudflare") return no("cloudflare_shape");
  const m = /^\[([^\]]+)\](?::(\d+))?$/.exec(t) ?? (t.split(":").length > 2 ? [t, t, undefined] : /^([^:]+)(?::(\d+))?$/.exec(t));
  if (!m) return no("not_private");
  const port = m[2] === undefined ? DEFAULT_PORT : Number(m[2]);
  if (!(port >= 1 && port <= 65535)) return no("port");
  const transport = networkOf(m[1]!);
  if (!transport) return no("not_private");
  if (want && want !== transport) return no("wrong_network");
  return { ok: true, address: { transport, host: m[1]!, port } };
}

/** Only the new hostname of a tunnel this phone already has an address for. For move(), never for pair(). */
export function parseTunnelHost(text: string): Parsed {
  const host = text.trim().toLowerCase().replace(/^https:\/\//, "").replace(/\/$/, "").replace(/\.$/, "");
  return HOST.test(host) ? { ok: true, address: { transport: "cloudflare", host } } : { ok: false, error: "cloudflare_shape" };
}

/** The code as the desktop compares it, or null when it can't be one (no 0, O, 1 or I in it). */
export function parseCode(text: string): string | null {
  const c = text.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return /^[A-HJ-NP-Z2-9]{16}$/.test(c) ? c : null;
}
