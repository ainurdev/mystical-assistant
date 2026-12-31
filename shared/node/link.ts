/**
 * The line between JavaScript and the native module, and nothing else.
 *
 * `NodeLink` carries one signed request to one paired desktop. `NodePairing` makes, moves
 * and forgets pairings. The native side owns TLS, the pinned fingerprint, the pairing
 * secret, the Cloudflare route token and the signature; none of them has a field here, so
 * none can reach a log, a crash report or app state by way of JavaScript. The one
 * exception is what a person types to pair: it passes through once, inward.
 *
 * What native must do, because JavaScript can't check it:
 *  - dial only the endpoint saved for that desktop, never another one when it fails;
 *  - compare the certificate with the pinned fingerprint before sending a byte;
 *  - never repeat a request by itself, and never follow a redirect. A second copy of a
 *    prompt is a second turn;
 *  - reject with a `code` from LinkCode. "not_sent" is a promise that no byte of the
 *    request left. When in doubt it is "no_reply": the client then says "not known"
 *    where a wrong "not_sent" would invite a repeat;
 *  - resolve, not reject, for every HTTP answer the desktop gave, a 4xx or 5xx included.
 *    A refused Cloudflare upgrade (404) is not the desktop's answer: that is "not_sent".
 */

export type Method = "GET" | "POST";

export interface LinkRequest {
  nodeId: string;
  method: Method;
  /** The desktop's own path with its query, as it is signed: "/node/info", "/node/api/run/<id>?cursor=0". */
  path: string;
  /** A JSON value. Native serialises it once and signs those bytes. */
  body?: unknown;
  /**
   * For a write: whether the tap it comes from still counts, with the access and the pairing it was made with. Asked on this phone alone, by the
   * last link that reads anything before it lets a write go (shared/projects/pins.ts), after those reads. A no is "not_sent". It never gets to native.
   */
  still?(): boolean;
}

export interface LinkResponse {
  status: number;
  /** The parsed JSON. */
  body: unknown;
}

export interface NodeLink {
  request(req: LinkRequest): Promise<LinkResponse>;
  /**
   * Optional: a GET whose answer isn't JSON, a picture in a chat. The same endpoint, pin,
   * signature and codes as `request`. Without it the app says files can't be shown yet.
   */
  bytes?(req: { nodeId: string; path: string; maxBytes: number }): Promise<LinkBytes>;
  /**
   * Optional: a POST whose body is these bytes as they are, a recording's sound. The same endpoint,
   * pin, signature and codes as `request`, with time for a long answer. A desktop may take 64 MB.
   */
  upload?(req: { nodeId: string; path: string; bytes: Uint8Array }): Promise<LinkResponse>;
}

/**
 * What `bytes` resolves to. Base64 with its content type for a 200, the parsed JSON for
 * any other status. Longer than `maxBytes`: stop reading and resolve {status: 413, body: null}.
 */
export type LinkBytes = { status: 200; contentType: string; base64: string } | { status: number; body: unknown };

/** The `code` on a rejected NodeLink or NodePairing promise (Expo's CodedError has the same field). */
export type LinkCode =
  | "not_sent"      // unreachable, timed out connecting, or Cloudflare refused the upgrade
  | "no_reply"      // sent, or partly sent, and no whole answer came back
  | "wrong_machine" // another certificate answered; nothing was sent to it
  | "not_paired"    // this phone holds no pairing for that id
  | "address"       // the address can't be used, or needs a person to check it (four refusals over Cloudflare)
  // pairing and moving only
  | "closed"        // no open code there, or not for this network; moving: it doesn't let this phone in that way
  | "wrong_code"    // the desktop couldn't prove this code, or refused ours
  | "unknown";      // the last reply was lost: this phone may or may not be on the desktop's list

export const LINK_CODES: readonly LinkCode[] =
  ["not_sent", "no_reply", "wrong_machine", "not_paired", "address", "closed", "wrong_code", "unknown"];

export function linkCode(e: unknown): LinkCode | null {
  const c = (e as { code?: unknown } | null | undefined)?.code;
  return LINK_CODES.includes(c as LinkCode) ? (c as LinkCode) : null;
}

/** How a connection goes. A pairing uses one of these, and no other stands in for it. */
export type Transport = "lan" | "tailscale" | "cloudflare";

/** What a person typed, checked by parseAddress. `address` holds a route token: hand it to native and drop it. */
export type DialAddress =
  | { transport: "lan" | "tailscale"; host: string; port: number }
  | { transport: "cloudflare"; address: string }
  /** move() only: the tunnel got a new hostname. Native keeps the route token it has. */
  | { transport: "cloudflare"; host: string };

/** One saved pairing, as JavaScript may know it. */
export interface PairedNode {
  id: string;
  name: string;
  /** The one saved endpoint, without its Cloudflare route token. */
  endpoint: { transport: Transport; host: string; port: number };
}

export interface NodePairing {
  /** This phone's own device id, which marks the chats it creates (`node:<deviceId>`). */
  self(): Promise<{ deviceId: string; name: string }>;
  list(): Promise<PairedNode[]>;
  /** Both proofs, then save. Rejects with a LinkCode; never tries twice. */
  pair(req: { address: DialAddress; code: string }): Promise<PairedNode>;
  /** Another address for the same desktop. Saved only once the same certificate and id answered there. */
  move(req: { nodeId: string; address: DialAddress }): Promise<PairedNode>;
  /** Erase the pairing on this phone. The desktop keeps its side until someone removes it there. */
  forget(req: { nodeId: string }): Promise<void>;
}
