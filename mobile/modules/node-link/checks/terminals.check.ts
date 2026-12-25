/**
 * node --test mobile/modules/node-link/checks/terminals.check.ts
 *
 * src/terminals.ts between a made-up native module and the panel's own client (shared/terminals).
 * The native half is run.sh's.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createAttached, type StreamEnd, type TerminalStreams } from '../../../../shared/terminals/index.ts';
import { createTerminalStreams, type NativeTerminalEvent, type NativeTerminals } from '../src/terminals.ts';

const ID = 'aaaaaaaaaaaa', PATH = `/node/term/${ID}?replay=1`;
const text = (s: string) => new TextEncoder().encode(s);
const LIVE: NativeTerminalEvent[] = [
  { kind: 'opened' }, { kind: 'control', text: '{"type":"replay"}' }, { kind: 'output', bytes: text('kept') }, { kind: 'control', text: '{"type":"live"}' },
];

/** Keeps a queue for each number and rings, as Kotlin and Swift do. */
function setup() {
  const queues = new Map<number, NativeTerminalEvent[]>(), sent: [number, string][] = [], closed: number[] = [], asked: string[][] = [];
  const bells: ((e: { stream: number }) => void)[] = [];
  const native: NativeTerminals = {
    terminalOpen(id, path) { asked.push([id, path]); queues.set(asked.length, []); return asked.length; },
    terminalTake: (n) => queues.get(n)?.splice(0) ?? [],
    terminalSend(n, m) { sent.push([n, new TextDecoder().decode(m)]); return true; },
    terminalClose(n) { closed.push(n); },
    addListener(_, heard) { bells.push(heard); },
  };
  const ring = (stream: number) => { for (const b of bells) b({ stream }); };
  return { streams: createTerminalStreams(native) as TerminalStreams, native, sent, closed, asked, bells, ring, say(n: number, ...e: NativeTerminalEvent[]) { queues.get(n)!.push(...e); ring(n); } };
}
function listener() {
  const said: string[] = [], ends: StreamEnd[] = [];
  return { said, ends, on: {
    opened() { said.push('opened'); }, output(b: Uint8Array) { said.push(new TextDecoder().decode(b)); },
    control(t: string) { said.push(JSON.parse(t).type); }, ended(e: StreamEnd) { said.push('ended'); ends.push(e); },
  } };
}

test('events come in order, and keys wait for live', () => {
  const s = setup(), a = listener(), t = s.streams.open({ nodeId: 'n', path: PATH }, a.on);
  assert.deepEqual(s.asked, [['n', PATH]]);
  assert.equal(t.send(text('\x01{}')), false, 'not open');
  s.say(1, ...LIVE.slice(0, 3));
  assert.equal(t.send(text('\x00ls')), false, 'a replay is no time for keys');
  assert.equal(t.send(text('\x01{}')), true, 'a size may go');
  s.say(1, ...LIVE.slice(3));
  assert.equal(t.send(text('\x00ls')), true);
  for (const bad of ['', '\x02x', 'ls']) assert.equal(t.send(text(bad)), false);
  assert.deepEqual(a.said, ['opened', 'replay', 'kept', 'live']);
  assert.deepEqual(s.sent, [[1, '\x01{}'], [1, '\x00ls']]);
});

test('an old handle reaches nothing but its own stream', () => {
  const s = setup(), a = listener(), b = listener();
  const one = s.streams.open({ nodeId: 'n', path: PATH }, a.on), two = s.streams.open({ nodeId: 'n', path: PATH }, b.on);
  assert.equal(s.bells.length, 1);
  s.say(1, ...LIVE); s.say(2, ...LIVE);
  one.close(); one.close();
  assert.deepEqual(s.closed, [1]);
  s.say(1, { kind: 'output', bytes: text('LATE') }, { kind: 'dropped' });
  assert.equal(a.said.length, 4);
  assert.equal(one.send(text('\x00x')), false);
  assert.equal(two.send(text('\x00y')), true);
  s.say(2, { kind: 'dropped' }, { kind: 'dropped' });
  assert.deepEqual(b.ends, [{ why: 'dropped' }], 'one end');
  assert.equal(two.send(text('\x00z')), false);
  two.close();
  assert.deepEqual([s.closed, s.sent], [[1], [[2, '\x00y']]]);
  s.ring(99);
});

test('closing in a callback stops the rest, and a callback that throws does not', () => {
  const s = setup(), a = listener(), t = s.streams.open({ nodeId: 'n', path: PATH }, { ...a.on, control(x) { a.on.control(x); t.close(); } });
  s.say(1, ...LIVE);
  assert.deepEqual(a.said, ['opened', 'replay']);
  const b = listener();
  s.streams.open({ nodeId: 'n', path: PATH }, { ...b.on, output() { throw new Error('drawing'); } });
  assert.throws(() => s.say(2, ...LIVE, { kind: 'dropped' }), /drawing/);
  assert.deepEqual(b.said, ['opened', 'replay', 'live', 'ended']);
});

test('ends are the contract\'s', () => {
  const s = setup();
  const end = (e: NativeTerminalEvent) => { const a = listener(); s.streams.open({ nodeId: 'n', path: PATH }, a.on); s.say(s.asked.length, e); return a.ends; };
  assert.deepEqual(end({ kind: 'closed', code: 4001, reason: 'exited' }), [{ why: 'closed', code: 4001, reason: 'exited' }]);
  assert.deepEqual(end({ kind: 'refused', status: 403, body: '{"error":"no"}' }), [{ why: 'refused', status: 403, body: { error: 'no' } }]);
  assert.deepEqual(end({ kind: 'refused', status: 502, body: '<html>' }), [{ why: 'refused', status: 502, body: null }]);
  assert.deepEqual(end({ kind: 'failed', code: 'wrong_machine', message: 'm' }), [{ why: 'failed', code: 'wrong_machine', message: 'm' }]);
  assert.deepEqual(end({ kind: 'failed', code: 'storage', message: 'm' }), [{ why: 'failed', code: 'not_sent', message: 'm' }]);
  assert.equal(createTerminalStreams({}), null, 'an app built before it');
});

test('the panel\'s own client runs on it: attach, type, drop, attach again', () => {
  const s = setup(), due: (() => void)[] = [];
  const a = createAttached(s.streams, { nodeId: 'n', id: ID, cols: 40, rows: 12 }, { timer: { after(_, fn) { due.push(fn); return () => { due.splice(due.indexOf(fn) >>> 0, 1); }; } } });
  a.room({ cols: 50, rows: 20 });
  a.attach();
  assert.equal(a.line('ls'), false);
  s.say(1, ...LIVE);
  assert.equal(a.get().phase.k, 'live');
  assert.equal(a.line('ls'), true);
  assert.deepEqual(s.sent, [[1, '\x01{"type":"resize","cols":50,"rows":20}'], [1, '\x00ls\r']]);
  s.say(1, { kind: 'dropped' });
  assert.deepEqual([a.get().phase.k, a.get().unsure], ['waiting', true]);
  assert.equal(a.line('ls'), false);
  for (const fn of due.splice(0)) fn();
  assert.equal(s.asked.length, 2, 'the client asked again, not native');
  s.say(2, ...LIVE);
  assert.equal(a.get().phase.k, 'live');
  assert.equal(s.sent.filter(([, m]) => m === '\x00ls\r').length, 1, 'and nothing was typed twice');
  s.say(2, { kind: 'closed', code: 4001, reason: 'exited' });
  assert.deepEqual(a.get().phase, { k: 'ended', why: 'exited' });
});
