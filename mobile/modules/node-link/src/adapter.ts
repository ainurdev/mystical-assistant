/**
 * The native module as the app's NodeLink and NodePairing (shared/node/link.ts, which has the
 * rules). Native code keeps those rules itself and rejects with the same codes; this only turns
 * objects into arguments and JSON into text.
 *
 * shared/ is imported for its types alone, so nothing of it is needed to run this file.
 */
import type { DialAddress, NodeLink, NodePairing, PairedNode } from '../../../../shared/node/link.ts';

/** What Kotlin and Swift both declare. */
export interface NativeNodeLink {
  self(): Promise<{ deviceId: string; name: string }>;
  list(): Promise<PairedNode[]>;
  pair(transport: string, address: string, port: number | null, code: string): Promise<PairedNode>;
  move(id: string, transport: string, address: string, port: number | null): Promise<PairedNode>;
  request(id: string, method: string, path: string, body: string | null): Promise<{ status: number; body: string }>;
  /** Missing in an app built before it: then `link.bytes` is too, and the app says so. */
  bytes?(id: string, path: string, maxBytes: number): Promise<NativeBytes>;
  /** Missing in an app built before it, as `bytes`. */
  upload?(id: string, path: string, data: Uint8Array): Promise<{ status: number; body: string }>;
  disconnect(id: string | null): Promise<void>;
  forget(id: string): Promise<void>;
  forgetAll(): Promise<void>;
}

/** Base64 for a 200, text for any other status. */
export type NativeBytes = { status: number; contentType?: string | null; base64?: string; body?: string };

export interface NodeLinkModule {
  link: NodeLink;
  pairing: NodePairing;
  /**
   * Closes the connections to one desktop, or to all; what is under way rejects. For when the app
   * leaves the screen or the phone changes networks. The next request connects again.
   */
  disconnect(nodeId?: string): Promise<void>;
  /** Erases every pairing and this phone's id, also when secure storage can't read them any more. */
  forgetAll(): Promise<void>;
}

const typed = (a: DialAddress): [transport: string, address: string, port: number | null] =>
  'port' in a ? [a.transport, a.host, a.port] : [a.transport, 'address' in a ? a.address : a.host, null];

/** Secure storage failed, so nothing was sent and nothing changed. The client knows that as "not_sent". */
const named = async <T>(work: Promise<T>): Promise<T> => {
  try {
    return await work;
  } catch (e) {
    const { code, message } = e as { code?: string; message?: string };
    throw code === 'storage' ? Object.assign(new Error(message), { code: 'not_sent' }) : e;
  }
};

const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null; // an answer all the same: its status counts, and the client finds no fields in it
  }
};

interface BytesRequest { nodeId: string; path: string; maxBytes: number }

const MAX_BYTES = 64 * 1024 * 1024; // as much as native reads

/** NodeLink.bytes. Native reads no more than `maxBytes`, and says 413 to a longer answer. */
async function bytes(native: NativeNodeLink, { nodeId, path, maxBytes }: BytesRequest) {
  const most = maxBytes > 0 ? Math.min(Math.floor(maxBytes), MAX_BYTES) : 0;
  const got = await named(native.bytes!(nodeId, path, most));
  if (got.status === 200) {
    return { status: 200 as const, contentType: got.contentType || 'application/octet-stream', base64: got.base64 ?? '' };
  }
  return { status: got.status, body: parsed(got.body ?? '') };
}

export function createNodeLink(native: NativeNodeLink): NodeLinkModule {
  return {
    link: {
      async request({ nodeId, method, path, body }) {
        const text = body === undefined ? null : JSON.stringify(body);
        const got = await named(native.request(nodeId, method, path, text));
        return { status: got.status, body: parsed(got.body) };
      },
      ...(native.bytes ? { bytes: (req: BytesRequest) => bytes(native, req) } : {}),
      ...(native.upload ? { async upload({ nodeId, path, bytes: data }: { nodeId: string; path: string; bytes: Uint8Array }) {
        const got = await named(native.upload!(nodeId, path, data));
        return { status: got.status, body: parsed(got.body) };
      } } : {}),
    },
    pairing: {
      self: () => native.self(),
      list: () => native.list(),
      pair: ({ address, code }) => named(native.pair(...typed(address), code)),
      move: ({ nodeId, address }) => named(native.move(nodeId, ...typed(address))),
      forget: ({ nodeId }) => native.forget(nodeId),
    },
    disconnect: (nodeId) => native.disconnect(nodeId ?? null),
    forgetAll: () => native.forgetAll(),
  };
}
