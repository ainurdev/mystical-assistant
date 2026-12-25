/**
 * The mock's wires: the same `NodeLink` and `NodePairing` the native module gives, with
 * pretend desktops behind them and faults you can ask for.
 *
 * DEVELOPMENT AND TESTS ONLY. It checks no certificate and signs nothing, so it proves
 * nothing about either. shared/node never imports it, and a release build mustn't.
 *
 * It dials the saved endpoint and only that. `traffic` lists every request that left and
 * `dials` every address tried, so a test can show that nothing was sent twice and that
 * no other network was tried.
 */
import type { DialAddress, LinkCode, LinkRequest, NodeLink, NodePairing, PairedNode, Transport } from "../../shared/node/link.ts";
import { realClock, type Clock } from "./clock.ts";
import { covers, MockDesktop, type DesktopSpec, type Grant, type Reply } from "./desktop.ts";

export class MockLinkError extends Error {
  readonly code: LinkCode;
  constructor(code: LinkCode, message: string) { super(message); this.code = code; }
}
const fail = (code: LinkCode, message: string): never => { throw new MockLinkError(code, message); };

export type Loss =
  /** The desktop does it; the phone never hears. */
  | "reply"
  /** It never gets there, and the phone can't tell. */
  | "request";

export interface MockWorldOptions {
  clock?: Clock; latencyMs?: number; deviceId?: string;
  /** Leave `bytes` out of the link, as a native module that can't carry a picture yet. */
  noBytes?: boolean;
}

export interface MockWorld {
  link: NodeLink;
  pairing: NodePairing;
  desktops: ReadonlyMap<string, MockDesktop>;
  desktop(id: string): MockDesktop;
  /** Pair without the dialog, as if done before. */
  pairNow(id: string, grant: Grant): void;
  /** Networks that lead nowhere now. */
  down: Set<Transport>;
  /** Ids of desktops at whose address another machine answers. */
  impostors: Set<string>;
  /** Lose the next matching request, once: any POST by default, "pair" for a pairing's last reply. */
  lose(what: Loss, match?: "pair" | ((r: LinkRequest) => boolean)): void;
  traffic: LinkRequest[];
  dials: { transport: Transport; host: string }[];
}

interface Endpoint { transport: Transport; host: string; port: number; token?: string }
interface Saved { id: string; name: string; at: Endpoint }

/** What crosses a real wire: JSON, and never the same object on both sides. */
const wire = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
function split(address: string): { host: string; token: string } | null {
  const m = /^https:\/\/([^/]+)\/node\/cf#(.+)$/.exec(address);
  return m ? { host: m[1]!, token: m[2]! } : null;
}
const known = ({ id, name, at }: Saved): PairedNode => ({ id, name, endpoint: { transport: at.transport, host: at.host, port: at.port } });

