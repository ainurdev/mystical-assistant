/* node --import ./shared/themes/extless.mjs --test contract/actionPalette/actionPalette.check.ts
   The palette over the invented desktops, with the app's own chat engine, controls and navigation
   steps between. Needs #62's app beside it. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { placeOn } from "../../contract/projects/sendMock.ts";
import { build, createModelHandoff, DESKTOP_ONLY, find, press, say, TAKE_MS, type Entry, type Lists, type Place } from "../../shared/actionPalette/index.ts";
import { createMystical } from "../../shared/node/index.ts";
import { createSessions, type KeyValue } from "../../shared/sessions/index.ts";
import { perform } from "../../mobile/src/actionPalette/act.ts";
import { inChat, NO_CHAT, putDraft } from "../../mobile/src/actionPalette/place.ts";
import { createPhoneControls } from "../../mobile/src/controls/phone.ts";
import { dropSheets, HOME, pushSheet, showChat, showDetail, stepBack, type NavState } from "../../mobile/src/sidebar/nav.ts";
import { createDemoWorld, IDS } from "../mock/index.ts";

const S = IDS.studio, L = IDS.laptop, C = IDS.shortChat;
const lists = (more: Partial<Lists> = {}): Lists => ({
  machines: [{ id: S, name: "Studio", state: "online" }, { id: L, name: "Laptop", state: "online" }],
  projects: [{ machine: S, id: "/notes", name: "notes" }, { machine: L, id: "/shop", name: "shop" }],
  chats: [{ machine: S, id: C, project: "/notes" }, { machine: L, id: C, project: "/shop" }], ...more,
});
const breathe = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); };
/** Time stands still but in `pass`, so nothing is polled behind a test's back or after it. */
function handClock() {
  let t = Date.UTC(2026, 11, 25, 9), waiting: { at: number; go(): void }[] = [];
  return {
    now: () => t,
    sleep: (ms: number) => new Promise<void>((go) => { waiting.push({ at: t + ms, go }); }),
    async pass(ms: number) {
      await breathe();
      for (const end = t + ms; t < end;) {
        t = Math.min(end, t + 500);
        const due = waiting.filter((w) => w.at <= t);
        waiting = waiting.filter((w) => w.at > t);
        for (const w of due) w.go();
        await breathe();
      }
    },
  };
}
const one = (es: Entry[], id: string): Entry => { const e = es.find((x) => x.id === id); assert.ok(e, id); return e; };

async function setup() {
  const clock = handClock(), world = createDemoWorld({ clock, latencyMs: 0 }), kept = new Map<string, string>(); let n = 0;
  const storage: KeyValue = { getItem: async (k) => kept.get(k) ?? null, setItem: async (k, v) => { kept.set(k, v); }, removeItem: async (k) => { kept.delete(k); }, getAllKeys: async () => [...kept.keys()] };
  const controls = createPhoneControls({ app: createMystical(world), queueTarget: () => ({ state: "exact" }), now: clock.now });
  const sessions = createSessions({ app: controls.app, storage, clock, newKey: () => `draft-${String(++n).padStart(4, "0")}` });
  const session = await sessions.session(S, C);
  await clock.pass(500);
  const of = { agent: "claude", account: "1" }, got = await controls.app.desktop(S).controls.choices(of);
  assert.ok(got.ok);
  const models = { of, list: got.value.models };
  let nav: NavState = pushSheet(showChat(HOME, { machine: S, id: C }), { k: "actions" }), recent = 0;
  const handoff = createModelHandoff(clock.now);
  const ways = {
    nav: {
      openChat: (c: Parameters<typeof showChat>[1]) => { nav = showChat(nav, c); }, openDetail: (t: string) => { nav = showDetail(nav, t); },
      openSheet: (s: Parameters<typeof pushSheet>[1]) => { nav = pushSheet(nav, s); }, back: () => { const next = stepBack(nav); if (next) nav = next; return !!next; },
    }, tab: "session", handoff, onRecent: () => { recent++; }, draft: (t: string) => putDraft(session, t),
  };
  const place = (l = lists()): Place => ({ ...inChat(session, controls, models), lists: l, placed: null, open: nav.chat && { machine: nav.chat.machine, id: nav.chat.id }, detail: !!nav.detail });
  const tap = (e: Entry, l?: Lists) => { const act = press(e, place(l)); return !!act && perform(act, ways); };
  return { clock, world, desk: world.desktop(S), controls, session, handoff, place, tap, nav: () => nav, set: (s: NavState) => { nav = s; }, recent: () => recent, writes: () => world.traffic.filter((r) => r.method === "POST").length };
}

