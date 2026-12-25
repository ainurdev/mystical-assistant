/* node --import ./shared/themes/extless.mjs --test mobile/modules/picture-paste/checks/adapter.check.ts
   Invented bytes and a pretend native module: no clipboard is read. */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { heads, samplePng } from '../../../../contract/gallery/samples.ts';
import { FILE_MAX_BYTES } from '../../../../shared/node/index.ts';
import { createPictureClipboard } from '../src/adapter.ts';

const PNG = samplePng(4, 3), code = (c: string) => (e: unknown) => (e as { code?: unknown }).code === c;

test('nothing is read before it is asked for, each source once, and the limit goes along', async () => {
  const asked: unknown[] = [];
  const clip = createPictureClipboard({ mark: () => 5, async read(max) { asked.push(['read', max]); return PNG; }, async take(id, max) { asked.push([id, max]); return PNG; } });
  const one = clip.pasted(3);
  assert.deepEqual(asked, []);
  const got = await one.picture();
  assert.deepEqual([got!.name, got!.mime, got!.read()], ['pasted.png', 'image/png', PNG]);
  assert.deepEqual(asked, [[3, FILE_MAX_BYTES]]);
  await clip.picture();
  assert.deepEqual(asked.slice(1), [['read', FILE_MAX_BYTES]]);
});

test('the bytes say what they are, and what is no picture or too large never gets further', async () => {
  const of = (b: string | null) => createPictureClipboard({ mark: () => 5, read: async () => b, take: async () => b! });
  assert.equal(await of(null).picture(), null);
  assert.equal((await of(heads.gif(10, 10, [[0, 0, 10, 10]])).picture())!.name, 'pasted.gif');
  for (const bad of ['<svg onload="x"/>', '%PDF-1.7', '\x89PNG\r\n\x1a\n']) await assert.rejects(of(Buffer.from(bad, 'latin1').toString('base64')).picture(), code('kind'));
  await assert.rejects(of('').pasted(1).picture(), code('kind'));
  await assert.rejects(of(PNG.replace(/=+$/, '') + 'A'.repeat(Math.ceil(FILE_MAX_BYTES / 3) * 4)).pasted(1).picture(), code('too_big'));
});

test('the clipboard is the one of the press until the last byte is here, or nothing is taken', async () => {
  let mark: number | null = 5, during: () => void = () => {}, reads = 0;
  const native = { mark: () => mark, async read() { reads++; await null; during(); return PNG as string | null; }, async take() { await null; during(); return PNG; } };
  const clip = createPictureClipboard(native), copy = (to: number | null) => { mark = 5; during = () => { mark = to; }; };
  for (const to of [6, null]) {
    copy(to); await assert.rejects(clip.picture(), code('changed'));
    copy(to); await assert.rejects(clip.pasted(1, 5).picture(), code('changed'));
  }
  assert.equal(reads, 2, 'never read again by itself');
  copy(6); assert.ok(await clip.pasted(1).picture(), "a keyboard's own picture");
  // Copied after the press, before native code got to it.
  copy(5); const late = clip.picture(); mark = 6; during = () => {};
  await assert.rejects(late, code('changed'));
  mark = 6; await assert.rejects(clip.pasted(1, 5).picture(), code('changed'));
  // Not there at the press, there when it was read.
  mark = null; await assert.rejects(clip.picture(), code('changed'));
  mark = null; assert.equal(await createPictureClipboard({ ...native, read: async () => null }).picture(), null);
});

test('Android holds the clip in the press, so what is copied later is never read, also where the phone never says when', async () => {
  const OLD = samplePng(4, 3), NEW = samplePng(9, 9);
  for (const says of [true, false]) {
    let now: string | null = OLD, copies = 1, held: string | null = null;
    const calls: string[] = [], mark = () => (says ? copies : 0);
    const clip = createPictureClipboard({ mark, hold() { calls.push('hold'); held = now; return held === null ? null : { id: 1, mark: mark() }; }, async take() { calls.push('take'); await null; return held!; } });
    const got = clip.picture();
    assert.deepEqual(calls, ['hold', 'take'], 'before any wait');
    now = NEW; copies++;
    if (says) await assert.rejects(got, code('changed')); else assert.equal((await got)!.read(), OLD);
    assert.equal((await clip.picture())!.read(), NEW, 'the next press');
    now = null; calls.length = 0;
    assert.equal(await clip.picture(), null);
    assert.deepEqual(calls, ['hold']);
  }
});
