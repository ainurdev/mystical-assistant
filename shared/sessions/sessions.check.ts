/**
 * node --test shared/sessions/sessions.check.ts
 *
 * The chat engine over the real client and the mock desktop, on a clock that moves only when
 * told. It covers what could cost somebody something: a second prompt, an answer to another
 * card, one desktop's data under another, and a long chat that can't be opened.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { ASIDE, asideChats, MockAside } from "../../contract/chatAside/mock.ts";
import { createDemoWorld, createMockWorld, demoDesktops, IDS } from "../../contract/mock/index.ts";
import { addSendTargets } from "../../contract/projects/sendMock.ts";
import { createMystical } from "../node/index.ts";
import { foldTurn, joinLive } from "./fold.ts";
import { asking, blocksOf, createSessions, sayMode, type ChatSession, type KeyValue, type Snapshot } from "./index.ts";

const breathe = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); };
function handClock() {
  let t = Date.UTC(2026, 11, 25, 9), waiting: { at: number; go(): void }[] = [];
  return {
    now: () => t,
    sleep: (ms: number) => new Promise<void>((go) => { waiting.push({ at: t + ms, go }); }),
    /** Moves in half seconds, letting everything due run in between. */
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
function memory(): KeyValue & { data: Map<string, string>; broken: boolean } {
  const data = new Map<string, string>();
  return {
    data, broken: false,
    getItem: async (k) => data.get(k) ?? null,
    async setItem(k, v) { if (this.broken) throw new Error("disk full"); data.set(k, v); },
    removeItem: async (k) => { data.delete(k); },
    getAllKeys: async () => [...data.keys()],
  };
}
function setup(o: Parameters<typeof createDemoWorld>[0] = {}, storage = memory(), specs?: ReturnType<typeof demoDesktops>) {
  const clock = handClock(), world = specs ? createMockWorld(specs, { clock, latencyMs: 0 }) : createDemoWorld({ clock, latencyMs: 0, ...o }), app = createMystical(world);
  addSendTargets(world);
  const links: string[] = [];
  let n = 0;
  const start = () => createSessions({ app, storage, clock, newKey: () => `draft-${String(++n).padStart(4, "0")}`, onLink: (id, s) => links.push(`${id === IDS.studio ? "studio" : id}:${s}`) });
  /** Asking for a chat's settings is a POST too, and saves nothing. */
  const asks = (r: { path: string; body?: unknown }) => r.path.endsWith("session/settings") && Object.keys(r.body as object).length === 1;
  const posts = (end = "") => world.traffic.filter((r) => r.method === "POST" && r.path.endsWith(end) && !asks(r)).length;
  /** Messages that left. Only a new chat's first one may go by `run`, which no place holds, and one with a profile, which no open chat of the app sends. */
  const prompts = () => {
    const all = world.traffic.filter((r) => r.method === "POST" && /\/api\/(run|send)$/.test(r.path)), had = new Set<string>();
    for (const r of all) { const id = (r.body as { session_id: string }).session_id; assert.ok(r.path.endsWith("/send") || "profile_id" in (r.body as object) || (!had.has(id) && made(id)), "a message to an open chat went by run"); had.add(id); }
    return all.length;
  }, before = new Set([...world.desktops.values()].flatMap((d) => [...d["chats"].keys()])), made = (id: string) => !before.has(id);
  return { clock, world, app, storage, links, posts, prompts, start, sessions: start() };
}
type Kit = ReturnType<typeof setup>;
const see = (s: ChatSession): Snapshot => s.getSnapshot();
/** The place on the screen, as the message box hands it over with a tap. */
const here = (s: ChatSession): string | null => { const { place } = see(s); return place?.state === "known" ? place.key : null; };
const texts = (s: ChatSession) => see(s).rows.filter((r) => r.k === "text").map((r) => (r as { text: string }).text);
async function opened(k: Kit, chatId: string = IDS.shortChat, nodeId: string = IDS.studio) {
  const s = await k.sessions.session(nodeId, chatId);
  await k.clock.pass(500);
  return s;
}
async function say(k: Kit, s: ChatSession, text: string, ms = 3000) {
  s.setDraft(text);
  const sent = s.send({ place: here(s) });
  await k.clock.pass(ms);
  return sent;
}

test("open, continue, follow, approve one and deny one", async () => {
  const k = setup(), s = await opened(k);
  assert.equal(see(s).link, "online");
  assert.equal(see(s).access, "drive");
  assert.equal(await say(k, s, "approve the plan"), true);
  assert.equal(see(s).draft.text, "");
  const [first] = see(s).cards;
  assert.equal(first?.ref.card.summary, "npm test");
  void s.answerPermission(first!.key, "allow");
  void s.answerPermission(first!.key, "allow"); // a double tap
  await k.clock.pass(4000);
  assert.equal(k.posts("/respond"), 1);
  const [second] = see(s).cards;
  assert.equal(second?.ref.card.summary, "npm run publish-page");
  await s.answerPermission(first!.key, "allow"); // the old button
  assert.equal(k.posts("/respond"), 1);
  void s.answerPermission(second!.key, "deny");
  await k.clock.pass(4000);
  assert.equal(see(s).turn.state, "ended");
  assert.deepEqual(see(s).rows.filter((r) => r.k === "note").map((r) => (r as { text: string }).text), ["Allowed: npm test", "Denied: npm run publish-page"]);
  assert.equal(new Set(see(s).rows.map((r) => r.key)).size, see(s).rows.length);
});