test("typing and listing ask nobody, and every desktop entry is found with its place or its reason", async () => {
  const k = await setup(), before = k.world.traffic.length, all = build(k.place());
  for (const words of ["", "m", "model", "use opus", "HISTORY", "nothing like this"]) find(all, words);
  assert.equal(k.world.traffic.length, before);
  // `commands` in the dashboard's App.tsx at 89bc66d1.
  for (const id of ["new-chat", "compact", "copy-chat", "view-chat", "view-history", "view-next", "analyze", "right-panel", "left-panel", "settings", "shortcuts", "replay-boot", "inspector"]) assert.ok(one(all, id).sub, id);
  assert.deepEqual(find(all, "use opus").map((e) => e.id), ["model-opus"]);
  assert.deepEqual(find(all, "reading list"), [], "no chat is searched");
  assert.equal(find(all, "").some((e) => e.group === "Only on the desktop"), false);
  assert.ok(DESKTOP_ONLY.every((x) => one(find(all, x.label), x.id).act === null));
});

test("Next steps and the project's files need this chat's own project on a desktop that answers", async () => {
  const k = await setup(), p = { ...k.place(), placed: true }, l = p.lists, row = l.chats.find((c) => c.machine === S && c.id === C)!;
  for (const id of ["view-next", "analyze"]) {
    const sub = (more: Partial<Place>) => { const e = one(build({ ...p, ...more }), id); return e.act ? "leads" : e.sub; }, machines = (o: object) => l.machines.map((m) => (m.id === S ? { ...m, ...o } : m));
    assert.deepEqual(one(build(p), id).act, { do: "tab", machine: S, id: C, tab: id === "analyze" ? "files" : "project" });
    assert.equal(sub({ open: null }), say.noChat); assert.equal(sub({ placed: false }), say.unplaced);
    assert.equal(sub({ lists: { ...l, machines: machines({ state: "removed" }) } }), say.noAccess);
    assert.match(sub({ lists: { ...l, machines: machines({ state: "offline" }) } }), /isn't connected/);
    assert.equal(sub({ lists: { ...l, projects: [] } }), say.noProject);
    assert.equal(sub({ lists: { ...l, chats: [{ ...row, project: "" }] } }), say.theirs);
    assert.equal(sub({ lists: { ...l, chats: [row, row] } }), say.unclear);
    assert.equal(press(one(build(p), id), { ...p, open: { machine: L, id: C } }), null, "the twin on another desktop");
  }
});

test("Compact goes in an empty message box, and is never sent from here", async () => {
  const k = await setup(), e = one(build(k.place()), "compact"), writes = k.writes();
  assert.ok(e.act, e.sub);
  k.set(showDetail(k.nav(), "session"));
  assert.equal(k.tap(one(build(k.place()), "compact")), true);
  assert.equal(k.session.getSnapshot().draft.text, "/compact");
  assert.deepEqual([k.nav().detail, k.nav().sheets.length, k.nav().chat?.id], [null, 0, C]);
  assert.equal(k.tap(e), false, "a second tap finds words there");
  k.session.setDraft("My own words");
  assert.equal(k.tap(e), false);
  assert.equal(one(build(k.place()), "compact").sub, say.draft);
  assert.equal(k.session.getSnapshot().draft.text, "My own words");
  await breathe();
  assert.equal(k.writes(), writes);
});

test("a card, a running turn, a message in doubt, files, and another agent each keep Compact away", async () => {
  const k = await setup(), p = k.place(), v = p.chat!, sub = (more: Partial<Place>) => { const e = one(build({ ...p, ...more }), "compact"); assert.equal(e.act, null); return e.sub; };
  assert.equal(sub({ chat: { ...v, cards: [{}] } }), say.card);
  assert.equal(sub({ chat: { ...v, turn: { state: "live" } } }), say.running);
  assert.equal(sub({ chat: { ...v, turn: { state: "unclear" } } }), say.unsureTurn);
  assert.equal(sub({ chat: { ...v, draft: { text: "", unsure: {} } } }), say.unsure);
  assert.equal(sub({ chat: { ...v, held: {} } }), say.held);
  assert.equal(sub({ files: 1 }), say.files);
  assert.equal(sub({ runs: null }), say.noAgent);
  assert.match(sub({ runs: { agent: "codex", account: "" } }), /^Codex runs/);
  k.session.setDraft("approve");
  void k.session.send({ place: placeOn(k.session), shown: k.session.getSnapshot().mode.key });
  await k.clock.pass(3000);
  assert.equal(k.session.getSnapshot().cards.length, 1, "a real card of the mock");
  assert.equal(one(build(k.place()), "compact").sub, say.card);
});

test("a model only opens its own chat's Model step, once and at once", async () => {
  const k = await setup(), e = find(build(k.place()), "sonnet")[0]!, writes = k.writes();
  assert.equal(k.tap(e), true);
  assert.equal(k.nav().sheets.length, 0);
  assert.equal(k.handoff.take(L, C), null, "the same id on another desktop");
  assert.equal(k.handoff.take(S, C)?.model, "sonnet");
  assert.equal(k.handoff.take(S, C), null);
  assert.equal(k.tap(e), true);
  await k.clock.pass(TAKE_MS + 1);
  assert.equal(k.handoff.take(S, C), null, "too late");
  assert.equal(k.tap(e), true);
  k.handoff.forget(S);
  assert.equal(k.handoff.take(S, C), null);
  assert.equal(k.writes(), writes, "no model was changed");
});

test("what was pressed has to be so still: agent, login, list, access, desktop and chat", async () => {
  const k = await setup(), p = k.place(), e = find(build(p), "sonnet")[0]!;
  assert.ok(press(e, p));
  assert.equal(press(e, { ...p, runs: { agent: "claude", account: "2" } }), null);
  assert.equal(press(e, { ...p, models: { of: p.runs!, list: [{ id: "opus", label: "Opus" }] } }), null);
  assert.equal(press(e, { ...p, models: { of: { agent: "claude", account: "2" }, list: p.models!.list } }), null, "another login's list");
  assert.equal(press(e, { ...p, model: "sonnet" }), null);
  assert.equal(press(e, { ...p, hold: "A change may still arrive." }), null);
  for (const access of ["read", "none", "mirror", "unknown"]) assert.equal(press(e, { ...p, chat: { ...p.chat!, access } }), null, access);
  for (const link of ["away", "offline", "retrying"]) assert.equal(press(e, { ...p, chat: { ...p.chat!, link } }), null, link);
  assert.equal(press(e, { ...p, open: { machine: L, id: C } }), null, "Studio's chat says nothing about Laptop's");
  assert.equal(press(e, { ...p, lists: lists({ machines: [{ id: L, name: "Laptop", state: "online" }] }) }), null, "unpaired");
  assert.equal(one(build({ ...p, lists: lists({ chats: [{ machine: S, id: C, project: "" }] }) }), "models").sub, say.theirs);
  assert.equal(one(build({ ...p, chat: { ...p.chat!, received: "team" } }), "models").sub, say.theirs);
  assert.equal(one(build({ ...p, lists: lists({ chats: [{ machine: S, id: C, project: "/notes" }, { machine: S, id: C, project: "/notes" }] }) }), "models").sub, say.unclear);
  // The list knows of a lowered access before the chat's own session does. A chat this phone started stays.
  const own = [{ id: S, name: "Studio", state: "online", lists: "own" }];
  assert.equal(press(e, { ...p, lists: lists({ machines: own, chats: [] }) }), null);
  assert.equal(one(build({ ...p, lists: lists({ machines: own, chats: [] }) }), "models").sub, say.noAccess);
  assert.ok(one(build({ ...p, lists: lists({ machines: own, chats: [{ machine: S, id: C, project: "/notes" }] }) }), "model-sonnet").act);
  // #102's rule, by its guard when the app has it, else by the chat's own row.
  assert.equal(one(build({ ...p, placed: false }), "models").sub, say.unplaced);
  const row = (more: object, placed: boolean | null = null) => one(build({ ...p, placed, chat: { ...p.chat!, chat: { ...p.chat!.chat, ...more } } }), "model-sonnet").act;
  for (const origin of ["future:x", "device-run:x", "team:x", "mirror:x", "", undefined, null, "bridge"]) {
    // Without the two fields, as an older desktop sends it: the sample chats have them.
    assert.throws(() => row({ origin, device: undefined, team: undefined }), String(origin));
  }
  assert.throws(() => row({ device: { state: "running" } }));
  assert.ok(row({ origin: "bridge", device: null, team: null }) && row({ origin: null, device: null, team: null }) && row({ origin: null, device: undefined, team: undefined }, true));
  const odd = [null, { id: 3, label: "x" }, { id: "a b", label: "x" }, { id: "ok", label: "/home/you/key" }, { id: "good", label: "Good" }, { id: "good", label: "Twin" }] as unknown as { id: string; label: string }[];
  assert.deepEqual(build({ ...p, models: { of: p.runs!, list: odd } }).filter((x) => x.id.startsWith("model-")).map((x) => x.label), ["Use Good"]);
});

test("the desktop lowers this phone's access: nothing of the chat is left to press", async () => {
  const k = await setup(), old = build(k.place()).filter((e) => e.group === "Model" || e.id === "compact");
  assert.ok(old.length > 1 && old.every((e) => e.act || e.sub === "This chat uses it now."));
  k.desk.setLevel("run");
  void k.session.open();
  await k.clock.pass(500);
  for (const e of old) assert.equal(k.tap(e), false, e.id);
  assert.equal(k.session.getSnapshot().draft.text, "");
});

test("where the others lead: New chat in a named place, the panel, the sidebar and Recent", async () => {
  const k = await setup(), at = (id: string, l?: Lists) => one(build(k.place(l)), id);
  const fresh = at("new-chat");
  assert.equal(fresh.sub, "In notes, on Studio");
  assert.equal(k.tap(fresh, lists({ projects: [{ machine: S, id: "/notes", name: "renamed" }] })), false, "another name than was read");
  assert.equal(k.tap(fresh), true);
  assert.deepEqual(k.nav().sheets.at(-1), { k: "new", machine: S, project: "/notes" });
  assert.deepEqual(stepBack(k.nav())?.sheets, [{ k: "actions" }], "Back returns to the palette");
  k.set(dropSheets(k.nav()));
  const off = lists({ machines: [{ id: S, name: "Studio", state: "offline" }] });
  assert.deepEqual(at("new-chat", off).act, { do: "new" });
  assert.equal(at("view-chat").act, null);
  k.tap(at("right-panel"));
  assert.equal(k.nav().detail, "session");
  k.tap(at("view-chat"));
  assert.deepEqual([k.nav().detail, k.nav().chat?.machine], [null, S]);
  k.tap(at("view-history"));
  assert.deepEqual([k.nav(), k.recent()], [HOME, 1]);
  const home = build({ ...NO_CHAT, placed: null, lists: lists(), open: null, detail: false });
  assert.deepEqual(find(home, "").map((e) => e.id), ["new-chat", "view-history", "settings"]);
  assert.equal(one(find(home, "compact"), "compact").sub, say.noChat);
  assert.equal(one(build({ ...NO_CHAT, placed: null, lists: lists({ machines: [] }), open: null, detail: false }), "new-chat").act, null);
});
