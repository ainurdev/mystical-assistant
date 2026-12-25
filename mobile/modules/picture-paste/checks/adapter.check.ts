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
  const clip = createPictureClipboard({ async read(max) { asked.push(['read', max]); return PNG; }, async take(id, max) { asked.push([id, max]); return PNG; } });
  const one = clip.pasted(3);
  assert.deepEqual(asked, []);
  const got = await one.picture();
  assert.deepEqual([got!.name, got!.mime, got!.read()], ['pasted.png', 'image/png', PNG]);
  assert.deepEqual(asked, [[3, FILE_MAX_BYTES]]);
  await clip.picture();
  assert.deepEqual(asked.slice(1), [['read', FILE_MAX_BYTES]]);
});

test('the bytes say what they are, and what is no picture or too large never gets further', async () => {
  const of = (b: string | null) => createPictureClipboard({ read: async () => b, take: async () => b! });
  assert.equal(await of(null).picture(), null);
  assert.equal((await of(heads.gif(10, 10, [[0, 0, 10, 10]])).picture())!.name, 'pasted.gif');
  for (const bad of ['<svg onload="x"/>', '%PDF-1.7', '\x89PNG\r\n\x1a\n']) await assert.rejects(of(Buffer.from(bad, 'latin1').toString('base64')).picture(), code('kind'));
  await assert.rejects(of('').pasted(1).picture(), code('kind'));
  await assert.rejects(of(PNG.replace(/=+$/, '') + 'A'.repeat(Math.ceil(FILE_MAX_BYTES / 3) * 4)).pasted(1).picture(), code('too_big'));
});
