/* node --import ./shared/themes/extless.mjs --test contract/teamShares/sentNames.check.ts
   What "You sent" calls a chat, and what one of yours is called when it comes back. The title it went under can be the first words of a job's prompt, so it is shown only for a
   chat that is an ordinary one in that very desktop's list, by its thread. Everything here is invented and nobody is reached. */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { createDesktops } from "../../mobile/src/data/desktops.ts";
import { accessAt } from "../../mobile/src/shell/latest.ts";
import { createMystical, type NodeLink } from "../../shared/node/index.ts";
import { createTeamShares, nameComing, nameGot, nameSent, sayRelation, sentOf, threadOf, type ListedChat, type Room } from "../../shared/teamShares/index.ts";
import { themeOf } from "../../shared/themes/index.ts";
import type { MockChat } from "../mock/desktop.ts";
import { createDemoWorld, IDS } from "../mock/index.ts";
import { createAppHarness, twinWorld } from "../navigation/app.ts";
import { JOBS } from "../rivendellJobs/mock.ts";
import { createFabric } from "../screenRecovery/fabric.ts";
import { readOverview } from "../../shared/teamShares/wire.ts";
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

const came = (r: Room, id: string) => { const row = r.list!.value.inbox.find((x) => x.id === id)!, name = nameGot(r.list!.value, r, "Studio").get(row)!; return { label: name.label, relation: sayRelation(row, "Studio", name.own) ?? "", branch: name.facts.branch }; };

test("a chat of yours that came back: a job's name, an ordinary title only by the desktop's own record of that very chat", async () => {
  const { shares, sync, team } = start(), studio = team.get(S)!, back = studio.shares.get("s-back")!, now = (id = "s-back") => came(shares.room(S)!, id);
  const read = async (more: object) => { studio.shares.set("s-back", { ...back, title: JOB_PROMPT, yours: { id: C, title: JOB_PROMPT }, ...more }); await shares.read(S); };
  sync(); await read({});
  assert.deepEqual(now(), { label: "A chat of yours in shop (id ends in back)", relation: "Your own chat came back. You have a chat of it on Studio, whose title isn't shown here. It has 1 new turn.", branch: null });
  assert.deepEqual([came(shares.room(S)!, "s-kiln").label, came(shares.room(S)!, "s-kiln").branch], ["Kiln door, second firing", "main"], "a teammate's own keeps its title");
  sync([at(S, C, OWN)]); await read({ title: OWN, yours: { id: C, title: "Another name by now" } });
  assert.equal(now().label, OWN); assert.match(now().relation, /as “Another name by now”/); assert.equal(now().branch, "main");
  // Continued here since: the desktop names that chat, which has the title that came back.
  sync([at(S, C, OWN), at(S, "e".repeat(32), JOB_PROMPT)]); await read({ yours: { id: "e".repeat(32), title: JOB_PROMPT } });
  assert.equal(now().label, "A chat of yours in shop (id ends in back)"); assert.ok(!now().relation.includes(JOB_PROMPT));
  // A job, also when it comes as an update, when it was continued, and when the desktop has no chat of it any more.
  sync([at(S, C, NAME, "Rivendell jobs"), at(S, "e".repeat(32), JOB_PROMPT)]);
  for (const more of [{}, { relation: "update", version: 2 }, { relation: "update", yours: { id: "e".repeat(32), title: JOB_PROMPT } }, { yours: undefined }] as const) { await read(more); assert.equal(now().label, NAME); assert.ok(!JSON.stringify(now()).includes(JOB_PROMPT)); assert.equal(now().branch, null); }
  await read({}); assert.match(now().relation, /You have it on Studio, and this phone calls it “Invented lighthouse job”/);
  // Not listed any more, and back as an update: that it was sent from here, or that its chat began it, still says whose it is.
  sync(); await read({ relation: "update" }); assert.match(now().label, /^A chat of yours/);
  // Paired anew, so nothing read before counts.
  const anew = () => { shares.allow(S, null); sync(); }; studio.outbox = [];
  anew(); await read({ relation: "update" }); assert.match(now().label, /^A chat of yours/, "by the id of its chat");
  await read({ relation: "update", yours: { id: "odd id", title: JOB_PROMPT } }); assert.match(now().label, /^A chat of yours/, "an id that can't be read is none");
  // Said to be yours once: a list without Rivendell doesn't take that back.
  const later = { relation: "update", version: 2, yours: { id: "e".repeat(32), title: JOB_PROMPT } } as const;
  anew(); studio.outbox = [{ id: "o-9", kind: "session", title: JOB_PROMPT, note: null, meta: { thread: THREADS.own }, to: PEOPLE.sam, sentAt: null }]; await read(later); assert.match(now().label, /^A chat of yours/);
  studio.cutOff = true; await read(later); assert.match(now().label, /^A chat of yours/); studio.cutOff = false;
  // The known gap: nothing at all tells this one from a teammate's update to a chat you continued, which keeps its title.
  studio.outbox = []; anew(); await read(later); assert.equal(now().label, JOB_PROMPT);
  sync([at(S, C, NAME, "Rivendell jobs")]); await tick(); assert.equal(now().label, NAME, "the app's list tells it");
});

