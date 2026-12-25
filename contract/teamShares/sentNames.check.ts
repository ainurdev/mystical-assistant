/* node --import ./shared/themes/extless.mjs --test contract/teamShares/sentNames.check.ts
   What "You sent" calls a chat. The title it went under can be the first words of a job's prompt, so it is shown only for a
   chat that is an ordinary one in that very desktop's list, by its thread. Everything here is invented and nobody is reached. */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { createDesktops } from "../../mobile/src/data/desktops.ts";
import { accessAt } from "../../mobile/src/shell/latest.ts";
import { createMystical, type NodeLink } from "../../shared/node/index.ts";
import { createTeamShares, nameSent, sentOf, threadOf, type ListedChat, type Room } from "../../shared/teamShares/index.ts";
import { themeOf } from "../../shared/themes/index.ts";
import type { MockChat } from "../mock/desktop.ts";
import { createDemoWorld, IDS } from "../mock/index.ts";
import { createAppHarness, twinWorld } from "../navigation/app.ts";
import { JOBS } from "../rivendellJobs/mock.ts";
import { createFabric } from "../screenRecovery/fabric.ts";
import { addShares, JOB_PROMPT, PEOPLE, THREADS } from "./mock.ts";

const S = IDS.studio, L = IDS.laptop, C = IDS.shortChat, NAME = "Invented lighthouse job", OWN = "Tidy the reading list";
const tick = () => new Promise((ok) => setTimeout(ok, 5));
const labels = (r: Room) => { const sent = r.list!.value.sent, names = nameSent(sent, r.sources, "Studio"); return Object.fromEntries(sent.map((s) => [s.id, names.get(s)!.label])); };
const at = (machine: string, id: string, title: string, plugin?: string): ListedChat => ({ machine, id, title, ...(plugin ? { plugin } : {}) });
const BOTH = [{ id: S, state: "online", via: "lan" }, { id: L, state: "online", via: "lan" }];

function start(wrap: (l: NodeLink) => NodeLink = (l) => l) {
  const world = createDemoWorld({ latencyMs: 0 }), team = addShares(world), shares = createTeamShares({ link: wrap(world.link) });
  world.desktop(L).setLevel("admin");
  return { world, team, shares, sync: (chats?: ListedChat[], level: "admin" | "work" = "admin") => shares.sync(BOTH, () => level, chats) };
}

test("the thread is the desktop's own hash of the chat's id", async () => {
  // hashlib.sha256(b"team-thread:x").hexdigest()[:16], as team._thread_hash has it.
  assert.deepEqual([await threadOf("x"), await threadOf(C), await threadOf(JOBS.sent)], ["f2ba86ab6e195b27", THREADS.own, THREADS.job]);
});

test("only an ordinary chat's title is shown; a job has the lists' name, and the rest what is sure", async () => {
  const { shares, sync, world } = start();
  sync(); await shares.read(S);
  const bare = labels(shares.room(S)!);
  // Nothing said what is listed: no chat's title at all, and rows that read alike are told apart.
  assert.deepEqual(bare, { "q-000000000001": "A chat (id ends in 0001)", "q-000000000002": "A chat (id ends in 0002)", "o-2": "A chat (id is o-2)", "o-3": "A chat (id is o-3)", "o-4": "A chat in shop", "p-1": "basket.png" });
  const n = world.traffic.length;
  // Another title there now doesn't rename what went, and a chat with the very title of a sent one says nothing.
  sync([at(S, C, "Another name by now"), at(S, JOBS.sent, NAME, "Rivendell jobs"), at(S, "f".repeat(32), "Labels for the shelf")]); await tick();
  assert.deepEqual(labels(shares.room(S)!), { ...bare, "q-000000000001": "A chat (id ends in 0001)", "o-2": OWN, "o-3": "A chat (id is o-3)", "o-4": NAME });
  assert.equal(world.traffic.length, n, "it asks for nothing");
  // Filed as a job since: the title goes at once.
  sync([at(S, C, "Review", "Rivendell jobs")]);
  assert.deepEqual([labels(shares.room(S)!)["o-2"], labels(shares.room(S)!)["o-4"]], ["Review", "A chat in shop"]);
  const sent = shares.room(S)!.list!.value.sent;
  for (const [s, x] of nameSent(sent, shares.room(S)!.sources, "Studio")) { assert.ok(!JSON.stringify(x).includes(JOB_PROMPT)); assert.equal(x.facts.branch, null); assert.ok(x.why, s.id); }
  assert.equal(sentOf(shares.room(S)!.list, THREADS.own).length, 1, "a review still finds what went");
});

