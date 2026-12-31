/**
 * node --test mobile/modules/node-link/checks/adapter.check.ts
 *
 * The app's own client over adapter.ts, with the contract's mock desktops in place of Kotlin and
 * Swift. It shows that createMystical takes the module as it is. The native half is run.sh's.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createDemoWorld, DEMO_PAIRING, manualClock } from '../../../../contract/mock/index.ts';
import { createMystical, parseAddress, removedThere, type DialAddress, type PairedNode } from '../../../../shared/node/index.ts';
import { createNodeLink, type NativeNodeLink } from '../src/adapter.ts';

function setup(o: Parameters<typeof createDemoWorld>[0] = {}) {
  const world = createDemoWorld({ clock: manualClock(), latencyMs: 0, ...o });
  const calls: unknown[][] = [];
  let broken: Error | null = null;
  const address = (transport: string, a: string, port: number | null) =>
    (port !== null ? { transport, host: a, port } : a.startsWith('https:') ? { transport, address: a } : { transport, host: a }) as DialAddress;
  // Strings and numbers only, as they cross the bridge.
  const spy = <A extends unknown[], R>(f: (...a: A) => Promise<R>) => async (...a: A): Promise<R> => {
    calls.push(a);
    if (broken) throw broken;
    return f(...a);
  };
  const native: NativeNodeLink = {
    self: spy(() => world.pairing.self()),
    list: spy(() => world.pairing.list()),
    pair: spy((t, a, port, code): Promise<PairedNode> => world.pairing.pair({ address: address(t, a, port), code })),
    move: spy((nodeId, t, a, port): Promise<PairedNode> => world.pairing.move({ nodeId, address: address(t, a, port) })),
    async request(nodeId, method, path, body) {
      calls.push([nodeId, method, path, body]);
      if (broken) throw broken;
      const r = await world.link.request({ nodeId, method: method as 'GET', path, ...(body === null ? {} : { body: JSON.parse(body) }) });
      return { status: r.status, body: JSON.stringify(r.body) };
    },
    disconnect: spy(async () => {}),
    forget: spy((nodeId) => world.pairing.forget({ nodeId })),
    forgetAll: spy(async () => {}),
  };
  const nodeLink = createNodeLink(native);
  return { world, calls, nodeLink, app: createMystical(nodeLink), breaks: (e: Error | null) => { broken = e; } };
}

test('pair, ask, move and forget go through whole', async () => {
  const { app, calls } = setup({ paired: [] });
  assert.equal(typeof (await app.device()).deviceId, 'string');
  for (const { address, code } of Object.values(DEMO_PAIRING)) {
    const at = parseAddress(address);
    assert.ok(at.ok);
    const got = await app.pair({ address: at.address, code });
    assert.ok(got.ok);
    const sent = calls.at(-1)!;
    assert.equal(sent[0], at.address.transport);
    assert.equal(sent[2], 'port' in at.address ? at.address.port : null);
    const desk = await app.desktop(got.value.id).connect();
    assert.ok(desk.ok);
    const moved = await app.move({ nodeId: got.value.id, address: at.address });
    assert.ok(moved.ok);
    assert.deepEqual(moved.value.endpoint, got.value.endpoint);
  }
  const all = await app.machines();
  assert.equal(all.length, Object.keys(DEMO_PAIRING).length);
  for (const n of all) await app.forget(n.id);
  assert.deepEqual(await app.machines(), []);
  const gone = await app.desktop(all[0]!.id).connect();
  assert.ok(!gone.ok && gone.problem.kind === 'not_paired');
});

test('a body is JSON text once, and no body is null', async () => {
  const { app, calls } = setup();
  const id = (await app.machines())[0]!.id;
  const made = await app.desktop(id).createChat({ project: '/notes', title: 'Größe ✓' });
  assert.ok(made.ok);
  assert.equal(calls.at(-1)![3], '{"project":"/notes","title":"Größe ✓"}');
  await app.desktop(id).projects();
  assert.equal(calls.at(-1)![3], null);
});

test('what native rejects with is what the client reads', async () => {
  const { app, breaks, world } = setup();
  const id = (await app.machines())[0]!.id;
  const at = { transport: 'lan', host: '192.168.1.20', port: 8792 } as const;
  const problems = async (code: string) => {
    breaks(Object.assign(new Error('made up'), { code }));
    const read = await app.desktop(id).projects();
    const write = await app.desktop(id).createChat({ project: '/notes' });
    const pair = await app.pair({ address: at, code: 'STUDABCDEFGHJKLM' });
    const move = await app.move({ nodeId: id, address: at });
    breaks(null);
    return [read, write, pair, move].map((r) => (r.ok ? 'ok' : r.problem.kind));
  };
  assert.deepEqual(await problems('not_sent'), ['unreachable', 'unreachable', 'unreachable', 'unreachable']);
  assert.deepEqual(await problems('no_reply'), ['unreachable', 'uncertain', 'uncertain', 'unreachable']);
  assert.deepEqual(await problems('wrong_machine'), Array(4).fill('wrong_machine'));
  assert.deepEqual(await problems('unknown'), ['unreachable', 'uncertain', 'uncertain', 'unreachable']);
  assert.deepEqual(await problems('storage'), Array(4).fill('unreachable'));
  // Any HTTP answer resolves, also one that isn't JSON.
  world.desktop(id).removeDevice();
  const out = await app.desktop(id).connect();
  assert.ok(!out.ok && removedThere(out.problem));
  const { link } = createNodeLink({ request: async () => ({ status: 502, body: '<html>' }) } as unknown as NativeNodeLink);
  assert.deepEqual(await link.request({ nodeId: 'x', method: 'GET', path: '/node/info' }), { status: 502, body: null });
});

test('a recording goes out as its bytes, and an app without upload says so', async () => {
  const calls: unknown[][] = [];
  const { link } = createNodeLink({ upload: async (...a: unknown[]) => { calls.push(a); return { status: 200, body: '{"text":"Hi."}' }; } } as unknown as NativeNodeLink);
  const sound = new Uint8Array([1, 2, 255]);
  assert.deepEqual(await link.upload!({ nodeId: 'x', path: '/node/api/dictation/transcribe?id=r', bytes: sound }), { status: 200, body: { text: 'Hi.' } });
  assert.deepEqual(calls, [['x', '/node/api/dictation/transcribe?id=r', sound]]);
  assert.equal(createNodeLink({} as NativeNodeLink).link.upload, undefined);
});

test('a picture goes through as base64, and an app without bytes says so', async () => {
  const calls: unknown[][] = [];
  const answers: Awaited<ReturnType<NonNullable<NativeNodeLink['bytes']>>>[] = [
    { status: 200, contentType: 'image/png', base64: 'iVBORw0KGgo=' },
    { status: 404, body: '{"error":"not found"}' },
    { status: 413, body: '' },
  ];
  const bytes = async (...a: unknown[]) => { calls.push(a); return answers[calls.length - 1]!; };
  const { link } = createNodeLink({ bytes } as unknown as NativeNodeLink);
  const ask = (maxBytes: number) => link.bytes!({ nodeId: 'x', path: '/node/api/attachment?path=%2Fa.png', maxBytes });
  assert.deepEqual(await ask(16.5), { status: 200, contentType: 'image/png', base64: 'iVBORw0KGgo=' });
  assert.deepEqual(await ask(Infinity), { status: 404, body: { error: 'not found' } });
  assert.deepEqual(await ask(NaN), { status: 413, body: null });
  assert.deepEqual(calls.map((c) => c[2]), [16, 64 * 1024 * 1024, 0]);

  const file = async (native: Partial<NativeNodeLink>) => {
    const { world } = setup();
    const id = (await world.pairing.list())[0]!.id;
    return createMystical(createNodeLink(native as NativeNodeLink)).desktop(id).controls.file('/a/1-plan.png');
  };
  const shown = await file({ bytes: async () => answers[0]! });
  assert.ok(shown.ok);
  assert.deepEqual(shown.value, { mime: 'image/png', base64: 'iVBORw0KGgo=' });
  const old = await file({});
  assert.ok(!old.ok && old.problem.kind === 'unavailable');
});
