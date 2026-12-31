/** Whose key a recording on the phone runs on, over the mock desktops: shared/dictation/keys.ts. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createVoiceLine, VoiceRefused, type RecordingFor } from "../../shared/dictation/index.ts";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS } from "../mock/index.ts";
import { addDictation, MOCK_PASS, stateOf } from "./mock.ts";

const S = IDS.studio, L = IDS.laptop, A = IDS.attic, OF: RecordingFor = { clean: true, edit: true, session: "s1" };
function setup(...ids: string[]) {
  const world = createMockWorld(demoDesktops(), { latencyMs: 0 });
  for (const n of ["studio", "laptop", "attic"] as const) world.pairNow(IDS[n], DEMO_PAIRING[n].grant);
  for (const id of ids) if (id !== A) world.desktop(id).setLevel("admin");
  const voices = addDictation(world), notes = new Map<string, number>();
  const list = ids.map((id) => ({ id, name: world.desktop(id).spec.name })), asked = () => world.traffic.map((r) => r.nodeId);
  return { world, at: (id: string) => voices.get(id)!, notes, asked, line: createVoiceLine({ link: world.link, computers: () => list, note: (id, s) => { notes.set(id, s); } }) };
}
const refused = (code: string, say: RegExp) => (e: unknown) => e instanceof VoiceRefused && e.data.code === code && say.test(e.message);

test("the chat's own computer pays, and no other one is asked", async () => {
  const t = setup(L, S), r = await t.line.start(S, OF, stateOf().settings);
  assert.match(r.id, new RegExp(`^${S}\\|[0-9a-f]{32}$`));
  assert.deepEqual([r.url!.includes(MOCK_PASS), r.where], [true, { id: S, name: "Studio" }], "named, with two paired");
  assert.deepEqual([t.at(S).starts[0]!.session, t.at(S).starts[0]!.as, new Set(t.asked())], ["s1", undefined, new Set([S])]);
  await t.line.finish(r.id, 4.5);
  assert.deepEqual(t.at(S).finished, [{ id: r.id.split("|")[1], seconds: 4.5 }]);
});

// Attic comes first, but lets this phone only run chats.
test("only a missing key goes on to another computer, in the app's order, with the chat's own settings", async () => {
  const t = setup(S, A, L), mine = stateOf({ live: false, language: "nl" }).settings;
  t.at(S).state = stateOf({}, { key_set: false });
  const r = await t.line.start(S, OF, mine);
  assert.deepEqual([r.id.startsWith(`${L}|`), r.where!.name, r.mode], [true, "Laptop", "batch"]);
  const sent = t.at(L).starts[0]!;
  assert.deepEqual([(sent.as as { language: string }).language, sent.session, t.at(A).starts.length], ["nl", undefined, 0], "another computer isn't told which chat");
  await t.line.transcribe(r.id, new Int16Array(3200), true);
  assert.match(t.at(L).heard[0]!, /^id=[0-9a-f]{32}&clean=1&as=/);
  assert.equal(t.at(S).heard.length, 0);
});

test("a key that is refused, out of credit or over its limit is an answer, and so is silence", async () => {
  for (const [refuse, code, say] of [
    [{ code: "limit", limit: "daily" }, "limit", /limit for today on Studio is used up/], [{ code: "bad_key" }, "bad_key", /the key on Studio/],
    [{ code: "no_credit" }, "no_credit", /no ElevenLabs credit/], [{ code: "off" }, "off", /off on Studio/],
  ] as const) {
    const t = setup(S, L);
    t.at(S).refuse = refuse;
    await assert.rejects(t.line.start(S, OF, stateOf().settings), refused(code, say));
    assert.equal(t.at(L).starts.length, 0, code);
  }
  const t = setup(S, L);
  t.world.lose("reply", (r) => r.path.endsWith("/start"));
  await assert.rejects(t.line.start(S, OF, stateOf().settings), refused("away", /can’t be reached|can't be reached/));
  assert.equal(t.at(L).starts.length, 0);
  assert.deepEqual([...t.notes.keys()], [`${S}|${t.at(S).starts[0]!.id as string}`], "it may have been let in, so its end is reported later");
});

test("a recording that is already made is asked for by its length, on whichever key, and what is left is said", async () => {
  const t = setup(S, L), of = { ...OF, seconds: 25 };
  assert.equal((await t.line.start(S, of, stateOf().settings)).mode, "batch");
  t.at(S).state = stateOf({}, { key_set: false });
  await t.line.start(S, of, stateOf().settings);
  assert.deepEqual([t.at(S).starts[0]!.seconds, t.at(L).starts[0]!.seconds], [25, 25]);
  t.at(L).refuse = { code: "limit", limit: "daily", left: 20 };
  await assert.rejects(t.line.start(S, of, stateOf().settings), refused("limit", /longer than what is left of the voice input limit for today on Laptop/));
});

test("nobody has a key, a phone with less access, and an older desktop are each said", async () => {
  const t = setup(S, L);
  for (const id of [S, L]) t.at(id).state = stateOf({}, { key_set: false });
  await assert.rejects(t.line.start(S, OF, stateOf().settings), refused("no_key", /Add one on Studio/));
  t.world.desktop(S).setLevel("work");
  assert.deepEqual(await t.line.state(S), { ok: false, why: "access" });
  await assert.rejects(t.line.start(S, OF, stateOf().settings), refused("access", /full access on Studio/));
  t.at(L).old = true;
  assert.deepEqual(await t.line.state(L), { ok: false, why: "old" });
});