export function createMockWorld(specs: DesktopSpec[], o: MockWorldOptions = {}): MockWorld {
  const clock = o.clock ?? realClock;
  const deviceId = o.deviceId ?? "f0".repeat(16);
  const name = "Mock phone";
  const desktops = new Map(specs.map((s) => [s.id, new MockDesktop(s, clock)]));
  const saved = new Map<string, Saved>();
  const losses: { what: Loss; match: "pair" | ((r: LinkRequest) => boolean) }[] = [];
  const refusals = new Map<string, number>();

  /** What answers at an address, or "not_sent". */
  function reach(at: Endpoint): MockDesktop {
    world.dials.push({ transport: at.transport, host: at.host });
    if (world.down.has(at.transport)) return fail("not_sent", `can't reach ${at.host}`);
    for (const d of desktops.values()) {
      if (at.transport === "cloudflare") {
        const cf = split(d.spec.addresses.cloudflare ?? "");
        if (cf?.host === at.host) return cf.token === at.token ? d : fail("not_sent", "Cloudflare answered 404");
      } else if (d.spec.addresses[at.transport] === at.host && at.port === 8792) return d;
    }
    return fail("not_sent", `can't reach ${at.host}`);
  }
  function endpoint(a: DialAddress, have?: Saved): Endpoint {
    if (a.transport !== "cloudflare") return { ...a };
    if ("host" in a) return have?.at.token ? { transport: a.transport, host: a.host, port: 443, token: have.at.token } : fail("address", "the whole address is needed");
    const cf = split(a.address);
    return cf ? { transport: a.transport, port: 443, ...cf } : fail("address", "that isn't a Cloudflare address");
  }
  function save(d: MockDesktop, at: Endpoint): Saved {
    const n: Saved = { id: d.spec.id, name: d.spec.name, at };
    saved.set(n.id, n);
    refusals.delete(n.id);
    return n;
  }
  const mine = (id: string): Saved => saved.get(id) ?? fail("not_paired", "this phone isn't paired with that machine");

  /** One request over the saved endpoint, with whatever was asked to go wrong. */
  async function carry(req: LinkRequest): Promise<Reply> {
    const n = mine(req.nodeId);
    if (o.latencyMs) await clock.sleep(o.latencyMs);
    // Four refusals in a row, and native stops handing the token out until a person looks (node_cloudflare_client.py STALE).
    if ((refusals.get(n.id) ?? 0) >= 4) return fail("address", "check this machine's address");
    const d = reach(n.at);
    if (world.impostors.has(n.id) || d.spec.id !== n.id) return fail("wrong_machine", "another certificate answered");
    if (!d.opensFor(n.at.transport)) {
      if (n.at.transport === "cloudflare") refusals.set(n.id, (refusals.get(n.id) ?? 0) + 1);
      return fail("not_sent", "the desktop takes no connection there");
    }
    refusals.delete(n.id);
    const sent = wire(req);
    world.traffic.push(sent);
    const i = losses.findIndex((l) => typeof l.match === "function" && l.match(sent));
    const loss = i < 0 ? null : losses.splice(i, 1)[0]!.what;
    if (loss === "request") return fail("no_reply", "the connection dropped");
    // C6: hold the read, up to what was asked for. A desktop without it ignores `wait`.
    const until = clock.now() + 1000 * Number(/[?&]wait=(\d+)/.exec(sent.path)?.[1] ?? 0);
    while (clock.now() < until && !d.hasNews(sent.path)) await clock.sleep(250);
    const got = wire(d.handle({ deviceId, route: n.at.transport }, sent.method, sent.path, sent.body));
    return loss ? fail("no_reply", "the connection dropped") : got;
  }

  const world: MockWorld = {
    desktops, down: new Set(), impostors: new Set(), traffic: [], dials: [],
    desktop(id) {
      const d = desktops.get(id);
      if (!d) throw new Error(`the mock has no desktop ${id}`);
      return d;
    },
    lose(what, match = (r) => r.method === "POST") { losses.push({ what, match }); },
    pairNow(id, grant) {
      const d = world.desktop(id), a = d.spec.addresses;
      const transport: Transport = grant.network === "both" ? (a.lan ? "lan" : "tailscale") : grant.network;
      const host = a[transport];
      if (!host) throw new Error(`${d.spec.name} has no ${transport} address`);
      d.device = { id: deviceId, name, ...grant };
      save(d, transport === "cloudflare" ? endpoint({ transport, address: host }) : { transport, host, port: 8792 });
    },
    link: {
      async request(req) {
        const { status, body } = await carry(req);
        return { status, body };
      },
      ...(o.noBytes ? {} : { async bytes({ nodeId, path, maxBytes }) {
        const got = await carry({ nodeId, method: "GET", path });
        if (!got.bytes) return { status: got.status, body: got.body };
        return got.bytes.base64.length * 0.75 > maxBytes ? { status: 413, body: null } : { status: 200, ...got.bytes };
      } }),
    },
    pairing: {
      self: async () => ({ deviceId, name }),
      list: async () => [...saved.values()].map(known),
      async pair({ address, code }) {
        const at = endpoint(address);
        const d = reach(at);
        const inv = d.invite;
        if (!inv || inv.until < clock.now() || !covers(inv.network, at.transport)) {
          return at.transport === "cloudflare" ? fail("not_sent", "Cloudflare answered 404") : fail("closed", "pairing is closed");
        }
        // The phone sees this by itself, from the desktop's proof, and sends nothing more. So it costs none of the five tries.
        if (inv.code !== code.toUpperCase().replace(/[^A-Z0-9]/g, "")) return fail("wrong_code", "that code doesn't match this desktop");
        if (inv.kind === "guest" && d.device?.kind === "mine") return fail("closed", "that device is already paired as one of yours");
        d.device = { id: deviceId, name, network: inv.network, level: inv.level, kind: inv.kind };
        if (!inv.reusable) d.invite = null;
        const i = losses.findIndex((l) => l.match === "pair");
        if (i >= 0) {
          losses.splice(i, 1);
          return fail("unknown", "the last reply was lost");
        }
        return known(save(d, at));
      },
      async move({ nodeId, address }) {
        const at = endpoint(address, mine(nodeId));
        const d = reach(at);
        if (d.spec.id !== nodeId || world.impostors.has(nodeId)) return fail("wrong_machine", "another certificate answered");
        if (!d.device || !covers(d.device.network, at.transport)) return fail("closed", "the desktop doesn't let this phone in that way");
        return known(save(d, at));
      },
      async forget({ nodeId }) {
        saved.delete(nodeId);
        refusals.delete(nodeId);
      },
    },
  };
  return world;
}
