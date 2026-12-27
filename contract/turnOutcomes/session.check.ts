/** The ends inside the chat engine, over the mock desktops. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { addSendTargets, placeOn } from "../../contract/projects/sendMock.ts";
import { createMockWorld, demoDesktops, IDS } from "../mock/index.ts";
import { createMystical, type NodeLink } from "../../shared/node/index.ts";
import { createSessions, type ChatSession, type KeyValue, type Row } from "../../shared/sessions/index.ts";
import { contrast, THEMES, themeOf } from "../../shared/themes/index.ts";
import { endingContext, sayEnding, WITHHELD } from "../../shared/turnOutcomes/index.ts";
import { readMessage } from "../../mobile/src/controls/search.ts";
import { ENDING_CHATS, withEndings } from "./mock.ts";

const breathe = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); };
function setup(grant: "run" | "work" | "admin" = "admin", spoil?: (path: string, body: { turns?: { status: string; outcome?: unknown }[] }) => void) {
  let t = Date.UTC(2026, 11, 25, 9), waiting: { at: number; go(): void }[] = [];
  const clock = { now: () => t, sleep: (ms: number) => new Promise<void>((go) => { waiting.push({ at: t + ms, go }); }) };
  const pass = async (ms: number) => {
    await breathe();
    for (const end = t + ms; t < end;) { t = Math.min(end, t + 500); const due = waiting.filter((w) => w.at <= t); waiting = waiting.filter((w) => w.at > t); for (const w of due) w.go(); await breathe(); }
  };
  const specs = withEndings(demoDesktops()), twin = structuredClone(specs.find((d) => d.id === IDS.studio)!.chats.find((c) => c.chat.id === ENDING_CHATS.signIn)!);
  Object.assign(twin.turns[0]!, { status: "done", outcome: null });
  twin.events = [];
  specs.find((d) => d.id === IDS.laptop)!.chats.push(twin);         // the same chat and turn ids on another desktop
  const world = createMockWorld(specs, { clock, latencyMs: 0 });
  addSendTargets(world);
  world.pairNow(IDS.studio, { kind: "mine", level: grant, network: "both" } as never);
  world.pairNow(IDS.laptop, { kind: "mine", level: "work", network: "both" } as never);
  const ask = world.link.request.bind(world.link);
  world.link.request = (async (r) => { const got = structuredClone(await ask(r)); spoil?.(r.path, (got.body ?? {}) as never); return got; }) as NodeLink["request"];
  const data = new Map<string, string>();
  const storage: KeyValue = { getItem: async (k) => data.get(k) ?? null, setItem: async (k, v) => { data.set(k, v); }, removeItem: async (k) => { data.delete(k); }, getAllKeys: async () => [...data.keys()] };
  let n = 0;
  const sessions = createSessions({ app: createMystical(world), storage, clock, newKey: () => `draft-${String(++n).padStart(4, "0")}` });
  const open = async (chat: string, node: string = IDS.studio) => { const s = await sessions.session(node, chat); await pass(1000); return s; };
  return { world, sessions, pass, open, data };
}
const rows = (s: ChatSession): readonly Row[] => s.getSnapshot().rows;
const ends = (s: ChatSession) => rows(s).flatMap((r) => (r.k === "end" ? [r.ending] : []));
const says = (s: ChatSession) => { const e = ends(s).at(-1); return e ? sayEnding(e, endingContext(s.getSnapshot(), "Studio")) : null; };
const clean = (s: ChatSession) => assert.doesNotMatch(JSON.stringify(rows(s).filter((r) => r.k === "end" || r.k === "note" || r.k === "text")), /PRIVATE/);

test("a history: every end is said once, in its turn, and no error's words are", async () => {
  const k = setup(), s = await k.open(ENDING_CHATS.every);
  while (s.getSnapshot().older === "more") { void s.loadOlder(); await k.pass(1000); }
  assert.deepEqual(ends(s).map((e) => e.cause), ["timeout", "auth", "credits", "overloaded", "context", "outdated", "silent", "failed", "interrupted", "stopped", "agent_login", "delivered", "empty", "restarted", "stopped", "limit"]);
  assert.ok(rows(s).some((r) => r.k === "text" && r.text === "Here is the whole list of rules."), "the answer of a turn that failed after it");
  assert.equal(ends(s).find((e) => e.cause === "restarted")?.after, "carried");
  assert.equal(rows(s).filter((r) => r.k === "note" && r.tone === "bad").length, 0);
  assert.equal(new Set(rows(s).map((r) => r.key)).size, rows(s).length);
  clean(s);
  const odd = await k.open(ENDING_CHATS.odd);
  assert.deepEqual(ends(odd).map((e) => e.cause), ["newer", "mixed", "unsaid", "unsaid", "unsaid", "unseen", "newer", "delivered", "delivered", "overloaded"]);
  clean(odd);
});

test("a found message: shown where its turn ended well or its result is marked as good, else a fixed line", async () => {
  const k = setup(), client = createMystical(k.world).desktop(IDS.studio);
  let shown = 0, not = 0;
  for (const id of [ENDING_CHATS.every, ENDING_CHATS.odd]) {
    const page = await client.chat(id);
    assert.ok(page.ok);
    for (const e of page.value.events.filter((x) => x.type === "text" || x.type === "result")) {
      const turn = page.value.turns.find((t) => t.id === e.turn_id) as { status: string; outcome?: unknown }, x = e as { text?: string; result?: string; is_error?: boolean };
      const got = await readMessage(client, { nodeId: IDS.studio, project: "/shop", chatId: id, turnId: e.turn_id, seq: e.seq }), hit = got.ok ? got.value.parts.find((p) => p.hit) : undefined;
      const may = (turn.status === "done" && !turn.outcome) || x.is_error === false;
      assert.equal(hit?.text, may ? x.text ?? x.result : WITHHELD);
      assert.doesNotMatch(JSON.stringify(got), /PRIVATE/);
      if (may) shown++; else not++;
    }
  }
  assert.ok(shown >= 3 && not > 10, `${shown} ${not}`);
});

test("live: a failure is told when it is over, a late reason takes its place, and a new turn ends the advice", async () => {
  let reason = false;
  const k = setup("admin", (path, b) => { if (reason && /sessions\/[0-9a-f]{32}/.test(path)) for (const t of b.turns ?? []) if (t.status === "error") t.outcome = { code: "timeout", detail: "PRIVATE" }; });
  const s = await k.open(ENDING_CHATS.signIn), old = ends(s)[0];
  assert.equal(old?.cause, "auth");
  s.setDraft("broken build");
  void s.send({ place: placeOn(s) });
  await k.pass(2000);
  assert.equal(s.getSnapshot().turn.state, "live");
  assert.deepEqual(ends(s).map((e) => [e.cause, e.after]), [["auth", "turn"]]);
  await k.pass(6000);
  assert.deepEqual(ends(s).map((e) => [e.cause, e.background]), [["auth", 0], ["unsaid", 1]]);
  clean(s);
  const kept = rows(s)[0];
  reason = true;
  await s.open();
  await k.pass(1000);
  assert.equal(ends(s).at(-1)?.cause, "timeout", "no new event came, only the row changed");
  assert.equal(rows(s)[0], kept, "other rows aren't drawn again");
  await k.sessions.suspend();
  assert.match(says(s)?.next ?? "", /isn't connected/);
  k.sessions.resume();
  await k.pass(2000);
  assert.match(says(s)?.next ?? "", /send a message/);
  assert.doesNotMatch([...k.data.values()].join(), /timeout|unsaid/, "nothing of it is stored");
});

test("a stop is no failure", async () => {
  const k = setup(), s = await k.open(ENDING_CHATS.phone);
  assert.doesNotMatch(says(s)?.next ?? "", /by itself/);
  s.setDraft("long read");
  void s.send({ place: placeOn(s) });
  await k.pass(3000);
  void s.stop();
  await k.pass(4000);
  assert.deepEqual([ends(s).at(-1)?.cause, says(s)?.tone], ["stopped", "quiet"]);
  assert.equal(rows(s).filter((r) => r.k === "note" && /stopped/.test(r.text)).length, 0, "said once");
});

test("the same ids on another desktop, and access that is taken away", async () => {
  const k = setup(), one = await k.open(ENDING_CHATS.signIn), two = await k.open(ENDING_CHATS.signIn, IDS.laptop);
  assert.deepEqual([ends(one).length, ends(two).length], [1, 0]);
  k.world.pairNow(IDS.studio, { kind: "mine", level: "run", network: "both" } as never);
  void one.open();
  await k.pass(9000);
  assert.deepEqual([one.getSnapshot().access, rows(one).length], ["none", 0]);
});

test("at \"run\" only the events tell", async () => {
  const k = setup("run"), got = k.sessions.start({ nodeId: IDS.studio, project: "/shop", text: "broken build", confirm: async (s) => s.send({ place: placeOn(s) }) });
  await k.pass(9000);
  const made = await got;
  assert.ok(made.ok && made.sent);
  const s = await k.open(made.chatId);
  assert.deepEqual(ends(s).map((e) => [e.cause, e.basis]), [["unsaid", "none"]]);
  assert.doesNotMatch(says(s)?.next ?? "", /by itself/);
  clean(s);
});

test("the words can be read in every theme, and the edge be seen", () => {
  for (const { key } of THEMES) for (const [t, least] of [["txm", 4.5], ["txb", 4.5], ["err", 3], ["warn", 3]] as const) { const { c } = themeOf(key); assert.ok(contrast(c[t], c.panel2) >= least, `${key} ${t} ${contrast(c[t], c.panel2).toFixed(2)}`); }
});
