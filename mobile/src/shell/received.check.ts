/* node --import ./shared/themes/extless.mjs --test mobile/src/shell/received.check.ts
   What stage 6 added can't be a way round "read only": every new part, over the app's own link, on chats that aren't
   this phone's to change or that nobody can place. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { addCopyMove } from "../../../contract/chatCopyMove/mock.ts";
import { addChatManagement } from "../../../contract/chatManagement/mock.ts";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS, manualClock } from "../../../contract/mock/index.ts";
import { addReceived, DEVICE_RUN, TEAM_CHAT } from "../../../contract/mock/received.ts";
import { addDocs, withDocs } from "../../../contract/projectDocs/mock.ts";
import { addProjects, demoProjects } from "../../../contract/projects/mock.ts";
import { createMystical, withholdReceived, type NodeLink } from "../../../shared/node/index.ts";
import { createDocs } from "../../../shared/projectDocs/index.ts";
import { pinWorktrees } from "../../../shared/projects/index.ts";
import { createSessions } from "../../../shared/sessions/index.ts";
import { createCopyMove } from "../chatCopyMove/copyMove.ts";
import { createManagement } from "../chatManagement/manage.ts";
import { createPhoneControls } from "../controls/phone.ts";
import { queueTargetFrom } from "../controls/queue.ts";
import { quietLink, ruleless } from "../data/quiet.ts";

const S = IDS.studio, MIRROR = "ab1".padEnd(32, "0"), NOBODY = "f".repeat(32), MARK = /INVENTED-TEAMMATE/, YES = { confirmed: true } as const;

function setup(hits: string[] = []) {
  const clock = manualClock(), specs = withDocs(demoDesktops()), studio = specs.find((d) => d.id === S)!, { grant, code } = DEMO_PAIRING.studio;
  addReceived(studio);
  const own = studio.chats.find((c) => c.chat.id === IDS.shortChat)!;
  studio.chats.push({ ...own, chat: { ...own.chat, id: MIRROR, title: "On the third machine", origin: `mirror:${"9".repeat(32)}` } });
  const world = createMockWorld(specs, { clock, latencyMs: 0 });
  world.desktop(S).openCode(grant, code, true);
  world.pairNow(S, grant);
  const projects = addProjects(world, demoProjects());
  addDocs(world, clock.now);
  addChatManagement(world);
  addCopyMove(world, projects);
  const had = new Map<string, string>(), storage = { async getItem(k: string) { return had.get(k) ?? null; }, async setItem(k: string, v: string) { had.set(k, v); }, async removeItem(k: string) { had.delete(k); }, async getAllKeys() { return [...had.keys()]; } };
  /** The search as the desktop has it: it looks in every chat it stores, a teammate's too (chat_search.py). */
  const wire: NodeLink = { ...world.link, async request(r) {
    if (r.path.startsWith("/node/api/chats-search")) return { status: 200, body: { hits: hits.map((id) => ({ session_id: id, title: "t", project: "/shop", at: 1, snippet: id === IDS.shortChat ? "the reading list" : "INVENTED-TEAMMATE said this", turn: "t", kind: "prompt", seq: null })) } };
    return world.link.request(r);
  } };
  const pins = pinWorktrees(withholdReceived(quietLink(wire)), storage), link = ruleless(pins.link);
  const controls = createPhoneControls({ app: createMystical({ link, pairing: world.pairing }), queueTarget: queueTargetFrom(pins), now: () => clock.now() }), { app, trays } = controls, sessions = createSessions({ app, storage });
  const files = (n: string, c: string) => trays.of(n, c).get(), manage = createManagement({ app, link, sessions, storage, files, blocked: controls.blocked });
  const moves = createCopyMove({ app, link: pins.link, pins, manage, sessions, files, blocked: controls.blocked }), docs = createDocs({ link, desktop: (id) => app.desktop(id), now: clock.now });
  const writes = () => world.traffic.filter((r) => r.method === "POST" && !r.path.endsWith("/session/settings")).map((r) => r.path);
  return { world, app, sessions, manage, moves, docs, writes, had };
}

test("a teammate's chat, a hosted run, another machine's chat and one nobody knows: no new page changes or reads out any of them", async () => {
  const k = setup();
  for (const id of [TEAM_CHAT, DEVICE_RUN, MIRROR, NOBODY]) {
    const m = k.manage.at(S), c = k.moves.at(S), said: unknown[] = [];
    for (const a of [{ do: "rename", title: "Mine now" }, { do: "hide", as: "done" }, { do: "restore" }] as const) { const r = await m.review(id, a); said.push(r); assert.equal(r.ok, false, `${id} ${a.do}`); }
    for (const a of [{ do: "copy" }, { do: "move", to: "/notes" }] as const) { const r = await c.review(id, a); said.push(r); assert.equal(r.ok, false, `${id} ${a.do}`); }
    said.push(await m.look(id), await c.look(id));
    const d = k.docs.open(S, id);
    await d.find();
    if (d.get().source) await d.agree(d.get().source!);
    if (id !== MIRROR) assert.equal(d.get().listed, null, id);
    said.push(d.get());
    d.close();
    assert.doesNotMatch(JSON.stringify(said), MARK, id);
    assert.doesNotMatch(JSON.stringify(said), /Test the kiln timer/, "a hosted run's title is its asker's words");
  }
  const docs = k.writes().filter((p) => p.includes("chat/doc"));
  assert.deepEqual(k.writes().filter((p) => !p.includes("chat/doc")), []);
  assert.ok(docs.length <= 1, "at most another machine's copy, read by a person's yes");
  assert.doesNotMatch(JSON.stringify([...k.had]), MARK);
  await k.sessions.suspend();
});

test("an old yes counts for nothing once the chat turns out to be a teammate's", async () => {
  const k = setup(), m = k.manage.at(S), c = k.moves.at(S), id = IDS.shortChat;
  const a = await m.review(id, { do: "rename", title: "Another name" }), b = await c.review(id, { do: "copy" });
  assert.ok(a.ok);
  k.world.desktop(S)["chats"].get(id)!.chat.origin = "device-run:sample";
  assert.equal((await m.confirm(a.value, YES)).ok, false);
  if (b.ok) assert.equal((await c.confirm(b.value, YES)).ok, false);
  assert.deepEqual(k.writes(), []);
  await k.sessions.suspend();
});

test("a search shows nothing of a teammate's chat or of one that nobody can place, and keeps the others", async () => {
  const k = setup([TEAM_CHAT, DEVICE_RUN, NOBODY, IDS.shortChat]);
  await k.app.desktop(S).connect();
  const got = await k.app.desktop(S).controls.searchChats("said");
  assert.ok(got.ok);
  assert.deepEqual(got.value.map((h) => h.chatId), [IDS.shortChat]);
  assert.doesNotMatch(JSON.stringify([got, [...k.had]]), MARK);
});