test("a returned chat goes by its own desktop's list only, and lost access or a new pairing leaves no name", async () => {
  const { shares, sync, team } = start(), back = { ...team.get(S)!.shares.get("s-back")!, title: JOB_PROMPT, yours: { id: C, title: JOB_PROMPT } };
  team.get(S)!.shares.set("s-back", back); team.get(L)!.shares.set("s-back", back);
  sync([at(L, C, OWN), at(S, C, NAME, "Rivendell jobs")]); await shares.read(S);
  assert.equal(came(shares.room(S)!, "s-back").label, NAME);
  sync([at(S, C, NAME, "Rivendell jobs")]); await shares.read(L);
  assert.equal(came(shares.room(L)!, "s-back").label, "A chat of yours in shop");
  sync([], "work"); await tick(); assert.deepEqual([shares.room(S)!.list, shares.room(S)!.sources.size, shares.room(S)!.roots.size], [null, 0, 0]);
  shares.allow(S, null); assert.equal(shares.room(S), null);
  sync(); await shares.read(S); assert.match(came(shares.room(S)!, "s-back").label, /^A chat of yours/);
});

test("what is on its way has no title, and a received picture or file goes by its file", async () => {
  const { shares, sync } = start(); sync([at(S, JOBS.sent, NAME, "Rivendell jobs")]); await shares.read(S);
  const room = shares.room(S)!, { coming, inbox } = room.list!.value, names = nameGot(room.list!.value, room, "Studio");
  assert.deepEqual(nameComing(coming), ["A share on its way (id ends in next)", "A share on its way (id ends in ob-2)"]); assert.equal(nameComing(coming.slice(0, 1))[0], "A share on its way");
  assert.ok(!JSON.stringify(coming).includes(JOB_PROMPT) && !("title" in coming[0]!));
  const files = inbox.filter((r) => r.kind !== "session").map((r) => names.get(r)!);
  assert.deepEqual(files.map((x) => [x.label, x.why === null]), [["curve.png", false], ["totals.png", false], ["setup.sh", true]]);
  assert.ok(!JSON.stringify([...names.values()]).includes(JOB_PROMPT));
});

test("a picture goes by the last part of its file's name, and by its chat's title never", () => {
  const box = (meta: object) => { const o = readOverview({ inbox: [], roster: [], outbox: [{ id: "p", kind: "picture", title: JOB_PROMPT, to: PEOPLE.sam, meta }] })!; return nameSent(o.sent, new Map(), "Studio").get(o.sent[0]!)!.label; };
  assert.deepEqual([{ name: "a.png" }, { name: "/home/you/private/a.png" }, { name: "C:\\you\\a.png" }, { name: "you/" }, {}].map(box), ["a.png", "a.png", "a.png", "A picture", "A picture"]);
});

/** All that is drawn or read out. */
const said = (x: { nodes(): { props: Record<string, unknown> }[]; texts(): string[] }) => [...x.texts(), ...x.nodes().flatMap((n) => ["accessibilityLabel", "accessibilityHint", "accessibilityValue"].map((k) => n.props[k]))].filter(Boolean).map((s) => (typeof s === "string" ? s : JSON.stringify(s)));