test("one chat id on two desktops: each list speaks for its own shares only", async () => {
  const { shares, sync, team } = start();
  team.get(L)!.outbox = structuredClone(team.get(S)!.outbox);
  sync([at(L, C, "x"), at(S, C, NAME, "Rivendell jobs")]); await shares.read(S); await shares.read(L);
  assert.deepEqual([labels(shares.room(S)!)["o-2"], labels(shares.room(L)!)["o-2"]], [NAME, OWN]);
  sync([at(S, C, NAME, "Rivendell jobs")]);
  assert.equal(labels(shares.room(L)!)["o-2"], "A chat (id is o-2)", "Studio's list says nothing of Laptop's");
});

test("two rows of one id keep their own names, and a late match lands only on what is still there", async () => {
  const { shares, sync, team } = start(), box = team.get(S)!.outbox, own = box.find((o) => o.id === "o-2")!;
  box.push({ ...own, title: JOB_PROMPT, to: PEOPLE.otherSam, meta: { thread: "1".repeat(16) } });
  sync([at(S, C, OWN)]); await shares.read(S);
  const names = [...nameSent(shares.room(S)!.list!.value.sent, shares.room(S)!.sources, "Studio")].filter(([s]) => s.id === "o-2").map(([, x]) => x.label);
  assert.equal(names[0], OWN); assert.ok(!names[1]!.includes(JOB_PROMPT));
  sync([at(S, C, OWN), at(S, JOBS.sent, NAME, "Rivendell jobs")]); sync([], "work"); await tick();
  assert.deepEqual([shares.room(S)!.list, shares.room(S)!.sources.size], [null, 0]);
  sync(); await shares.read(S);
  assert.equal(shares.room(S)!.sources.size, 0, "what was listed before doesn't come back by itself");
});

/** All that is drawn or read out. */
const said = (x: { nodes(): { props: Record<string, unknown> }[]; texts(): string[] }) => [...x.texts(), ...x.nodes().flatMap((n) => ["accessibilityLabel", "accessibilityHint", "accessibilityValue"].map((k) => n.props[k]))].filter(Boolean).map((s) => (typeof s === "string" ? s : JSON.stringify(s)));