test("a card that changed or went is not answered", async () => {
  const k = setup(), s = await opened(k), desk = k.world.desktop(IDS.studio);
  await say(k, s, "approve");
  const [card] = see(s).cards;
  desk.answerThere(IDS.shortChat, "deny"); // between the last read and the tap
  void s.answerPermission(card!.key, "allow");
  await k.clock.pass(0);
  assert.equal(k.posts("/respond"), 0);
  assert.match(see(s).notice?.text ?? "", /Nothing was sent/);
  await k.clock.pass(3000);
  assert.notEqual(see(s).cards[0]?.key, card!.key);
});

test("a list with something in it that is no card, or the same card twice: nothing is sent, and the chat isn't left busy", async () => {
  for (const [spoil, says] of [[(l: unknown[]) => [null, ...l], /can't read/], [(l: unknown[]) => [...l, ...l], /Nothing was sent/]] as const) {
    const k = setup(), s = await opened(k), real = k.world.link.request.bind(k.world.link);
    await say(k, s, "approve");
    const [card] = see(s).cards;
    let odd = true;
    k.world.link.request = async (r) => {
      const got = await real(r), b = got.body as { pending?: unknown[] };
      return odd && r.path.includes("/run/") && b?.pending?.length ? { ...got, body: { ...b, pending: spoil(b.pending) } } : got;
    };
    void s.answerPermission(card!.key, "allow");
    await k.clock.pass(0);
    assert.equal(k.posts("/respond"), 0);
    assert.match(see(s).notice?.text ?? "", says);
    assert.equal(see(s).busy, null);
    odd = false;
    await s.recheck();
    await k.clock.pass(8000);
    const [again] = see(s).cards;
    assert.equal(again?.state, "open");
    void s.answerPermission(again!.key, "deny"); // and the chat goes on
    await k.clock.pass(4000);
    assert.equal(k.posts("/respond"), 1);
    assert.equal(see(s).busy, null);
  }
});

test("an answer without a reply: read, never repeated, and a new choice is asked for", async () => {
  const k = setup(), s = await opened(k);
  await say(k, s, "approve");
  const [card] = see(s).cards;
  k.world.lose("request");
  await s.answerPermission(card!.key, "allow");
  await k.clock.pass(2000);
  assert.equal(k.posts("/respond"), 1);
  const [again] = see(s).cards;
  assert.ok(again && again.key !== card!.key && again.state === "open" && again.note);
  k.world.lose("reply");
  await s.answerPermission(again.key, "deny");
  await k.clock.pass(0);
  assert.equal(k.posts("/respond"), 2);
  assert.match(see(s).notice?.text ?? "", /on record: denied/);
});

test("away and back: no old card, no answer sent, and the turn from its start", async () => {
  const k = setup(), s = await opened(k);
  await say(k, s, "approve");
  const old = see(s).cards[0]!;
  s.setDraft("and then the pictures");
  await k.sessions.suspend();
  assert.equal(see(s).cards.length, 0);
  await s.answerPermission(old.key, "allow");
  await s.send({ place: here(s) });
  const sent = k.posts();
  await k.clock.pass(60_000);
  k.sessions.resume();
  await k.clock.pass(500);
  assert.equal(k.posts(), sent, "coming back sent nothing");
  assert.equal(see(s).draft.text, "and then the pictures");
  assert.equal(see(s).cards.length, 1);
  assert.notEqual(see(s).cards[0]!.key, old.key);
  await s.answerPermission(old.key, "allow");
  assert.equal(k.posts(), sent);

  await k.sessions.suspend();
  k.world.desktop(IDS.studio).restart();
  k.sessions.resume();
  await k.clock.pass(3000);
  assert.equal(see(s).cards.length, 0);
  assert.equal(see(s).turn.state, "ended");
});

test("a tap whose last look comes back after the app went away sends nothing", async () => {
  const k = setup(), s = await opened(k);
  await say(k, s, "approve");
  const tap = s.answerPermission(see(s).cards[0]!.key, "allow");
  await k.sessions.suspend();
  await tap;
  assert.equal(k.posts("/respond"), 0);
});

test("a prompt without a reply is looked for and never sent twice by itself", async () => {
  for (const proposed of [undefined, ["run_key" as const]]) {
    const k = setup({ proposed }), s = await opened(k), desk = k.world.desktop(IDS.studio);
    k.world.lose("reply");
    assert.equal(await say(k, s, "long one"), false);
    // The same words are there, with no id of ours: they stay here, and a person decides (sendPlace.check.ts, P08).
    assert.match(see(s).notice!.text, /^No answer came back\. A message with these words is in the chat, but it can't be told whether it is yours/);
    assert.deepEqual([see(s).draft.text, !!see(s).draft.unsure, k.prompts()], ["long one", true, 1]);
    s.setDraft("");
    assert.equal(desk.turnsOf(IDS.shortChat).length, 2);
    assert.equal(see(s).turn.state, "live");
    void s.stop();
    await k.clock.pass(3000);
    assert.equal(see(s).turn.state, "ended");

    k.world.lose("request");
    assert.equal(await say(k, s, "long two"), false);
    assert.ok(see(s).draft.unsure);
    assert.equal(see(s).draft.text, "long two");
    const sent = k.prompts(), key = see(s).draft.key;
    await k.clock.pass(20_000);
    assert.equal(k.prompts(), sent, "waiting sent nothing");
    const again = s.send({ place: here(s) });
    await k.clock.pass(1000);
    assert.equal(await again, true);
    assert.equal(k.prompts(), sent + 1);
    assert.equal(desk.turnsOf(IDS.shortChat).length, 3);
    assert.equal(see(s).draft.key === key, false, "the next message is another one"); // `send` takes no key, so the look is all that keeps it from going twice
  }
});

test("killed while sending: the draft comes back in doubt, and the look finds the same words but never says whose they are", async () => {
  const k = setup(), s = await opened(k);
  let stored = "";
  const request = k.world.link.request;
  k.world.link.request = async (r) => { if (/\/api\/(run|send)$/.test(r.path)) stored = [...k.storage.data.values()].join(); return request(r); };
  await say(k, s, "long one");
  assert.match(stored, /"unsure"/, "marked before it left");
  const [key] = [...k.storage.data.keys()];
  k.storage.data.set(key!, stored);
  k.sessions = k.start(); // a new process
  const back = await opened(k);
  assert.deepEqual([see(back).draft.text, !!see(back).draft.unsure], ["long one", true]);
  assert.match(see(back).notice!.text, /it can't be told whether it is yours/);
  assert.equal(see(back).turn.state, "live");
  assert.equal(k.prompts(), 1, "and it isn't sent again");

  const k2 = setup(), s2 = await opened(k2);
  k2.storage.broken = true;
  assert.equal(await say(k2, s2, "hello"), false);
  assert.equal(k2.prompts(), 0, "nothing leaves that couldn't be marked");
  assert.equal(see(s2).draft.text, "hello");
});

test("adding to a turn, stopping it, and a prompt the desktop holds back", async () => {
  const k = setup(), s = await opened(k);
  await say(k, s, "long");
  s.setDraft("Skip the pictures");
  k.world.lose("reply");
  assert.equal(await s.add(), true);
  await k.clock.pass(1500);
  assert.equal(see(s).rows.filter((r) => r.k === "added").length, 1);
  assert.equal(k.posts("/steer"), 1);
  const stopped = s.stop();
  await breathe();
  assert.equal(see(s).turn.stopping, true);
  await stopped;
  await k.clock.pass(3000);
  assert.equal(see(s).turn.state, "ended");
  assert.equal(await say(k, s, "held subject"), false);
  assert.ok(see(s).held);
  assert.equal(see(s).draft.unsure, undefined);
  const forced = s.send({ force: true, place: here(s) });
  await k.clock.pass(500);
  assert.equal(await forced, true);
});

test("rights: read only at work, another machine's copy, and a card this app doesn't know", async () => {
  const k = setup(), s = await opened(k, IDS.laptopChat, IDS.laptop);
  assert.equal(see(s).access, "read");
  assert.equal(await say(k, s, "hello"), false);
  assert.equal(see(s).draft.text, "hello");
  k.world.desktop(IDS.laptop).sendThere(IDS.laptopChat, "approve");
  await k.clock.pass(20_000);
  assert.equal(see(s).turn.state, "live");
  assert.equal(see(s).cards.length, 0);
  assert.equal(see(s).rows.at(-1)?.k, "note");
  assert.equal(k.posts(), 0);
  const listed = async () => { const l = await k.sessions.chats(IDS.laptop); return l.ok ? [l.value.lists, l.value.chats[0]?.readOnly, l.value.chats[0]?.lane] : l.problem; };
  assert.deepEqual(await listed(), ["all", "level", "work"], "the open chat itself knows");
  k.sessions.release(s);
  assert.deepEqual(await listed(), ["all", "level", undefined], "else this level doesn't say, and that isn't idle");

  assert.equal(see(await opened(k, IDS.mirrorChat)).access, "mirror");
  const odd = await opened(k);
  await say(k, odd, "unknown");
  await odd.answerPermission(see(odd).cards[0]!.key, "allow");
  assert.equal(k.posts("/respond"), 0);
  assert.ok(see(odd).rows.some((r) => r.k === "event" && /hologram/.test(r.row.title)));
});

test("at run: only this pairing's own chats, their newest turn, and nothing after forgetting", async () => {
  const k = setup({ paired: ["studio", "attic"] });
  await opened(k); // the owner's chat on Studio, read at admin
  const going = k.sessions.start({ nodeId: IDS.attic, project: "/backups", text: "approve" });
  await k.clock.pass(3000);
  const made = await going;
  assert.ok(made.ok && !made.sent, "no mode was shown, so nothing went out");
  const chatId = made.ok ? made.chatId : "";
  assert.equal(k.prompts(), 0);
  const fresh = await opened(k, chatId, IDS.attic);
  assert.equal(see(fresh).draft.text, "approve");
  const first = fresh.send({ place: here(fresh) });
  await k.clock.pass(3000);
  assert.equal(await first, true);
  const list = await k.sessions.chats(IDS.attic);
  assert.deepEqual(list.ok && [list.value.lists, list.value.chats.map((c) => c.id), list.value.chats[0]?.lane], ["own", [chatId], "ask"]);

  k.sessions = k.start(); // a new process: the ids are all it has
  const s = await opened(k, chatId, IDS.attic);
  assert.equal(see(s).history, "last_turn");
  assert.equal(see(s).access, "drive");
  assert.equal(see(s).cards.length, 1);
  k.world.lose("reply");
  await s.answerPermission(see(s).cards[0]!.key, "allow");
  assert.match(see(s).notice?.text ?? "", /on record: allowed/, "found without the history");
  assert.equal(k.world.traffic.some((r) => r.nodeId === IDS.attic && r.method === "POST" && r.path.endsWith("/sessions")), true);

  const other = await opened(k, IDS.shortChat, IDS.attic); // Studio's id at another desktop
  assert.equal(see(other).access, "none");
  assert.equal(see(other).rows.length, 0);

  // Studio lowers this phone to run while its chat is open: what was read goes.
  const wide = await opened(k);
  assert.ok(see(wide).rows.length);
  k.world.desktop(IDS.studio).setLevel("run");
  await wide.open();
  assert.equal(see(wide).access, "none");
  assert.equal(see(wide).rows.length, 0);

  await k.app.forget(IDS.attic);
  await k.sessions.forget(IDS.attic);
  s.setDraft("too late");
  await breathe();
  assert.equal([...k.storage.data].some(([key, v]) => key.includes(IDS.attic) || v.includes(chatId)), false);
});

test("lowered to run while a chat of the desktop's is open: what was read goes from the screen, and the draft stays unsent", async () => {
  const k = setup(), s = await opened(k);
  s.setDraft("after lowering");
  assert.ok(see(s).rows.length);
  k.world.desktop(IDS.studio).setLevel("run");
  await k.clock.pass(20_000);
  assert.deepEqual([see(s).access, see(s).rows, see(s).cards, see(s).draft.text, await s.send({ place: here(s) }), k.posts()], ["none", [], [], "after lowering", false, 0]);
});

test("the desktop out of reach: two quiet tries, then it says so; only its own word means removed", async () => {
  const k = setup(), s = await opened(k);
  k.world.down.add("lan");
  await say(k, s, "hello", 500);
  assert.equal(see(s).draft.text, "hello");
  assert.equal(see(s).draft.unsure, undefined, "it never left");
  await k.clock.pass(10_000);
  assert.equal(see(s).link, "offline");
  const dials = k.world.dials.length;
  await k.clock.pass(60_000);
  assert.equal(k.world.dials.length, dials);
  assert.ok(k.world.dials.every((d) => d.transport === "lan"));
  k.world.down.clear();
  k.sessions.retry(IDS.studio);
  await k.clock.pass(500);
  assert.equal(see(s).link, "online");
  assert.equal(k.prompts(), 0);
  k.world.desktop(IDS.studio).removeDevice();
  await s.open();
  assert.equal(k.links.at(-1), "studio:removed");
});

test("a 2,600-event chat opens on its end, pages back whole, and redraws only what changed", async () => {
  const k = setup(), s = await opened(k, IDS.longChat);
  const first = see(s).rows;
  assert.ok(first.length < 100 && see(s).older === "more");
  assert.equal(first.at(-1)?.k, "text");
  while (see(s).older === "more") await s.loadOlder();
  const all = see(s).rows;
  assert.equal(all.filter((r) => r.k === "prompt").length, 130);
  assert.equal(new Set(all.map((r) => r.key)).size, all.length);
  assert.equal(all.at(-1), first.at(-1), "the same row object");
  await say(k, s, "hello");
  assert.equal(see(s).rows[0], all[0]);
});

test("folding: a list that began anew, a cut-off turn, and plain Markdown", () => {
  const t = (text: string) => ({ type: "text", text });
  const [a, b, c, d] = [t("a"), t("b"), t("c"), t("d")];
  assert.deepEqual(joinLive([a, b], [a, b, c]), [a, b, c]);
  assert.deepEqual(joinLive([a, b, c], [a, b]), [a, b, c]);
  assert.deepEqual(joinLive([a, b, c], [c, d]), [a, b, c, d]);
  assert.deepEqual(joinLive([a, b], [c, d]), [a, b, c, d]);
  const cut = foldTurn({ id: "t", prompt: "p", started: 0, sent_by: "mystical:checks" }, [
    { type: "tool", id: "x", name: "Bash", summary: "npm test" },
    { type: "permission", request_id: "r", tool_name: "Bash", summary: "npm run it" }, t("Same."),
    { type: "result", result: "Same.", cost: 0, elapsed: 1 }], { live: false });
  assert.deepEqual(cut.map((r) => r.k), ["prompt", "work", "note", "text"]);
  assert.ok(cut[0]?.k === "prompt" && cut[0].auto);
  assert.ok(cut[1]?.k === "work" && cut[1].steps[0]?.state === "unknown" && !cut[1].running);
  assert.ok(cut[2]?.k === "note" && /No answer is recorded/.test(cut[2].text));
  assert.deepEqual(blocksOf("# A\nx **b** `c`\n- one\n  more\n```\n# not\n```\n[l](javascript:x) ![i](https://a.b/c.png)").map((x) => x.t), ["h", "p", "li", "code", "p"]);
  assert.ok(!JSON.stringify(blocksOf("[l](javascript:x) ![i](https://a.b/c.png)")).includes('"link"'));
});

test("a card says all of what it asks, and when it can't", () => {
  const card = (more: object) => asking({ request_id: "r", kind: "permission", tool_name: "Bash", summary: "npm run a…", ...more }, "Studio");
  const whole = card({ input: { command: "npm run a && npm run b" }, cmd: { complete: true, digest: "d" } });
  assert.deepEqual([whole.body, whole.warn], ["npm run a && npm run b", undefined]);
  assert.match(card({ cmd: { complete: false, digest: "d" } }).warn ?? "", /isn't the whole command/);
  const masked = card({ detail: "curl -H ***", input: { command: "curl -H token" }, cmd: { complete: true, digest: "d", masked: true } });
  assert.ok(masked.body === "curl -H ***" && masked.warn);
  assert.match(card({ tool_name: "Edit", summary: "a.ts", input: { file_path: "a.ts", new_string: "x" } }).body, /new_string/);
});

test("a first prompt goes out only in the mode that was shown", async () => {
  const cases: [string | null, string | undefined, boolean][] = [["bypassPermissions", "bypassPermissions", true], ["bypassPermissions", "default", false],
    ["bypassPermissions", undefined, false], [null, undefined, false], [null, "default", false]];
  for (const [mode, shownMode, goes] of cases) for (const [nodeId, project] of [[IDS.studio, "/shop"], [IDS.attic, "/backups"]] as const) {
    const k = setup({ paired: ["studio", "attic"] }), ask = k.world.link.request.bind(k.world.link);
    k.world.link.request = async (r) => {
      const got = await ask(r), b = got.body as { session?: { permission_mode?: unknown }; permission_mode?: unknown } | null;
      for (const row of [b?.session, b]) if (row && "permission_mode" in row) row.permission_mode = mode;
      return got;
    };
    const going = k.sessions.start({ nodeId, project, text: "Look at it", shownMode });
    await k.clock.pass(3000);
    const made = await going;
    assert.ok(made.ok);
    assert.deepEqual([made.sent, made.mode, k.prompts()], [goes, mode, goes ? 1 : 0]);
    const s = await opened(k, made.chatId, nodeId);
    assert.deepEqual([see(s).mode.id, see(s).draft.text], [mode, goes ? "" : "Look at it"]);
  }
  assert.deepEqual(["yolo", "default", "brand-new", null].map((m) => sayMode(m, "Studio").tone), ["careless", "asks", "unknown", "unknown"]);
  // An id is read as its own agent's: the same one means something else, or nothing, elsewhere.
  assert.deepEqual([["ask", "codex"], ["ask", "claude"], ["full-access", "codex"], ["auto", "kimi"]].map(([m, agent]) => sayMode(m, "Studio", { agent }).tone), ["asks", "unknown", "careless", "unknown"]);
  assert.match(sayMode("auto", "Studio", { who: { agent: "codex" } }).text, /before it goes outside/);
});

test("the queue gets a prompt once, never in doubt, and never for a third machine", async () => {
  const k = setup(), s = await opened(k), put: string[] = [];
  await say(k, s, "long");
  s.setDraft("Then the photos");
  assert.equal(await s.queue(async (r) => { put.push(`${r.nodeId}/${r.chat.id}/${r.text}`); throw new Error("lost"); }), false);
  assert.deepEqual(put, [`${IDS.studio}/${IDS.shortChat}/Then the photos`]);
  assert.equal(see(s).draft.unsure?.queue, true);
  const again = async () => { put.push("again"); return { state: "queued" as const }; };
  assert.equal(await s.queue(again), false);
  await s.suspend();
  await s.open();
  await k.clock.pass(500);
  assert.equal(see(s).draft.unsure?.queue, true, "a return doesn't settle it, nor send it");
  assert.equal(put.length, 1);
  s.setDraft("Then the maps");
  assert.equal(await s.queue(async () => ({ state: "refused", message: "Paused." })), false);
  assert.deepEqual([see(s).draft.text, see(s).draft.unsure, see(s).notice?.text], ["Then the maps", undefined, "Paused."]);
  assert.equal(await s.queue(async () => ({ state: "queued" })), true);
  assert.equal(see(s).draft.text, "");

  const ask = k.world.link.request.bind(k.world.link);
  k.world.link.request = async (r) => {
    const got = await ask(r), row = (got.body as { session?: { node?: unknown } } | null)?.session;
    if (row) row.node = "9".repeat(32);
    return got;
  };
  await s.open();
  await k.clock.pass(500);
  assert.equal(see(s).noQueue, "other_machine");
  s.setDraft("Not there");
  assert.equal(await s.queue(again), false);
  assert.equal(put.length, 1);
  assert.equal(see(await opened(k, IDS.mirrorChat)).noQueue, "other_machine");
});

test("nothing here reaches the mock, React or a platform", () => {
  const dir = new URL("./", import.meta.url);
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".ts") && !x.endsWith(".check.ts"))) {
    for (const [, from] of readFileSync(new URL(f, dir), "utf8").matchAll(/^(?:import|export|\})[^;]*? from "([^"]+)"/gm)) assert.match(from ?? "", /^\.\/[a-z]+\.ts$|^\.\.\/node\/index\.ts$|^\.\.\/profiles\/modes\.ts$|^\.\.\/(cardDetails|eventRows|butlerActivity|deviceRuns|turnOutcomes|gallery|views|automaticPrompts)\/index\.ts$|^\.\.\/(fileReferences\/answered|limitRecovery\/state|chatAside\/said|projects\/pins)\.ts$/, f);
  }
});

test("a mode that a profile decides is known, and a prompt never leaves in another one than was shown", async () => {
  const k = setup({ paired: ["laptop"] }), asked: (string | null)[] = [];
  let shown: string | null = null;
  const going = k.sessions.start({ nodeId: IDS.laptop, project: "/shop", text: "Look at it", async confirm(s) {
    asked.push(see(s).mode.id);
    shown = see(s).mode.key;
    // Someone at the desktop moves the chat to Bypass while the question is on screen.
    await k.app.desktop(IDS.laptop).controls.choose(s.chatId, { permissionMode: "bypassPermissions", confirmed: true });
    return s.send({ place: here(s), shown });
  } });
  await k.clock.pass(3000);
  const made = await going;
  assert.deepEqual(asked, ["default"], "the chat's page names no mode; asked apart, the desktop does");
  assert.ok(made.ok && !made.sent);
  assert.equal(k.prompts(), 0);
  const s = await opened(k, made.chatId, IDS.laptop);
  assert.deepEqual([see(s).mode.id, see(s).draft.text], ["bypassPermissions", "Look at it"]);
  const again = s.send({ place: here(s), shown: see(s).mode.key });
  await k.clock.pass(1000);
  assert.deepEqual([await again, k.prompts()], [true, 1], "seen now, so the next tap sends it");
});

test("a title that its desktop withheld isn't kept on this phone as the chat's name", async () => {
  const k = setup(), got = await k.app.desktop(IDS.studio).createChat({ project: "/notes" });
  assert.ok(got.ok);
  Object.assign(k.world.desktop(IDS.studio)["chats"].get(got.value.id)!.chat, { title: "untitled", title_visible: false });
  await opened(k, got.value.id);
  const kept = [...k.storage.data.values()].join();
  assert.ok(kept.includes(got.value.id), "it is this phone's own");
  assert.doesNotMatch(kept, /untitled|name not shown/);
});

test("the list says what isn't known: a new word for a state, and a message in doubt", async () => {
  const k = setup(), s = await opened(k);
  k.world.lose("request", (r) => /\/api\/(run|send)$/.test(r.path));
  await say(k, s, "Was this heard?");
  const ask = k.world.link.request.bind(k.world.link);
  k.world.link.request = async (r) => {
    const got = await ask(r), status = (got.body as { status?: Record<string, unknown> } | null)?.status;
    if (r.path.endsWith("/running") && status) status[IDS.longChat] = { state: "dreaming" };
    return got;
  };
  const got = await k.sessions.chats(IDS.studio);
  assert.ok(got.ok);
  const row = (id: string) => got.value.chats.find((c) => c.id === id)!;
  assert.deepEqual([row(IDS.longChat).lane, row(IDS.editorChat).lane, row(IDS.shortChat).unsure, row(IDS.editorChat).unsure], [undefined, "idle", true, undefined]);
  assert.equal(row(IDS.mirrorChat).copyOf, "9".repeat(32));
});

test("Ask first picked by hand over a Bypass profile holds for one prompt after another, and every send says so", async () => {
  const k = setup({ paired: ["studio"] }), at = k.app.desktop(IDS.studio), s = await opened(k), id = IDS.shortChat;
  const chats = await at.chats(), row = chats.ok ? chats.value.sessions.find((c) => c.id === id)! : assert.fail();
  assert.ok((await at.controls.chooseProfile(row, { id: "p_free", mode: "bypassPermissions" }, { confirmed: true })).ok);
  assert.ok((await at.controls.choose(id, { permissionMode: "default" })).ok);
  const read = s.recheck({ decided: true });
  assert.equal(see(s).mode.id, null, "not the one from before while it is read");
  await k.clock.pass(500);
  await read;
  for (const text of ["First", "Second"]) {
    assert.equal(see(s).mode.id, "default");
    s.setDraft(text);
    const sent = s.send({ place: here(s), shown: see(s).mode.key });
    await k.clock.pass(6000);
    assert.equal(await sent, true);
  }
  const runs = k.world.traffic.filter((r) => /\/api\/(run|send)$/.test(r.path)).map((r) => r.body as Record<string, unknown>);
  assert.deepEqual(runs.map((b) => [b.prompt, b.pick_once, "profile_id" in b]), [["First", true, false], ["Second", true, false]]);
});

test("a refused send that moved the chat to a profile: the mode is unknown, then the real one, and old words don't count", async () => {
  for (const [nodeId, project] of [[IDS.studio, "/shop"], [IDS.attic, "/backups"]] as const) {
    const k = setup({ paired: ["studio", "attic"] }), at = k.app.desktop(nodeId);
    const made = await at.createChat({ project });
    assert.ok(made.ok);
    await at.controls.choose(made.value.id, { permissionMode: "default" });
    const go = k.sessions.start({ nodeId, project, text: "approve it", confirm: async (s) => { await at.controls.choose(s.chatId, { permissionMode: "default" }); await s.recheck(); return s.send({ place: here(s), shown: see(s).mode.key }); } });
    await k.clock.pass(4000);
    const got = await go;
    assert.ok(got.ok && got.sent);
    const s = await opened(k, got.chatId, nodeId);
    assert.equal(see(s).cards.length, 1);
    s.setDraft("And then this");
    const before = see(s).mode.key;
    // Busy: refused, and yet the chat is on the profile now.
    const profile = nodeId === IDS.studio ? { id: "p_free", mode: "default" } : null;
    if (profile) {
      const refused = await at.send({ chatId: got.chatId, project, prompt: "x", key: "draft-other", profile });
      assert.deepEqual([refused.ok, refused.refetchChat], [false, true]);
    } else assert.ok((await at.controls.choose(got.chatId, { permissionMode: "bypassPermissions", confirmed: true, turn: see(s).turn.id })).ok);
    const old = see(s).cards[0]!.key, read = s.recheck();
    assert.deepEqual([see(s).cards, see(s).mode.id], [[], null], "no card and no mode from before");
    await k.clock.pass(500);
    await read;
    await s.answerPermission(old, "allow");
    assert.equal(k.posts("/respond"), 0, "a tap on the old card answers nothing");
    assert.equal(see(s).mode.id, "bypassPermissions");
    assert.equal(see(s).draft.text, "And then this");
    // Its turn is still at work, so the words would go into that one: a message of its own has no place to go to yet.
    const out = () => [k.prompts(), k.posts("/steer")], none = out(), sent = s.add({ shown: before });
    await k.clock.pass(500);
    assert.deepEqual([await sent, out()], [false, none]);
    assert.match(see(s).notice!.text, /^Not sent: /);
    // The desktop can't be asked: not known, and nothing leaves by itself.
    k.world.lose("request", (r) => r.path.endsWith("session/settings"));
    const blind = s.add({ shown: see(s).mode.key });
    await k.clock.pass(200);
    assert.deepEqual([await blind, out(), see(s).draft.text], [false, none, "And then this"]);
    assert.match(see(s).notice!.text, /permission mode couldn't be read/);
  }
});

test("a failed look at the mode is no yes: nothing leaves until one succeeds, and a chat that is gone never gets it", async () => {
  const k = setup({ paired: ["attic"] }), attic = k.world.desktop(IDS.attic);
  attic.lacks.add("session"); // answers 404, as for a chat that is gone or not ours
  let s!: ChatSession;
  const go = k.sessions.start({ nodeId: IDS.attic, project: "/backups", text: "Say hello", confirm: async (made) => { s = made; return false; } });
  await k.clock.pass(2000);
  await go;
  const send = async () => { const sent = s.send({ place: here(s), shown: see(s).mode.key }); await k.clock.pass(1000); return [await sent, k.prompts()]; };
  assert.deepEqual([see(s).mode.id, see(s).mode.failed], [null, true]);
  assert.equal(sayMode(null, "Attic", see(s).mode).tone, "unread");
  assert.deepEqual(await send(), [false, 0]);
  assert.equal(see(s).draft.text, "Say hello");
  attic.lacks.clear();
  const read = s.recheck();
  await k.clock.pass(500);
  await read;
  assert.equal(see(s).mode.failed, false);
  assert.deepEqual(await send(), [true, 1]);
});

test("another login under the same mode is another choice, for a message, a steer and the queue", async () => {
  const k = setup(), studio = k.world.desktop(IDS.studio), s = await opened(k);
  const profile = { id: "p_same", name: "Same", agent: "claude", account: "", model: "", mode: "auto", effort: "" };
  studio.spec.profiles = [...studio.spec.profiles ?? [], profile];
  assert.ok((await k.app.desktop(IDS.studio).controls.chooseProfile(see(s).chat!, profile)).ok);
  await k.app.desktop(IDS.studio).controls.choose(IDS.shortChat, { permissionMode: "auto" });
  const read = s.recheck();
  await k.clock.pass(500);
  await read;
  /** The login moves at the desktop, under the same profile, mode and model. The first tap is refused, the next one goes. */
  const moved = async (act: () => Promise<boolean>, count: () => number) => {
    const mode = see(s).mode.id, before = count();
    profile.account = `login-${Math.random()}`;
    const no = act();
    await k.clock.pass(500);
    assert.deepEqual([await no, count(), see(s).mode.id], [false, before, mode]);
    assert.match(see(s).notice!.text, /another agent, login or profile/);
    const yes = act();
    await k.clock.pass(500);
    assert.deepEqual([await yes, count()], [true, before + 1]);
  };
  s.setDraft("long");
  await moved(() => s.send({ place: here(s), shown: see(s).mode.key }), () => k.prompts());
  s.setDraft("And the maps");
  await moved(() => s.add({ shown: see(s).mode.key }), () => k.posts("/steer"));
  s.setDraft("Then the photos");
  let put = 0;
  await moved(() => s.queue(async () => { put++; return { state: "queued" }; }, { shown: see(s).mode.key }), () => put);
});

test("another login that the open chat took in by itself is told before anything goes, and once decided here it isn't", async () => {
  const k = setup(), studio = k.world.desktop(IDS.studio), s = await opened(k), at = k.app.desktop(IDS.studio);
  const login = (account: string) => ({ id: `p_${account || 1}`, name: `Login ${account || 1}`, agent: "claude", account, model: "", mode: "default", effort: "" }), one = login(""), two = login("2");
  studio.spec.profiles = [...studio.spec.profiles ?? [], one, two];
  const put = async (p: typeof one) => { const l = await at.chats(); assert.ok(l.ok && (await at.controls.chooseProfile(l.value.sessions.find((c) => c.id === IDS.shortChat)!, p)).ok); };
  const send = async () => { const go = s.send({ place: here(s), shown: see(s).mode.key }); await k.clock.pass(500); return go; };
  await put(one);
  const read = s.recheck({ decided: true });
  await k.clock.pass(500);
  await read;
  await put(two);                                   // at the desktop
  await k.clock.pass(60_000);
  assert.deepEqual([see(s).mode.id, see(s).mode.who?.account], ["default", "2"], "taken in while nobody did anything");
  s.setDraft("Hello");
  assert.deepEqual([await send(), k.prompts(), see(s).draft.text], [false, 0, "Hello"]);
  assert.match(see(s).notice!.text, /another agent, login or profile/);
  assert.deepEqual([await send(), k.prompts()], [true, 1]);
  await k.clock.pass(9000);
  await put(one);                                   // here, after a review
  const again = s.recheck({ decided: true });
  await k.clock.pass(500);
  await again;
  s.setDraft("And on");
  assert.deepEqual([await send(), k.prompts()], [true, 2]);
});

test("at run a desktop doesn't tell the agent: ordinary messages go, and what it does tell is compared", async () => {
  const k = setup({ paired: ["attic"] }), at = k.app.desktop(IDS.attic);
  const go = k.sessions.start({ nodeId: IDS.attic, project: "/backups", text: "Say hello", confirm: (s) => s.send({ place: here(s), shown: see(s).mode.key }) });
  await k.clock.pass(9000);
  const got = await go;
  assert.ok(got.ok && got.sent);
  const s = await opened(k, got.chatId, IDS.attic);
  assert.equal(see(s).mode.who, null);
  const shown = see(s).mode.key;
  await at.controls.choose(got.chatId, { model: "opus" });
  s.setDraft("Again");
  const no = s.send({ place: here(s), shown });
  await k.clock.pass(500);
  assert.deepEqual([await no, k.prompts()], [false, 1]);
  const yes = s.send({ place: here(s), shown: see(s).mode.key });
  await k.clock.pass(500);
  assert.deepEqual([await yes, k.prompts()], [true, 2]);
});

test("the same chat id on two desktops: a yes for one is none for the other", async () => {
  const specs = demoDesktops();
  specs.find((d) => d.id === IDS.laptop)!.chats[0]!.chat.id = IDS.shortChat;
  const k = setup({}, memory(), specs);
  k.world.pairNow(IDS.studio, { network: "lan", level: "admin", kind: "mine" });
  k.world.pairNow(IDS.laptop, { network: "tailscale", level: "admin", kind: "mine" });
  const [a, b] = [await opened(k), await opened(k, IDS.shortChat, IDS.laptop)];
  for (const s of [a, b]) {
    const other = s === a ? b : a;
    s.setDraft(`For ${s.nodeId}`);
    const no = s.send({ place: here(s), shown: see(other).mode.key });
    await k.clock.pass(500);
    assert.deepEqual([await no, k.prompts(), see(other).draft.text.includes(s.nodeId)], [false, 0, false]);
  }
});

test("a draft is there again after the app was killed, in its own desktop's chat only, and goes with an unpaired desktop", async () => {
  const specs = demoDesktops();
  specs.find((d) => d.id === IDS.laptop)!.chats[0]!.chat.id = IDS.shortChat;
  const k = setup({}, memory(), specs);
  k.world.pairNow(IDS.studio, { network: "lan", level: "admin", kind: "mine" });
  k.world.pairNow(IDS.laptop, { network: "tailscale", level: "admin", kind: "mine" });
  const at = async (id: string) => opened(k, IDS.shortChat, id), [a, b] = [await at(IDS.studio), await at(IDS.laptop)];
  a.setDraft("held words"); // no flush, no farewell: what a kill leaves is what each letter stored
  b.setDraft("other words");
  await k.clock.pass(0);
  const key = see(a).draft.key;
  // Who fills a draft from elsewhere: other words are another prompt, the same words the same one.
  a.setDraft("held words");
  assert.equal(see(a).draft.key, key);
  k.sessions = k.start();
  const [a2, b2] = [await at(IDS.studio), await at(IDS.laptop)];
  assert.deepEqual([see(a2).draft, see(b2).draft.text], [{ text: "held words", key }, "other words"]);
  a2.setDraft("new words");
  assert.notEqual(see(a2).draft.key, key);
  await k.sessions.forget(IDS.studio);
  const [a3, b3] = [await at(IDS.studio), await at(IDS.laptop)];
  assert.deepEqual([see(a3).draft.text, see(b3).draft.text, k.prompts()], ["", "other words", 0]);
});

test("a chat from an editor has no known mode until one is picked by hand", async () => {
  const specs = demoDesktops();
  specs[0]!.chats.find((c) => c.chat.id === IDS.editorChat)!.chat.permission_mode = null;
  const k = setup({}, memory(), specs);
  k.world.pairNow(IDS.studio, { network: "lan", level: "admin", kind: "mine" });
  const s = await opened(k, IDS.editorChat), { mode } = see(s);
  // The settings route says "auto" here, and the first message would run it in Bypass (runner._adopt_native).
  assert.deepEqual([mode.id, mode.editor, sayMode(mode.id, "Studio", mode).tone], [null, true, "unknown"]);
  assert.match(sayMode(mode.id, "Studio", mode).text, /usually Bypass/);
  await k.app.desktop(IDS.studio).controls.choose(IDS.editorChat, { permissionMode: "default" });
  const read = s.recheck();
  await k.clock.pass(500);
  await read;
  assert.equal(see(s).mode.id, "default");
});

test("an editor's chat takes the desktop's own mode with its first message, over its project's profile, and says so after", async () => {
  const specs = demoDesktops(), spec = specs[0]!;
  spec.chats.find((c) => c.chat.id === IDS.editorChat)!.chat.permission_mode = null;
  spec.projectDefaults = { "/labs/weather": "p_careful" };
  const k = setup({}, memory(), specs);
  k.world.pairNow(IDS.studio, { network: "lan", level: "admin", kind: "mine" });
  const s = await opened(k, IDS.editorChat);
  s.setDraft("Turn it round");
  const sent = s.send({ place: here(s), shown: see(s).mode.key });
  await k.clock.pass(3000);
  assert.equal(await sent, true);
  const { mode, chat } = see(s);
  assert.deepEqual([mode.id, mode.editor, mode.who?.profile, chat?.origin], ["bypassPermissions", false, "p_careful", "bridge"]);
});

test("a chat the list leaves out is still known by its own profile, or not sent to", async () => {
  const k = setup(), d = k.app.desktop(IDS.studio), { chats } = d;
  d.chats = async (p) => { const got = await chats(p); return got.ok ? { ok: true, value: { ...got.value, sessions: got.value.sessions.filter((c) => c.id !== IDS.shortChat) } } : got; };
  const s = await opened(k), { mode } = see(s);
  assert.deepEqual([mode.who?.agent, mode.failed], ["claude", false]);
  s.setDraft("Hello");
  const sent = s.send({ place: here(s), shown: mode.key });
  await k.clock.pass(1000);
  assert.equal(await sent, true);
  const { profiles } = d.controls;
  d.controls.profiles = async () => ({ ok: false, problem: { kind: "desktop", message: "no" } });
  k.world.desktop(IDS.studio)["chats"].get(IDS.shortChat)!.chat.profile_id = "p_other";
  void s.recheck();
  await k.clock.pass(1000);
  assert.equal(see(s).mode.failed, true, "a profile nobody can read says nothing");
  d.controls.profiles = profiles;
});

test("only an answer of a turn that ended well can be asked about, until its row says otherwise", async () => {
  const specs = demoDesktops(); specs.find((d) => d.id === IDS.studio)!.chats.push(...asideChats(Date.UTC(2026, 11, 25, 9) / 1000));
  const k = setup({}, memory(), specs); k.world.pairNow(IDS.studio, { network: "both", level: "admin", kind: "mine" });
  const d = new MockAside(k.world.desktop(IDS.studio)), s = await opened(k, ASIDE.chat);
  const said = () => see(s).rows.flatMap((r) => (r.k === "text" && r.said ? [r.said] : []));
  assert.deepEqual(said(), [{ turn: ASIDE.good, from: 0, to: 1 }, { turn: ASIDE.last, from: 8, to: 9 }]);
  // No new event comes with it: only the row changes.
  d.turns.set(ASIDE.good, { outcome: "" });
  void s.open();
  await k.clock.pass(1000);
  assert.deepEqual(said().map((x) => x.turn), [ASIDE.last]);
});
