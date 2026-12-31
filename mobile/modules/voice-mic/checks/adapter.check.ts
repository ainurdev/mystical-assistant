import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPhoneMic, type Heard, type NativeVoiceMic } from '../src/adapter.ts';

function fake() {
  let heard: ((e: { id: number }) => void) | null = null, n = 0;
  const said: string[] = [], waiting: Heard[] = [], late: (() => void)[] = [];
  const native: NativeVoiceMic & { allow: boolean; hold: boolean } = {
    allow: true, hold: false,
    has: () => true, allowed: () => native.allow, ask: async () => native.allow,
    async open() {
      if (!native.allow) throw Object.assign(new Error('denied'), { code: 'denied' });
      const id = ++n;
      if (native.hold) await new Promise<void>((ok) => late.push(ok));
      return id;
    },
    take: () => waiting.splice(0), keep: (id) => { said.push(`keep ${id}`); }, close: (id) => { said.push(`close ${id}`); }, delay: async () => {},
    addListener: (_e, f) => { heard = f; return { remove() { heard = null; } }; },
  };
  return { native, said, late, say(id: number, ...h: Heard[]) { waiting.push(...h); heard?.({ id }); }, listening: () => heard !== null };
}

test('sound comes as whole samples with how loud it is, and nothing after it is closed', async () => {
  const f = fake(), mic = createPhoneMic(f.native), got: [number[], number][] = [];
  const open = await mic.open((pcm, level) => got.push([[...pcm], level]), () => {});
  const odd = new Uint8Array(5); odd.set([0, 64, 0, 192], 1);      // 16384 and -16384, at an odd place in memory
  f.say(1, { kind: 'sound', bytes: odd.subarray(1) });
  assert.deepEqual(got, [[[16384, -16384], 1]]);
  f.say(2, { kind: 'sound', bytes: odd.subarray(1) });
  assert.equal(got.length, 1, 'another microphone isn’t this one');
  open.close(); open.close();
  assert.deepEqual([f.said, f.listening()], [['close 1'], false]);
});

test('a call takes it away in words, and the notification’s Finish is passed on', async () => {
  const f = fake(), mic = createPhoneMic(f.native), why: (string | undefined)[] = []; let done = 0;
  mic.onFinish = () => { done++; };
  await mic.open(() => {}, (w) => why.push(w));
  f.say(1, { kind: 'finish' }, { kind: 'gone', why: 'taken' }, { kind: 'gone', why: 'broken' });
  assert.equal(done, 1);
  assert.match(why[0]!, /A call or another app took the microphone/);
  assert.equal(why[1], undefined, 'then the recorder has its own words');
});

test('it may go on in another app also when that is said before it is open, and never on a card’s', async () => {
  const f = fake(), mic = createPhoneMic(f.native);
  f.native.hold = true;
  const opening = mic.open(() => {}, () => {});
  mic.keep();
  assert.deepEqual(f.said, []);
  f.late[0]!();
  await opening;
  assert.deepEqual(f.said, ['keep 1']);
  f.native.hold = false;
  await mic.open(() => {}, () => {});
  assert.deepEqual(f.said, ['keep 1']);
});

test('a refusal says where to change it', async () => {
  const f = fake(), mic = createPhoneMic(f.native);
  f.native.allow = false;
  for (const p of [mic.ask(), mic.open(() => {}, () => {})]) await assert.rejects(p, (e: Error & { words?: string }) => e.name === 'NotAllowedError' && /this phone’s settings/.test(e.words!));
  assert.equal(f.listening(), false);
});
