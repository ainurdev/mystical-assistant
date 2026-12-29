/**
 * The live side of a terminal: the one thing here `NodeLink` can't carry.
 *
 * At 89bc66d1 it is a websocket that starts as a signed GET of /node/term/<id>?replay=1
 * (bridge/node_client.py open_stream is the desktop's own client, bridge/term_stream.py the other
 * end). Native has no such thing yet. An app without a `TerminalStreams` says so and opens nothing.
 *
 * What native must do, because JavaScript can't check it:
 *  - everything NodeLink promises: only the saved endpoint, the pinned certificate before a byte
 *    leaves, a fresh signature for each open, no redirect, no second try by itself;
 *  - sign `path` as given, query included, with an empty body, and add Upgrade, Connection,
 *    Sec-WebSocket-Key and Sec-WebSocket-Version: 13. Check Sec-WebSocket-Accept in the 101. Over
 *    Cloudflare it runs inside the tunnel's own TLS, like any request;
 *  - send each message as ONE whole, masked, binary frame. The desktop joins no fragments;
 *  - ping every 20 s, whatever the traffic, and answer pings. The desktop drops a link that was
 *    silent for 60 s. No answer to a ping within 60 s is a dead link here too;
 *  - hand over what arrives in order. Output may be joined or cut anywhere, but never moved past a
 *    control text;
 *  - keep reading. The desktop writes to every window of a terminal in turn, so a phone that takes
 *    nothing holds up the others, for up to 60 s. With more than 1 MB waiting for JavaScript, end
 *    the connection as "dropped": attaching again gets the last 256 KB;
 *  - end every stream when the app goes to the background, with NodeLinkModule.disconnect too;
 *  - log none of it. Keys may be a password, and so may output.
 */
import type { LinkCode } from "../node/index.ts";

export type StreamEnd =
  /** The desktop closed it and said why: CLOSE in wire.ts. */
  | { why: "closed"; code: number; reason: string }
  /** It answered the upgrade with something other than 101. `body` is the parsed JSON, or null. */
  | { why: "refused"; status: number; body: unknown }
  /** It never opened. The codes are NodeLink's; "no_reply" when the answer to the upgrade was lost. */
  | { why: "failed"; code: LinkCode; message: string }
  /** It was open and went, with no word from the desktop. The shell there goes on. */
  | { why: "dropped" };

export interface StreamEvents {
  /** The 101 came, and checked out. */
  opened(): void;
  /** A binary message: the terminal's output. The array is this callback's to keep. */
  output(bytes: Uint8Array): void;
  /** A text message, as it came: {"type":"replay"} or {"type":"live"}. */
  control(text: string): void;
  /** Once, and nothing after it. Not called after `close()`. */
  ended(end: StreamEnd): void;
}

export interface TerminalStream {
  /**
   * One whole message, its channel byte included. False: not open, and nothing of it left. True says
   * only that it was handed to the connection. Never keep one for later or for another connection.
   */
  send(message: Uint8Array): boolean;
  /** Leaves, with close code 1000. The shell goes on. */
  close(): void;
}

export interface TerminalStreams {
  /** Returns at once; no event before it has returned. One call, one connection. */
  open(req: { nodeId: string; /** "/node/term/<id>?replay=1" */ path: string }, on: StreamEvents): TerminalStream;
}