test("in the app as it is wired now: no sent title is drawn or read out, the warning comes first, and lost access takes the page's rows", async (t: TestContext) => {
  const world = twinWorld(), chat = (world.desktop(S)["chats"] as Map<string, MockChat>).get(C)!.chat;
  Object.assign(chat, { title: JOB_PROMPT, origin: "rivendell:team", device: null, team: null, job: { kind: "review", title: NAME, request: "r1", instance: "11111111", outcome: "completed" } });
  const studio = addShares(world).get(S)!, x = createAppHarness(world); t.after(() => x.end());
  studio.shares.delete("s-back");                                                 // a received one that names your own chat: not this list's
  const clean = (when: string) => assert.deepEqual(said(x).filter((s) => s.includes(JOB_PROMPT) || s.includes("Labels for the shelf")), [], when);
  await x.draw(); await x.until(() => x.has("Settings"), "the sidebar"); await x.tap("Settings"); await x.until(() => x.has(/^Team shares on Studio/), "the settings");
  await x.tap(/^Team shares on Studio/); await x.until(() => x.has("Read team shares"), "the page");
  assert.equal(studio.asked.length, 0); assert.ok(said(x).some((s) => /delete its copies of received shares that have run out/.test(s)));
  await x.tap("Read team shares"); await x.until(() => x.sees("You sent"), "the list"); clean("the list");
  assert.ok(x.has(/^Opened .*, A chat \(id is o-2\), Chat to Alex Kim, sent .*, 1 turn$/)); assert.ok(x.has(/^Not sent, A chat \(id ends in 0002\)/)); assert.ok(x.has(/basket\.png, Picture to Alex Kim/));
  for (const [row, why] of [[/A chat in shop, Chat to Sam Lee/, /can't tell which chat of Studio this is/], [/A chat \(id ends in 0001\)/, /can't tell which chat/], [/basket\.png/, /This is the file's name/]] as const) {
    await x.tap(row); await x.until(() => said(x).some((s) => why.test(s)), String(why)); clean(String(row)); await x.tap("Back"); await x.until(() => x.sees("You sent") && x.has("Read again"), "the list again");
  }
  assert.deepEqual([studio.asked.length, studio.writes.length], [1, 0]);
  await x.tap(/A chat in shop, Chat to Sam Lee/); world.desktop(S).setLevel("work"); await x.refresh(); await x.until(() => !x.sees("A chat in shop"), "its rows gone"); clean("without access");
});

test("wired with the app's own lists: the page shows a job's name and an ordinary chat's title", async () => {
  const world = twinWorld(), chats = world.desktop(S)["chats"] as Map<string, MockChat>;
  const job = structuredClone(chats.get(C)!); Object.assign(job.chat, { id: JOBS.sent, title: JOB_PROMPT, origin: "rivendell:team", device: null, team: null, job: { kind: "review", title: NAME, request: "r1", instance: "11111111", outcome: "completed" } }); chats.set(JOBS.sent, job);
  addShares(world);
  const kept = new Map<string, string>(), storage = { getItem: async (k: string) => kept.get(k) ?? null, setItem: async (k: string, v: string) => void kept.set(k, v), removeItem: async (k: string) => void kept.delete(k), getAllKeys: async () => [...kept.keys()] };
  const desktops = createDesktops(createMystical({ link: world.link, pairing: world.pairing }), storage, { link: world.link }), shares = createTeamShares({ link: world.link });
  desktops.subscribe(() => shares.sync(desktops.data().machines, (id) => { const may = accessAt(desktops, id); return may === "unknown" ? null : may; }, desktops.data().chats));
  await desktops.refresh(); await shares.read(S);
  const x = createFabric(false), h = x.React.createElement, off = { remove() {} };
  Object.assign(x.reactNative, { Modal: x.reactNative["View"], StyleSheet: { create: (s: object) => s, flatten: (s: object) => s, hairlineWidth: 1, absoluteFill: {} }, useWindowDimensions: () => ({ width: 320, height: 640, scale: 2, fontScale: 2 }),
    AccessibilityInfo: { sendAccessibilityEvent() {}, isReduceMotionEnabled: async () => true, addEventListener: () => off } });
  const svg = (name: string) => (p: object) => h(name, p);
  Object.assign(x.modules, { "react-native-safe-area-context": { useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) },
    "react-native-svg": { __esModule: true, default: svg("Svg"), ...Object.fromEntries(["Path", "Rect", "Circle", "Line", "Ellipse", "Polygon", "Polyline", "G", "Defs", "LinearGradient", "Stop"].map((k) => [k, svg(k)])) } });
  const { LookProvider } = x.use<{ LookProvider: unknown }>("../../mobile/src/sidebar/look.tsx"), { TeamSharesPage } = x.use<{ TeamSharesPage: unknown }>("../../mobile/src/teamShares/TeamSharesPage.tsx");
  await x.show(h(LookProvider, { theme: themeOf("aqua") }, h(TeamSharesPage, { shares, nodeId: S, desktop: "Studio", open: true, onClose() {} })));
  const row = (label: RegExp) => x.nodes().find((n) => typeof n.props["onPress"] === "function" && label.test(String(n.props["accessibilityLabel"])))!;
  assert.ok(row(new RegExp(`^Opened .*, ${OWN}, Chat to Alex Kim`))); assert.ok(row(new RegExp(`^Delivered .*, ${NAME}, Chat to Sam Lee`)));
  await x.press(String(row(new RegExp(NAME)).props["accessibilityLabel"]));
  assert.ok(said(x).some((s) => /what this phone calls the job's chat now/.test(s)));
  assert.ok(!said(x).some((s) => s.includes(JOB_PROMPT)));
  world.desktop(S).setLevel("work"); await desktops.refresh(); await x.settle();
  assert.ok(!said(x).some((s) => s.includes(NAME) || s.includes(OWN)), "nothing of it stays");
  await x.show(null); await desktops.sessions.suspend();
});
