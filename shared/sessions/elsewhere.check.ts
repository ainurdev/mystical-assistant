/**
 * node --test shared/sessions/elsewhere.check.ts
 *
 * An editor or a terminal at a chat: what the desktop says of it in the list and in the chat, and that a first message
 * from here never goes past a change nobody saw. Every chat and answer is invented.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { addSendTargets, isPrompt, placeOn } from "../../contract/projects/sendMock.ts";
import { createMockWorld, demoDesktops, IDS } from "../../contract/mock/index.ts";
import { createMystical, type Chat, type LinkResponse, type Running } from "../node/index.ts";
import { activityIn, editorActivity, firstReview, sayElsewhere } from "./elsewhere.ts";
import { createSessions, type ChatSession, type KeyValue } from "./index.ts";

const S = IDS.studio, L = IDS.laptop, E = IDS.editorChat;
const breathe = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };
function setup() {
  const specs = demoDesktops();
  // The same editor's chat, under the same id, on both.
  const own = specs.find((d) => d.id === S)!.chats.find((c) => c.chat.id === E)!; own.chat.permission_mode = null;
  specs.find((d) => d.id === L)!.chats.push({ ...own, chat: { ...own.chat } });
  let t = Date.UTC(2026, 11, 25, 9);
  const clock = { now: () => t, sleep: () => new Promise<void>(() => {}) }, world = createMockWorld(specs, { clock, latencyMs: 0 }), data = new Map<string, string>();
  addSendTargets(world);
  for (const id of [S, L]) world.pairNow(id, { network: "both", level: "admin", kind: "mine" });
  const storage: KeyValue = { getItem: async (k) => data.get(k) ?? null, setItem: async (k, v) => { data.set(k, v); }, removeItem: async (k) => { data.delete(k); }, getAllKeys: async () => [...data.keys()] };
  const real = world.link.request.bind(world.link); let on: ((path: string, got: LinkResponse) => LinkResponse | Promise<LinkResponse>) | null = null;
  world.link.request = async (r) => { const got = await real(r); return on ? on(r.path, got) : got; };
  const sessions = createSessions({ app: createMystical(world), storage, clock });
  const row = async (id: string = S, chat: string = E) => { const got = await sessions.chats(id); assert.ok(got.ok); await breathe(); return got.value.chats.find((c) => c.id === chat); };
  return { world, sessions, row, native: world.desktop(S).native, wait: (ms: number) => { t += ms; }, via: (f: typeof on) => { on = f; }, prompts: () => world.traffic.filter(isPrompt).length, count: (end: string) => world.traffic.filter((r) => r.path.endsWith(end)).length,
    async open(id: string = S) { const s = await sessions.session(id, E); await breathe(); return s; } };
}
const see = (s: ChatSession) => s.getSnapshot();
async function press(s: ChatSession, shown = see(s).mode.key) { if (!see(s).draft.text) s.setDraft("Turn it round"); const sent = s.send({ place: placeOn(s), shown }); await breathe(); return sent; }

test("only that chat's own entry, from an editor or a terminal, in words this app knows", () => {
  const e = (state: string, source = "native") => ({ state, source, kind: null, label: "" }), says = (s: object) => activityIn({ x: s } as Running["status"], "x");
  assert.deepEqual([says(e("working")), says(e("live")), says(e("working", "bridge")), says(e("dreaming")), says({ state: "live" })], ["working", "recent", null, "unread", "unread"]);
  assert.deepEqual([activityIn({ y: e("live") }, "x"), activityIn({}, "constructor")], [null, null]);
  const c = (id: string, o: object = {}) => ({ id, title: id, project: "/shop", origin: "vscode", updated: 1, archived: 0, device: null, team: null, ...o }) as Chat;
  const chats = [c("a"), c("b", { origin: "bridge" }), c("copy", { origin: "mirror:9", mirror: { node: "9", origin: "vscode" } }), c("sent", { origin: "team:1", team: {} }), c("mine", { origin: "dashboard" }), c("twice"), c("twice", { origin: "terminal" }), c("odd", { origin: "vscode", device: { by: "x" } })];
  assert.deepEqual([...editorActivity(Object.fromEntries(chats.map((x) => [x.id, e("live")])), chats)], [["a", "recent"], ["b", "recent"]]);
  assert.doesNotMatch([sayElsewhere("working", "D"), sayElsewhere("recent", "D"), sayElsewhere("unread", "D")].join(), /safe|is being|nobody|now/);
});

test("the list and the open chat say it for exactly that desktop, and stop saying it with the next answer", async () => {
  const k = setup(), s = await k.open(), other = await k.open(L), asked = k.count("/running");
  assert.deepEqual([see(s).elsewhere, asked], [null, 0], "opening a chat asks nothing more");
  k.native.set(E, "live");
  assert.deepEqual([(await k.row())?.editor?.state, (await k.row())?.lane, (await k.row(L))?.editor], ["recent", "idle", undefined]);
  assert.deepEqual([see(s).elsewhere, see(other).elsewhere], ["recent", null]);
  k.native.set(E, "working"); const key = see(s).mode.key;
  assert.deepEqual([(await k.row())?.editor?.state, see(s).elsewhere, see(s).mode.key === key], ["working", "working", true], "by the second, and no other question");
  k.sessions.release(s); const again = await k.open(); assert.equal(see(again).elsewhere, "working", "what the list has just said");
  k.sessions.release(again); k.wait(31_000); assert.equal(see(await k.open()).elsewhere, null, "and not what it said long ago");
  await k.row(); k.native.delete(E); await k.row(); assert.equal(see(await k.open()).elsewhere, null);
});

test("silence, a refusal, less access and a rest take it away", async () => {
  for (const how of ["running fails", "offline", "work", "away", "forgotten"] as const) {
    const k = setup(), s = await k.open(); k.native.set(E, "live"); await k.row(); assert.equal(see(s).elsewhere, "recent");
    if (how === "running fails") { k.via((p, got) => (p.endsWith("/running") ? { status: 500, body: {} } : got)); assert.equal((await k.row())?.editor, undefined); }
    if (how === "offline") { k.via(() => { throw Object.assign(new Error("x"), { code: "unreachable" }); }); await k.sessions.chats(S); await breathe(); }
    if (how === "work") { k.world.desktop(S).setLevel("work"); assert.equal((await k.row())?.editor, undefined); void s.open(); await breathe(); assert.equal(see(s).access, "read"); }
    if (how === "away") await k.sessions.suspend();
    if (how === "forgotten") { // an answer from before is on its way
      let go = () => {}; const hold = new Promise<void>((r) => { go = r; }); k.via(async (p, got) => { if (p.endsWith("/running")) await hold; return got; });
      const late = k.sessions.chats(S); await breathe(); await k.sessions.forget(S); k.via(null); const next = await k.open(); go(); await late; await breathe(); assert.equal(see(next).elsewhere, null, how); continue;
    }
    assert.equal(see(s).elsewhere, null, how);
  }
});

test("a first message asks once more, and one that would pass an unseen change stays a draft", async () => {
  const k = setup(), s = await k.open(), stale = see(s).mode.key;
  k.native.set(E, "live"); // after the look, before the press
  assert.equal(await press(s), false);
  assert.deepEqual([k.prompts(), k.count("/running"), see(s).draft.text, see(s).elsewhere], [0, 1, "Turn it round", "recent"]);
  assert.match(see(s).notice!.text, /^Not sent: this chat was just active in an editor or a terminal on Studio\./);
  assert.equal(await press(s, stale), false, "a press on the old screen"); assert.equal(k.prompts(), 0);
  k.native.set(E, "working"); assert.equal(await press(s), true, "seen now, and pressed again"); assert.equal(k.prompts(), 1);
  assert.equal(see(s).elsewhere, null);
});

test("activity the list brings a moment before a tap is asked about too, whatever the mode, and a yes to less sends nothing", async () => {
  const k = setup(), s = await k.open(), d = createMystical(k.world).desktop(S);
  assert.match(firstReview(see(s), "Studio")!, /^Mode not known\..*usually Bypass[^\n]*$/, "the mode's own question, as before");
  assert.ok((await d.controls.choose(E, { permissionMode: "default" })).ok); void s.recheck(); await breathe();
  assert.deepEqual([see(s).mode.id, firstReview(see(s), "Studio")], ["default", null]);
  const before = see(s).mode.key; k.native.set(E, "live"); await k.row();
  assert.match(firstReview(see(s), "Studio")!, /^Ask first\..*\n\nThis chat was active in an editor/s);
  assert.equal(await press(s, before), false, "a yes from before it"); assert.equal(k.prompts(), 0);
  assert.equal(await press(s), true); assert.equal(k.prompts(), 1);
});

test("what was warned of covers less, and nothing covers a desktop that doesn't say", async () => {
  const a = setup(), one = await a.open(); a.native.set(E, "live"); await a.row(); a.native.clear();
  assert.equal(await press(one), true, "it ended since");
  const b = setup(), two = await b.open(); b.via((p, got) => (p.endsWith("/running") ? { status: 500, body: {} } : got));
  assert.equal(await press(two), false); assert.deepEqual([see(two).elsewhere, b.prompts()], ["unread", 0]); assert.match(see(two).notice!.text, /didn't say whether an editor/);
  await b.row(); assert.equal(see(two).elsewhere, "unread", "a list that couldn't be read either changes nothing");
  b.via(null); b.native.set(E, "live"); assert.equal(await press(two), false, "now it does say, and that is more"); assert.equal(b.prompts(), 0);
  assert.equal(await press(two), true);
});

test("a chat that no editor began is sent without the extra look, and its key stays as it was", async () => {
  const k = setup(), s = await k.sessions.session(S, IDS.shortChat); await breathe();
  assert.equal(await press(s), true); assert.equal(k.count("/running"), 0);
});

test("access lowered between the look and the press sends nothing", async () => {
  const k = setup(), s = await k.open(); k.native.set(E, "live"); await k.row(); k.world.desktop(S).setLevel("work");
  assert.equal(await press(s), false); assert.equal(k.world.desktop(S).turnsOf(E).some((t) => t.prompt === "Turn it round"), false);
});