test("in the app itself, with its own lists: a job goes by its name, what no list tells by none, no title under which either went is drawn or read out, the warning comes first, and lost access takes the page's rows", async (t: TestContext) => {
  const world = twinWorld(), chat = (world.desktop(S)["chats"] as Map<string, MockChat>).get(C)!.chat;
  Object.assign(chat, { title: JOB_PROMPT, origin: "rivendell:team", device: null, team: null, job: { kind: "review", title: NAME, request: "r1", instance: "11111111", outcome: "completed" } });
  const studio = addShares(world).get(S)!, x = createAppHarness(world); t.after(() => x.end());
  const clean = (when: string) => assert.deepEqual(said(x).filter((s) => s.includes(JOB_PROMPT) || s.includes("Labels for the shelf")), [], when);
  await x.draw(); await x.until(() => x.has("Settings"), "the sidebar"); await x.tap("Settings"); await x.until(() => x.has(/^Team shares on Studio/), "the settings");
  await x.tap(/^Team shares on Studio/); await x.until(() => x.has("Read team shares"), "the page");
  assert.equal(studio.asked.length, 0); assert.ok(said(x).some((s) => /delete its copies of received shares that have run out/.test(s)));
  await x.tap("Read team shares"); await x.until(() => x.sees("You sent"), "the list"); clean("the list");
  assert.ok(x.has(/^Opened .*, Invented lighthouse job, Chat to Alex Kim, sent .*, 1 turn$/), "the chat this desktop lists"); assert.ok(x.has(/^Not sent, A chat \(id ends in 0002\)/)); assert.ok(x.has(/basket\.png, Picture to Alex Kim/));
  for (const [row, why] of [[/A chat in shop, Chat to Sam Lee/, /can't tell which chat of Studio this is/], [/A chat \(id ends in 0001\)/, /can't tell which chat/], [/basket\.png/, /This is the file's name/]] as const) {
    await x.tap(row); await x.until(() => said(x).some((s) => why.test(s)), String(why)); clean(String(row)); await x.tap("Back"); await x.until(() => x.sees("You sent") && x.has("Read again"), "the list again");
  }
  assert.ok(said(x).includes("A share on its way (id ends in ob-2), Being put in place, 95%, from Sam Lee (which one isn't said)"));
  await x.tap(/^totals\.png, Picture from Sam Lee/); await x.until(() => x.sees("Sent to you"), "the received picture"); assert.ok(x.sees("totals.png") && !x.sees("basket.png")); clean("a received picture"); await x.tap("Back"); await x.until(() => x.has("Read again"), "the list again");
  for (const [row, head, told] of [[/^Sent back, Invented lighthouse job,/, /^Invented lighthouse job, on Studio$/, /goes back to the job's chat that this phone calls “Invented lighthouse job”/], [/^Sent back, A chat of yours in shop,/, /^A chat of yours in shop, on Studio$/, /whose title isn't shown here|title it came under isn't shown/]] as const) {
    await x.tap(row); await x.until(() => x.has("Read the chat here"), "the returned one"); clean("its page"); assert.ok(said(x).some((s) => told.test(s)), String(told)); assert.ok(!said(x).some((s) => /from-you/.test(s)));
    await x.tap("Read the chat here"); await x.until(() => said(x).some((s) => /And one of mine|Look at the totals again/.test(s)), "its text"); clean("the copy's title");
    assert.ok(x.nodes().some((n) => n.props["accessibilityRole"] === "header" && head.test(String(n.props["accessibilityLabel"]))));
    await x.tap("Back"); await x.until(() => x.has("Read the chat here"), "its page again"); await x.tap("Back"); await x.until(() => x.has("Read again"), "the list again");
  }
  assert.deepEqual([studio.asked.length, studio.writes.length], [1, 0]);
  await x.tap(/A chat in shop, Chat to Sam Lee/); world.desktop(S).setLevel("work"); await x.refresh(); await x.until(() => !x.sees("A chat in shop"), "its rows gone"); clean("without access");
});

test("wired with the app's own lists: the page shows a job's name and an ordinary chat's title", async (t: TestContext) => {
  const world = twinWorld(), chats = world.desktop(S)["chats"] as Map<string, MockChat>;
  const job = structuredClone(chats.get(C)!); Object.assign(job.chat, { id: JOBS.sent, title: JOB_PROMPT, origin: "rivendell:team", device: null, team: null, job: { kind: "review", title: NAME, request: "r1", instance: "11111111", outcome: "completed" } }); chats.set(JOBS.sent, job);
  addShares(world);
  const kept = new Map<string, string>(), storage = { getItem: async (k: string) => kept.get(k) ?? null, setItem: async (k: string, v: string) => void kept.set(k, v), removeItem: async (k: string) => void kept.delete(k), getAllKeys: async () => [...kept.keys()] };
  const desktops = createDesktops(createMystical({ link: world.link, pairing: world.pairing }), storage, { link: world.link }), shares = createTeamShares({ link: world.link });
  desktops.subscribe(() => shares.sync(desktops.data().machines, (id) => { const may = accessAt(desktops, id); return may === "unknown" ? null : may; }, desktops.data().chats));
  await desktops.refresh(); await shares.read(S);
  const x = createFabric(false), h = x.React.createElement, off = { remove() {} };
  t.after(async () => { await x.show(null); await desktops.sessions.suspend(); });
  Object.assign(x.reactNative, { Modal: x.reactNative["View"], StyleSheet: { create: (s: object) => s, flatten: (s: object) => s, hairlineWidth: 1, absoluteFill: {} }, useWindowDimensions: () => ({ width: 320, height: 640, scale: 2, fontScale: 2 }),
    AccessibilityInfo: { sendAccessibilityEvent() {}, isReduceMotionEnabled: async () => true, addEventListener: () => off } });
  const svg = (name: string) => (p: object) => h(name, p);
  Object.assign(x.modules, { "react-native-safe-area-context": { useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) },
    "react-native-svg": { __esModule: true, default: svg("Svg"), ...Object.fromEntries(["Path", "Rect", "Circle", "Line", "Ellipse", "Polygon", "Polyline", "G", "Defs", "LinearGradient", "Stop"].map((k) => [k, svg(k)])) } });
  const { LookProvider } = x.use<{ LookProvider: unknown }>("../../mobile/src/sidebar/look.tsx"), { TeamSharesPage } = x.use<{ TeamSharesPage: unknown }>("../../mobile/src/teamShares/TeamSharesPage.tsx");
  await x.show(h(LookProvider, { theme: themeOf("aqua") }, h(TeamSharesPage, { shares, nodeId: S, desktop: "Studio", open: true, onClose() {} })));
  const row = (label: RegExp) => x.nodes().find((n) => typeof n.props["onPress"] === "function" && label.test(String(n.props["accessibilityLabel"])))!;
  assert.ok(row(new RegExp(`^Opened .*, ${OWN}, Chat to Alex Kim`))); assert.ok(row(new RegExp(`^Delivered .*, ${NAME}, Chat to Sam Lee`)));
  await x.press(String(row(new RegExp(`^Delivered .*, ${NAME}`)).props["accessibilityLabel"]));
  assert.ok(said(x).some((s) => /what this phone calls the job's chat now/.test(s)));
  assert.ok(!said(x).some((s) => s.includes(JOB_PROMPT)));
  await x.press("Back"); assert.ok(row(new RegExp(`^Sent back, ${OWN}, Chat from Alex Kim`)));
  await x.press(String(row(new RegExp(`^Sent back, ${NAME}`)).props["accessibilityLabel"]));
  assert.ok(said(x).some((s) => s.includes(`You have it on Studio, and this phone calls it “${NAME}”`))); assert.ok(!said(x).some((s) => s.includes(JOB_PROMPT) || s.includes("from-you")));
  world.desktop(S).setLevel("work"); await desktops.refresh(); await x.settle();
  assert.ok(!said(x).some((s) => s.includes(NAME) || s.includes(OWN)), "nothing of it stays");
});
