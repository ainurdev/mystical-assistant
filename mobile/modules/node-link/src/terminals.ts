/**
 * The native module as TerminalStreams (shared/terminals/stream.ts, which has the rules).
 *
 * Native keeps a queue for each stream and says "onTerminal" when it is no longer empty. This then
 * takes all there is, so native always knows how much JavaScript hasn't read, and a stream nobody
 * reads ends there instead of filling the memory.
 *
 * `send` true means that native has the message, whole and in turn. Nothing tells whether the
 * desktop got it: the protocol has no receipt. When the stream then ends, or close() is called
 * first, it may or may not have arrived. It is never sent again, so say so and let a person look.
 */
import type { LinkCode } from '../../../../shared/node/link.ts';
import type { StreamEnd, StreamEvents, TerminalStreams } from '../../../../shared/terminals/stream.ts';

/** What Kotlin and Swift both declare. All four return at once. */
export interface NativeTerminals {
  /** A number for this one stream. What goes wrong comes as its end. */
  terminalOpen(id: string, path: string): number;
  /** What came since the last call, in order. Empty for a stream that is over or closed. */
  terminalTake(stream: number): NativeTerminalEvent[];
  terminalSend(stream: number, message: Uint8Array): boolean;
  terminalClose(stream: number): void;
  addListener(event: 'onTerminal', heard: (e: { stream: number }) => void): unknown;
}

export type NativeTerminalEvent =
  | { kind: 'opened' | 'dropped' }
  | { kind: 'output'; bytes: Uint8Array }
  | { kind: 'control'; text: string }
  | { kind: 'closed'; code: number; reason: string }
  | { kind: 'refused'; status: number; body: string }
  | { kind: 'failed'; code: string; message: string };

const KEYS = 0, CONTROL = 1; // the first byte of a message to the desktop

/** Null in an app built before it: the terminals' panel says so and opens nothing. */
export function createTerminalStreams(native: Partial<NativeTerminals>): TerminalStreams | null {
  if (!native.terminalOpen) return null;
  const link = native as NativeTerminals;
  /** `live`: the desktop said that what comes now is new. Before it, keys would answer old questions. */
  const open = new Map<number, { on: StreamEvents; opened: boolean; live: boolean }>();
  let listening = false;

  function take(stream: number): void {
    const s = open.get(stream);
    if (!s) return;
    const errors: unknown[] = [];
    for (const e of link.terminalTake(stream)) {
      if (!open.has(stream)) break; // closed by the callback before
      try {
        if (e.kind === 'output') s.on.output(e.bytes);
        else if (e.kind === 'opened') {
          s.opened = true;
          s.on.opened();
        } else if (e.kind === 'control') {
          s.live ||= typeOf(e.text) === 'live';
          s.on.control(e.text);
        } else {
          open.delete(stream);
          s.on.ended(ending(e));
        }
      } catch (error) {
        errors.push(error); // the rest is already taken, and still has to be told
      }
    }
    if (errors.length) throw errors[0];
  }

  return {
    open({ nodeId, path }, on) {
      if (!listening) link.addListener('onTerminal', (e) => take(e.stream));
      listening = true;
      const stream = link.terminalOpen(nodeId, path);
      open.set(stream, { on, opened: false, live: false });
      return {
        send(message) {
          const s = open.get(stream), channel = message[0];
          if (!s?.opened || !(channel === CONTROL || (channel === KEYS && s.live))) return false;
          return link.terminalSend(stream, message);
        },
        close() {
          if (open.delete(stream)) link.terminalClose(stream);
        },
      };
    },
  };
}

function ending(e: Exclude<NativeTerminalEvent, { kind: 'output' | 'control' }>): StreamEnd {
  switch (e.kind) {
    case 'closed': return { why: 'closed', code: e.code, reason: e.reason };
    case 'refused': return { why: 'refused', status: e.status, body: parsed(e.body) };
    // As in adapter.ts: storage failed, so nothing was sent.
    case 'failed': return { why: 'failed', code: (e.code === 'storage' ? 'not_sent' : e.code) as LinkCode, message: e.message };
    default: return { why: 'dropped' };
  }
}

function parsed(text: string): unknown {
  try { return JSON.parse(text); } catch { return null; }
}
const typeOf = (text: string): unknown => (parsed(text) as { type?: unknown } | null)?.type;
