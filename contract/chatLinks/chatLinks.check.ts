/**
 * node --import ./shared/themes/extless.mjs --test contract/chatLinks/chatLinks.check.ts
 *
 * The link's rules over the app's own lists, chats and navigation (#62), #102's guard and the mock
 * desktops, so it runs where those are. L05 to L07 play the orders in which React Native hands things
 * over, as read in its source: that is no proof of a device. An id each (L01…) for the report.
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { addSendTargets, isPrompt, placeOn } from "../../contract/projects/sendMock.ts";
import { createTrays } from "../../mobile/src/controls/tray.ts";
import { createDesktops } from "../../mobile/src/data/desktops.ts";
import { HOME, pushSheet, showChat, stepBack, type NavState } from "../../mobile/src/sidebar/nav.ts";
import { createHolds, createLinkInbox, keepRows, linkWords, lookIn, readLink, SETTLE_MS, type Found, type LinkInbox, type Match } from "../../shared/chatLinks/index.ts";
import { chatAt } from "../../shared/deviceRuns/index.ts";
import { createMystical, withholdReceived } from "../../shared/node/index.ts";
import { pinWorktrees } from "../../shared/projects/index.ts";
import type { KeyValue } from "../../shared/sessions/index.ts";
import { addDeviceRuns, PRIVATE, RUNS } from "../deviceRuns/mock.ts";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS } from "../mock/index.ts";
import { addReceived } from "../mock/received.ts";
import { addProjects, demoProjects } from "../projects/mock.ts";
import { LINKS } from "./links.ts";
import { linkProblems } from "./source.ts";

const S = IDS.studio, L = IDS.laptop, A = IDS.attic, NEW = "d".repeat(32), link = (id: string) => `mystical://session/${id}`;
const memory = (): KeyValue => { const m = new Map<string, string>(); return { getItem: async (k) => m.get(k) ?? null, setItem: async (k, v) => { m.set(k, v); }, removeItem: async (k) => { m.delete(k); }, getAllKeys: async () => [...m.keys()] }; };

/** The sample desktops as mobile/src/dev/mock.tsx has them, with #102's runs: ids that two of them use, for different kinds of chats. */
async function phone() {
  const specs = demoDesktops(), at = (id: string) => specs.find((d) => d.id === id)!, twin = at(L).chats[0]!;
  const also = (id: string, more: object) => ({ ...twin, chat: { ...twin.chat, id, ...more } });
  twin.chat.id = IDS.shortChat;
  addReceived(at(S));
  at(S).chats.push(also(NEW, { origin: "something-newer:x", title: PRIVATE }));
  at(L).chats.push(also(LINKS.teammate.split("/").at(-1)!, {}), also(RUNS.going, {}), also(NEW, {}));
  const world = createMockWorld(specs, { latencyMs: 0 });
  for (const [name, id] of [["studio", S], ["laptop", L], ["attic", A]] as const) world.pairNow(id, DEMO_PAIRING[name].grant);
  addProjects(world, demoProjects());
  const runs = addDeviceRuns(world); addSendTargets(world);
  const storage = memory(), rows = keepRows(pinWorktrees(withholdReceived(world.link), storage).link), app = createMystical({ link: rows.link, pairing: world.pairing });
  const desktops = createDesktops(app, storage, { link: rows.link, everyMs: 5 });
  await desktops.refresh();
  const time = { now: Date.now() }, now = () => time.now, holds = createHolds(now), place = (id: string, chat: string) => chatAt(id, chat, rows.of).k === "ordinary";
  const inbox = createLinkInbox({ holds, place, now });
  const look = (id: string, url: string): Found => { const l = readLink(url); return l?.kind === "chat" ? lookIn(desktops.data(), id, l.chatId, time.now / 1000, place) : assert.fail(); };
  return { world, desktops, rows, runs, inbox, holds, time, look };
}
const match = (f: Found | null): Match => (f && "match" in f ? f.match : assert.fail(f?.why ?? "nothing is asked"));
const why = (f: Found) => ("why" in f ? f.why : "match");
const up = (x: LinkInbox) => { const w = x.get(); return w && [w.link.kind, w.picked, w.more]; };
const soon = () => new Promise((ok) => setTimeout(ok, 0));
async function until(ok: () => boolean): Promise<void> { for (let i = 0; i < 400 && !ok(); i++) await new Promise((f) => setTimeout(f, 5)); assert.ok(ok(), "in time"); }

test("L01 the desktops' own forms are read, and nothing else is", () => {
  const chat = (chatId: string) => ({ kind: "chat", chatId });
  // As CoreTests.swift and windows/check/Program.cs have them at 89bc66d1.
  for (const x of ["mystical://open", "mystical://session", "mystical://", "mystical:///", "MYSTICAL://Open", "mystical://open/"]) assert.deepEqual(readLink(x), { kind: "app" }, x);
  assert.deepEqual([readLink("mystical://session/abc-123"), readLink("mystical://open?s=abc"), readLink("mystical://SESSION/abc")], [chat("abc-123"), chat("abc"), chat("abc")]);
  const id = "a".repeat(64);
  assert.deepEqual(readLink(link(id)), chat(id));
  for (const x of ["mystical://restart", "mystical:open", "mystical://session/ab%20c", "mystical://session/%61bc", "mystical://open?s=a%62c", "mystical://session/a/b", "mystical://session/../b",
    "mystical://session/a?s=b", "mystical://open?s=a&s=b", "mystical://open?s=a&token=x", "mystical://open?s=", "mystical://open?S=a", "mystical://open?url=//x", "mystical://open#a", "mystical://session/a#b", "mystical://?s=a", "mystical://me@session/a",
    "mystical://session:80/a", "mystical://studio/session/a", "mystical://session/a\n", "mystical://session/a ", "mystical://session/ä", "mystical://session/a‮b", `mystical://session/${id}a`, `mystical://open?s=${"a".repeat(1e6)}`, `mystical://open${"/".repeat(1e6)}`,
  ]) assert.deepEqual(readLink(x), { kind: "unreadable" }, x.slice(0, 60));
  for (const x of ["https://example.com/session/x", "exp+mystical://expo-development-client/?url=x", " mystical://open", "", null, undefined, 7, {}]) assert.equal(readLink(x), null);
});

test("L02 a link asks, moves and sends nothing; a person picks the desktop, and one press opens one chat", async () => {
  const { world, desktops, inbox } = await phone(), before = world.traffic.length, data = desktops.data;
  inbox.take(LINKS.twin);
  assert.deepEqual([up(inbox), inbox.look(data())], [["chat", null, false], null], "no desktop is suggested or looked at");
  inbox.pick(S); const studio = match(inbox.look(data()));
  inbox.pick(L); const laptop = match(inbox.look(data()));
  assert.deepEqual([studio.project, laptop.project, Object.keys(laptop).sort()], ["/notes", "/shop", ["at", "desktop", "id", "machine", "project"]], "one id, two chats, and no title");
  assert.equal(inbox.open(studio, data()), null, "not another desktop's chat than the picked one's");
  assert.deepEqual(inbox.open(laptop, data()), { machine: L, id: IDS.shortChat, project: "/shop" });
  assert.deepEqual([inbox.open(laptop, data()), inbox.get(), world.traffic.length], [null, null, before], "a second press does nothing, and no request left");
});

test("L03 no match is said about the picked desktop only, and doesn't say why", async () => {
  const { world, desktops, time, look } = await phone();
  assert.deepEqual([S, L, A].map((id) => why(look(id, LINKS.studioOnly))), ["match", "no", "no"]);
  assert.deepEqual([S, L].map((id) => why(look(id, LINKS.teammate))), ["no", "match"]);
  assert.deepEqual([LINKS.archived, LINKS.nowhere, link(IDS.shortChat.slice(0, 20))].map((x) => why(look(S, x))), ["no", "no", "no"]);
  assert.equal(why(look(IDS.tower, LINKS.twin)), "unpaired");
  const data = desktops.data();
  assert.equal(why(lookIn({ ...data, chats: [...data.chats, ...data.chats] }, S, IDS.shortChat, time.now / 1000, () => true)), "no", "listed twice");
  time.now += 61_000; assert.equal(why(look(S, LINKS.twin)), "old"); time.now -= 61_000;
  world.down.add("lan"); await desktops.refresh();
  assert.equal(why(look(S, LINKS.twin)), "silent", "a list from before opens nothing");
  for (const w of ["unpaired", "removed", "silent", "old", "no"] as const) assert.ok(!/Laptop|teammate|run|[0-9a-f]{16}/i.test(linkWords.sayNoMatch(w, "Studio")), w);
});

test("L04 access lost, unpaired or paired anew between the look and the press: nothing opens", async () => {
  const { world, desktops, rows, inbox, look } = await phone(), data = desktops.data;
  inbox.take(LINKS.twin); inbox.pick(S);
  const seen = match(inbox.look(data()));
  world.desktop(S).setLevel("run"); await desktops.refresh();
  assert.deepEqual([inbox.open(seen, data()), why(look(S, LINKS.twin))], [null, "no"]);
  world.desktop(S).setLevel("admin"); await desktops.refresh();
  assert.equal(inbox.open({ ...seen, project: "/other" }, data()), null, "what was seen is not what is there now");
  world.desktop(S).removeDevice(); await desktops.refresh();
  assert.deepEqual([inbox.open(seen, data()), why(look(S, LINKS.twin))], [null, "removed"]);
  inbox.forget(L); assert.equal(inbox.get()!.picked, S);
  inbox.forget(S); rows.forget(S); assert.equal(rows.of(S), null);
  world.pairNow(S, DEMO_PAIRING.studio.grant); await desktops.refresh();
  assert.equal(inbox.open(seen, data()), null, "a pick from before doesn't count for the new pairing");
  inbox.pick(S); inbox.forget(null); assert.equal(inbox.get()!.picked, null);
});

/** An app that starts: `first` is what the start link resolves to, when `ready` is called. */
function start(o: { fresh?: boolean; first?: string | null } = {}) {
  const time = { now: 50_000 }, holds = createHolds(() => time.now), x = createLinkInbox({ holds, place: () => true, now: () => time.now }), asked = { n: 0 };
  let hear = (_: string) => {}, leave = () => {}, ready = () => {};
  const source = { initial: () => { asked.n++; return new Promise<string | null>((ok) => { ready = () => ok(o.first === undefined ? LINKS.twin : o.first); }); }, onLink: (f: typeof hear) => { hear = f; }, onLeave: (f: typeof leave) => { leave = f; }, startIsFresh: !!o.fresh };
  x.listen(source); x.listen(source);
  return { x, time, holds, asked, hear: (u: string) => hear(u), leave: () => leave(), ready: async () => { ready(); await soon(); } };
}

test("L05 the start link: it can be an old one, so it opens no page, and never comes into work that has begun", async () => {
  const cold = start(); await cold.ready();
  assert.deepEqual([cold.asked.n, up(cold.x), cold.x.note()], [1, null, "start"], "asked once for the process, also when a screen is made again");
  cold.hear(LINKS.twin); assert.deepEqual([up(cold.x), cold.x.note()], [["chat", null, false], null], "the next press is a press");
  cold.x.close(); await cold.ready(); assert.deepEqual([up(cold.x), cold.x.note()], [null, null], "and nothing brings a closed one back");
  for (const first of [null, LINKS.app, "exp+mystical://x"]) { const c = start({ first }); await c.ready(); assert.deepEqual([up(c.x), c.x.note()], [null, null]); }

  // With the native side in place. Each of these has to stay silent or become a note.
  const fresh = start({ fresh: true }); await fresh.ready(); assert.deepEqual(up(fresh.x), ["chat", null, false]);
  const both = start({ fresh: true }); both.hear(LINKS.twin); both.x.pick(S); await both.ready(); assert.deepEqual(up(both.x), ["chat", S, false], "handed over both ways");
  const closed = start({ fresh: true }); closed.hear(LINKS.nowhere); closed.x.close(); closed.time.now += 3000; await closed.ready(); assert.deepEqual([up(closed.x), closed.x.note()], [null, null], "after a newer one was closed");
  const late = start({ fresh: true }); late.time.now += 5001; await late.ready(); assert.deepEqual([up(late.x), late.x.note()], [null, "start"]);
  const away = start({ fresh: true }); away.leave(); await away.ready(); assert.deepEqual([up(away.x), away.x.note()], [null, null]);
  const busy = start({ fresh: true }); busy.holds.hold(); await busy.ready(); assert.deepEqual([up(busy.x), busy.x.note()], [null, "held"]);
});

test("L06 warm: twice, together, over the background and a screen made again", () => {
  const { x, time, hear, leave } = start();
  hear(LINKS.twin); x.pick(S); hear(LINKS.twin); hear(LINKS.twinOther);
  assert.deepEqual(up(x), ["chat", S, false], "the same chat again keeps the pick");
  for (const u of [LINKS.nowhere, LINKS.app, LINKS.command]) hear(u);
  assert.deepEqual([up(x), (x.get()!.link as { chatId: string }).chatId], [["chat", S, true], IDS.shortChat], "another one never takes its place");
  x.close(); hear(LINKS.twin); assert.deepEqual([up(x), x.note()], [null, null], "a late copy of one press");
  time.now += 1000; hear(LINKS.twin); assert.deepEqual(up(x), ["chat", null, false], "a new press is a new question");
  // Android: onPause, onNewIntent, onResume. A larger text size: onPause, then a new screen reads `get` again.
  leave(); assert.equal(x.get(), null); hear(LINKS.twin); assert.deepEqual(up(x), ["chat", null, false]);
  leave(); assert.deepEqual([x.get(), x.note()], [null, null]);
});

test("L07 something is open: the link is refused, not kept, and what is open stays as it is", async () => {
  const { x, time, holds, hear, leave } = start(), frames: unknown[] = [];
  x.subscribe(() => frames.push(x.get()));
  let nav: NavState = pushSheet(showChat(HOME, { machine: S, id: IDS.longChat }), { k: "pairing" }); const was = nav, sheet = holds.hold(), inner = holds.hold();
  hear(LINKS.twin); hear(LINKS.twin);
  assert.deepEqual([up(x), x.note(), nav === was], [null, "held", true]);
  inner(); inner(); hear(LINKS.twin); assert.equal(x.get(), null, "one of two closed, and said twice");
  nav = stepBack(nav)!; sheet(); time.now += SETTLE_MS - 1; hear(LINKS.twin);
  assert.deepEqual([up(x), x.note()], [null, "held"], "it still slides away");
  time.now += 1; assert.deepEqual([up(x), frames.some(Boolean)], [null, false], "free again, and nothing comes by itself: no page was ever asked for");
  hear(LINKS.twin); assert.deepEqual([up(x), x.note(), nav.chat?.id], [["chat", null, false], null, IDS.longChat], "a fresh press works, over the same chat");
  x.pick(S); const more = holds.hold(); assert.deepEqual([up(x), x.note()], [null, "held"], "something opened by itself: the page gives way");
  more(); time.now += SETTLE_MS; assert.equal(x.get(), null);
  x.dismissNote(); assert.equal(x.note(), null);
  const again = holds.hold(); hear(LINKS.app); assert.equal(x.note(), null, "a link to the app has nothing left to do");
  hear(LINKS.command); assert.equal(x.note(), "held"); leave(); assert.equal(x.note(), null); again();
});

test("L08 drafts, files, a message that may have been sent and a waiting card are there after a link's chat", async (t) => {
  const { world, desktops, inbox, time } = await phone(), { sessions } = desktops, trays = createTrays(), ids = [IDS.longChat, IDS.editorChat] as const;
  t.after(() => sessions.suspend());
  const [a, b] = [await sessions.session(S, ids[0]), await sessions.session(S, ids[1])], runsOf = () => world.traffic.filter(isPrompt).length;
  await until(() => [a, b].every((s) => s.getSnapshot().link === "online" && s.getSnapshot().mode.key && placeOn(s)));
  await trays.add(S, ids[0], [{ name: "a.txt", mime: "text/plain", size: 2, read: async () => "aGk=" }]);
  world.lose("request", (r) => r.path === "/node/api/send");
  a.setDraft("Say hello"); await a.send({ place: placeOn(a), shown: a.getSnapshot().mode.key });
  b.setDraft("approve this"); await b.send({ place: placeOn(b), shown: b.getSnapshot().mode.key });
  await until(() => b.getSnapshot().cards.length === 1);
  const unsure = a.getSnapshot().draft, sent = runsOf(), cardOf = b.getSnapshot().cards[0]!.ref;
  assert.ok(unsure.unsure, "nobody knows if it arrived");
  time.now = Date.now(); await desktops.refresh();
  inbox.take(LINKS.twin); inbox.pick(S);
  const go = inbox.open(match(inbox.look(desktops.data())), desktops.data())!;
  sessions.release(a); sessions.release(b);
  const other = await sessions.session(go.machine, go.id); await until(() => other.getSnapshot().link === "online"); sessions.release(other);
  const [a2, b2] = [await sessions.session(S, ids[0]), await sessions.session(S, ids[1])];
  await until(() => b2.getSnapshot().cards.length === 1);
  assert.deepEqual([a2.getSnapshot().draft.text, !!a2.getSnapshot().draft.unsure], ["Say hello", true]);
  assert.deepEqual([b2.getSnapshot().cards[0]!.ref, runsOf(), trays.of(S, ids[0]).get().files.map((f) => f.name), trays.of(go.machine, go.id).get().files.length], [cardOf, sent, ["a.txt"], 0]);
});

test("L09 one id on two desktops, over #102's runs: each is judged by its own desktop's row, and nothing of the other is told", async () => {
  const { desktops, rows, runs, look } = await phone();
  assert.deepEqual([RUNS.going, NEW].map((id) => [S, L].map((d) => why(look(d, link(id))))), [["no", "match"], ["no", "match"]], "a teammate's run and a kind nobody knows at Studio, ordinary at Laptop");
  assert.deepEqual([[S, RUNS.done], [L, RUNS.done], [L, RUNS.copy], [S, RUNS.asked]].map(([d, id]) => why(look(d!, link(id!)))), ["no", "no", "no", "match"]);
  let n = 0;
  for (const d of [S, L]) for (const c of desktops.data().chats.filter((x) => x.machine === d)) {
    n++;
    const f = look(d, link(c.id));
    if ("match" in f) assert.equal(chatAt(d, c.id, rows.of).k, "ordinary");
    assert.ok(!JSON.stringify(f).includes(PRIVATE));
  }
  assert.ok(n > 8); assert.ok(!JSON.stringify([rows.of(S), rows.of(L)]).includes(`${PRIVATE} ask`), "no title is kept");
  assert.deepEqual([...runs.values()].flatMap((r) => r.opened), [], "no run was asked for");
});

/** The shipped source by its path under mobile/src. */
const shipped = (): Map<string, string> => {
  const root = new URL("../../mobile/src/", import.meta.url);
  return new Map((readdirSync(root, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f) && !/^dev\/|\.check\.ts$/.test(f)).map((f) => [f, readFileSync(new URL(f, root), "utf8")]));
};
const ts = createRequire(new URL("../../mobile/package.json", import.meta.url))("typescript") as Parameters<typeof linkProblems>[0];

test("L10 the app's source: one listener outside whatever is replaced, and what stands over the app holds links back", () => {
  assert.deepEqual(linkProblems(ts, shipped()), []);
  assert.ok(existsSync(new URL("../../mobile/src/chatLinks/holds.ts", import.meta.url)));
  for (const f of ["shared/chatLinks/", "mobile/src/chatLinks/"]) for (const x of readdirSync(new URL(`../../${f}`, import.meta.url))) assert.ok(!/contract\/|console\./.test(readFileSync(new URL(`../../${f}${x}`, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, "")), `${f}${x}`);
});

/** A small app with the wiring and nothing else, in the shapes `createApp` may have. */
const HEAD = `import { AppState, Linking } from "react-native";
import { createLinkInbox } from "../../../shared/chatLinks/index.ts";
import { ChatLinkPage, linkHolds, useAppDrawn, useHold } from "../chatLinks";
import { AppRecovery, ScreenRecovery } from "../screenRecovery";
export function createApp() {
  const links = createLinkInbox({ holds: linkHolds, place: () => true });
  links.listen({ initial: () => Linking.getInitialURL(), startIsFresh: false,
    onLink: (f) => { Linking.addEventListener("url", ({ url }) => f(url)); },
    onLeave: (f) => { AppState.addEventListener("change", (s) => { if (s === "background") f(); }); } });
  const fresh = (id) => { links.forget(id); clear(id); };
  const pairing = createPairing({ onForgotten: fresh });
`;
const BODY = `{
    const nav = useSidebarNav(last);
    useAppDrawn();
    useHold(nav.state.sheets.length > 0);
    if (!ready) return null;
    return <Shell nav={nav} over={<><ChatLinkPage inbox={links} /></>} />;
  }`;
const GUARDED = BODY.replace("useHold(", "const said = useSyncExternalStore(links.subscribe, links.note);\n    useHold(agent?.on);\n    useHold(").replace("<ChatLinkPage inbox={links} />", "<ScreenRecovery open={agent.on} draw={() => <Agent />} /><ScreenRecovery at={[\"link\", said]} open={at} onDown={(down) => { if (down) links.failed(); }} draw={() => <ChatLinkPage inbox={links} />} />");
const ROOT = `return function Root() { return <AppRecovery draw={() => <App />} />; };`;
const DIRECT = `${HEAD}  return function App() ${BODY};\n}`, RECOVERED = `${HEAD}  function App() ${GUARDED}\n  ${ROOT}\n}`;
const problems = (app: string, more: Record<string, string> = {}) => linkProblems(ts, new Map([["shell/App.tsx", app], ...Object.entries(more)]));

test("L11 each shape an app's root may have is read", () => {
  const shapes = {
    direct: DIRECT, recovered: RECOVERED,
    named: `${HEAD}  function App() ${BODY}\n  return App;\n}`,
    arrow: `${HEAD}  const App = () => ${BODY};\n  return App;\n}`,
    unnamed: `${HEAD}  return () => ${BODY};\n}`,
    wrapped: `${HEAD}  const Whole = () => ${BODY};\n  const Root = () => <View><Whole /></View>;\n  return Root;\n}`,
    renamed: RECOVERED.replace("function App()", "function Phone()").replace("<App />", "<Phone />").replaceAll("links", "arrived").replaceAll("nav", "way"),
  };
  for (const [name, code] of Object.entries(shapes)) assert.deepEqual(problems(code), [], name);
});

test("L12 a listener or hold that is missing, doubled or in the wrong place is found", () => {
  const LISTEN = DIRECT.slice(DIRECT.indexOf("  links.listen("), DIRECT.indexOf("  const fresh"));
  const change = (code: string, a: string, b: string): string => { assert.equal(code.split(a).length, 2, `once: ${a}`); return code.replace(a, () => b); };
  const wrong: [string, RegExp, (code: string) => string][] = [
    ["no listener", /0 listeners/, (x) => change(x, LISTEN, "")],
    ["two listeners", /2 listeners/, (x) => change(x, LISTEN, LISTEN + LISTEN)],
    ["the listener only in words", /0 listeners/, (x) => change(x, LISTEN, "  // links.listen({}) is outside\n  const say = \"links.listen(\";\n")],
    ["the listener in the app", /listener isn't in createApp/, (x) => change(change(x, LISTEN, ""), "const nav =", `${LISTEN} const nav =`)],
    ["the listener in an effect of the app", /listener isn't in createApp/, (x) => change(change(x, LISTEN, ""), "const nav =", `useEffect(() => { ${LISTEN} }, []); const nav =`)],
    ["the listener under a condition", /listener isn't in createApp/, (x) => change(x, LISTEN, `if (ready) { ${LISTEN} }`)],
    ["the listener in a function nobody has to call", /listener isn't in createApp/, (x) => change(x, LISTEN, `const later = () => { ${LISTEN} };`)],
    ["the listener after the end", /listener isn't in createApp/, (x) => change(change(x, LISTEN, ""), "  const pairing", `  if (off) return null;\n${LISTEN}  const pairing`)],
    ["a second ear beside the inbox", /addEventListener is used 2 times/, (x) => change(x, "  const pairing", `  Linking.addEventListener("url", go);\n  const pairing`)],
    ["the start link asked in the app", /getInitialURL is used 2 times/, (x) => change(x, "const nav =", "useEffect(() => { Linking.getInitialURL().then(go); }, []); const nav =")],
    ["two inboxes", /2 link inboxes/, (x) => change(x, "  const pairing", "  const other = createLinkInbox({ holds: linkHolds, place });\n  const pairing")],
    ["the inbox in the app", /inbox isn't made in createApp/, (x) => { const made = "const links = createLinkInbox({ holds: linkHolds, place: () => true });"; return change(change(x, made, ""), "const nav =", `${made} const nav =`); }],
    ["an inbox with other holds", /isn't given linkHolds/, (x) => change(x, "holds: linkHolds", "holds: createHolds()")],
    ["a listener that is taken away", /taken away/, (x) => change(x, `=> f(url)); }`, `=> f(url)).remove(); }`)],
    ["leaving isn't told", /app was left/, (x) => change(x, `s === "background"`, "false")],
    ["a desktop isn't forgotten", /isn't always forgotten/, (x) => change(x, "links.forget(id); ", "")],
    ["a desktop is forgotten sometimes", /isn't always forgotten/, (x) => change(x, "links.forget(id); ", "if (id) links.forget(id); ")],
    ["nothing calls it", /nothing calls/, (x) => change(x, "onForgotten: fresh", "onForgotten: other")],
    ["no hold for sheets", /once for its sheets/, (x) => change(x, "useHold(nav.state.sheets.length > 0);", "")],
    ["two holds for sheets", /once for its sheets/, (x) => change(x, "useHold(nav.state.sheets.length > 0);", "useHold(nav.state.sheets.length > 0); useHold(nav.state.sheets.length > 0);")],
    ["the hold after an early return", /once for its sheets/, (x) => change(change(x, "useHold(nav.state.sheets.length > 0);", ""), "return <Shell", "useHold(nav.state.sheets.length > 0); return <Shell")],
    ["the hold for no sheets", /once for its sheets/, (x) => change(x, "sheets.length > 0", "sheets.length === 0")],
    ["the hold under a condition", /once for its sheets/, (x) => change(x, "useHold(nav.state.sheets.length > 0);", "if (ready) useHold(nav.state.sheets.length > 0);")],
    ["a hold of somebody else's", /once for its sheets/, (x) => change(x, "linkHolds, useAppDrawn, useHold }", `linkHolds, useAppDrawn }`)],
    ["links come while the app isn't drawn", /useAppDrawn, once/, (x) => change(x, "useAppDrawn();", "")],
    ["useAppDrawn twice", /useAppDrawn, once/, (x) => change(x, "useAppDrawn();", "useAppDrawn(); useAppDrawn();")],
    ["useAppDrawn after an early return", /useAppDrawn, once/, (x) => change(change(x, "useAppDrawn();", ""), "return <Shell", "useAppDrawn(); return <Shell")],
    ["no page", /0 pages/, (x) => change(x, "<ChatLinkPage inbox={links} />", "null")],
    ["a page only at times", /isn't always drawn/, (x) => change(x, "<Shell nav={nav} over={<>", "<Shell nav={nav} over={ready && <>")],
    ["a page with another inbox", /another inbox/, (x) => change(x, "inbox={links}", "inbox={other}")],
    ["a page outside the shell", /isn't always drawn/, (x) => change(x, "over={", "extra={")],
  ];
  for (const [name, says, make] of wrong) for (const base of [DIRECT, RECOVERED]) assert.ok(problems(make(base)).some((p) => says.test(p)), `${name}: ${problems(make(base)).join("; ") || "nothing said"}`);

  const root: [string, RegExp, (code: string) => string][] = [
    ["a root without the app", /doesn't draw the app/, (x) => change(x, "<App />", "<Other />")],
    ["the app twice", /doesn't draw the app/, (x) => change(x, "draw={() => <App />}", "draw={() => <><App /><App /></>}")],
    ["the app only at times", /doesn't draw the app/, (x) => change(x, "draw={() => <App />}", "draw={() => ready && <App />}")],
    ["the hold in the root", /once for its sheets/, (x) => change(change(x, "useHold(nav.state.sheets.length > 0);", ""), "function Root() {", "function Root() { useHold(nav.state.sheets.length > 0);")],
    ["the listener in the root", /listener isn't in createApp/, (x) => change(change(x, LISTEN, ""), "function Root() {", `function Root() { ${LISTEN}`)],
    ["a root nobody can read", /can't be read/, (x) => change(x, "return function Root() {", "return make(function Root() {").replace("/>; };", "/>; });")],
    ["useAppDrawn in the root, which stays", /useAppDrawn/, (x) => change(change(x, "useAppDrawn();", ""), "function Root() {", "function Root() { useAppDrawn();")],
    ["a page for links that takes the app with it", /no ScreenRecovery/, (x) => change(x, `<ScreenRecovery at={["link", said]} open={at} onDown={(down) => { if (down) links.failed(); }} draw={() => <ChatLinkPage inbox={links} />} />`, "<ChatLinkPage inbox={links} />")],
    ["a failed page keeps its link", /isn't let go/, (x) => change(x, "if (down) links.failed();", "")],
    ["a failed page keeps the line away", /note belongs in/, (x) => change(x, `["link", said]`, `["link"]`)],
    ["a failed page lets links in", /failed page/, (x) => change(x, "useHold(agent?.on);", "")],
  ];
  for (const [name, says, make] of root) assert.ok(problems(make(RECOVERED)).some((p) => says.test(p)), `${name}: ${problems(make(RECOVERED)).join("; ") || "nothing said"}`);

  // What opens over the app, in any file.
  const own = `import { useHold, linkHolds } from "../chatLinks/holds";\n`, sheet = (hold: string, modal = "<Modal visible={open} />") => `import { Modal } from "react-native";\n${own}export function Page({ open }) { ${hold} return ${modal}; }`;
  const ask = (free: string, no: string, options = "") => `import { Alert } from "react-native";\n${own}const send = () => { ${free} Alert.alert("a", "b", [{ text: "No"${no} }, { text: "Yes", onPress: () => { free(); go(); } }]${options}); };`;
  const HOLD = "const free = linkHolds.hold();";
  const elsewhere: [string, RegExp | null, string][] = [
    ["a held page", null, sheet("useHold(open);")],
    ["a page that is there while drawn", null, sheet("useHold(true);", "<Modal visible />")],
    ["a page that comes and goes", null, sheet("useHold(there); if (!there) return null;", "<Modal visible />")],
    ["a held question", null, ask(HOLD, ", onPress: free", ", { cancelable: true, onDismiss: free }")],
    ["no hold", /1 Modal with 0 useHold/, sheet("")],
    ["a Modal by another name", /1 Modal with 0 useHold/, sheet("", "<Window visible={open} />").replace("{ Modal }", "{ Modal as Window }")],
    ["react-native whole", /takes react-native whole/, sheet("", "<RN.Modal />").replace("{ Modal }", "* as RN")],
    ["two holds", /1 Modal with 2 useHold/, sheet("useHold(open); useHold(open);")],
    ["a hold too late", /1 Modal with 0 useHold/, sheet("if (!open) return null; useHold(open);")],
    ["a hold for a page that is closed too", /holds for true/, sheet("useHold(true);")],
    ["a hold that is never on", /holds for false/, sheet("useHold(false);")],
    ["a question without a hold", /asks without holding/, ask("", "").replace("free(); ", "")],
    ["an answer that never lets go", /never lets links go/, ask(HOLD, "")],
    ["a question put away that never lets go", /never lets links go when/, ask(HOLD, ", onPress: free", ", { cancelable: true }")],
    ["links heard by another library", /expo-linking/, `import * as Linking from "expo-linking";`],
  ];
  for (const [name, says, code] of elsewhere) { const got = problems(DIRECT, { "x/parts.tsx": code }); if (says) assert.ok(got.some((p) => says.test(p)), `${name}: ${got.join("; ") || "nothing said"}`); else assert.deepEqual(got, [], name); }
});

test("L13 the app's own source: take one part of the wiring out, and it is missed", () => {
  const all = shipped(), app = all.get("shell/App.tsx")!;
  const without: [string, RegExp][] = [["the listener", /links\.listen\(\{[\s\S]*?\n  \}\);/], ["the sheets' hold", /useHold\(nav\.state\.sheets\.length > 0\);/], ["the forgetting", /links\.forget\(id\);/], ["the page", /<ChatLinkPage [^>]*\/>/], ["the hold while it isn't drawn", /useAppDrawn\(\);/]];
  if (/<AppRecovery/.test(app)) without.push(["the end of a failed page's link", /links\.failed\(\);/]);
  for (const [name, part] of without) {
    const cut = app.replace(part, name === "the page" ? "null" : "");
    assert.notEqual(cut, app, `${name} is there to take out`);
    assert.notDeepEqual(linkProblems(ts, new Map(all).set("shell/App.tsx", cut)), [], name);
  }
  for (const [f, code] of all) if (/<Modal[\s>]/.test(code)) assert.notDeepEqual(linkProblems(ts, new Map(all).set(f, code.replace(/^ *useHold\(.*\);$/gm, ""))), [], f);
});

const FABRIC = new URL("../screenRecovery/fabric.ts", import.meta.url);
test("L14 with #105, on React Native's renderer: no link from before or during a fault shows itself later, and a new press works", { skip: !existsSync(FABRIC) && "needs #105's screenRecovery" }, async (t) => {
  type El = unknown;
  interface Fabric { React: { createElement(t: unknown, p?: object | null, ...k: El[]): El; useSyncExternalStore<T>(s: (f: () => void) => () => void, g: () => T): T }; use<T>(p: string): T; show(e: El): Promise<void>; texts(): string[]; press(l: string, times?: number): Promise<void> }
  const { createFabric } = await import(FABRIC.href) as { createFabric(dev: boolean): Fabric };
  const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms)), DOWN = "The app couldn't draw its screen", DOWN_AGAIN = `${DOWN}, again`;
  /** The app's shape and wiring, with a page and a line for links in few words. `start` ends getInitialURL. */
  const setup = (dev: boolean, o: { broken?: boolean; wired?: boolean; fresh?: boolean } = {}) => {
    const x = createFabric(dev), h = x.React.createElement, lib = x.use<{ AppRecovery: unknown; ScreenRecovery: unknown }>("../../mobile/src/screenRecovery/index.ts");
    const own = x.use<{ linkHolds: ReturnType<typeof createHolds>; useAppDrawn(): void; useHold(up: boolean): void }>("../../mobile/src/chatLinks/holds.ts");
    const is = { broken: !!o.broken, page: false, sheet: false, keys: ["a"] }, did = { asked: 0, looked: 0, shown: 0 }, ears: ((url: string) => void)[] = [];
    let start!: (url: string | null) => void;
    const inbox = createLinkInbox({ holds: own.linkHolds, place: () => { did.looked++; return true; } });
    inbox.listen({ initial: () => { did.asked++; return new Promise((ok) => { start = ok; }); }, startIsFresh: !!o.fresh, onLink: (f) => { ears.push(f); }, onLeave: () => {} });
    const Page = () => {
      const at = x.React.useSyncExternalStore(inbox.subscribe, inbox.get), note = x.React.useSyncExternalStore(inbox.subscribe, inbox.note);
      if (at) { if (is.page) throw new Error("invented"); did.shown++; }
      return h("RCTText", null, at ? "The link's page" : note ?? "No link");
    };
    const App = () => {
      if (o.wired !== false) own.useAppDrawn();
      own.useHold(is.sheet);
      const up = x.React.useSyncExternalStore(inbox.subscribe, inbox.get) !== null, note = x.React.useSyncExternalStore(inbox.subscribe, inbox.note);
      if (is.broken) throw new Error("invented");
      return h("View", null, h("RCTText", null, "The app"), h(lib.ScreenRecovery, { kind: "page", shape: "cover", at: ["link", note], open: up, onDown: (down: boolean) => { if (down) inbox.failed(); }, draw: () => h(Page) }));
    };
    const show = () => x.show(h(lib.AppRecovery, { draw: () => h("View", null, ...is.keys.map((key) => h(App, { key }))), atHome: () => true, onHome() {} }));
    return { ...x, is, did, ears, inbox, show, start: (url: string | null) => start(url), hear: (id: string) => { for (const f of ears) f(link(id)); } };
  };
  const once = (x: ReturnType<typeof setup>) => assert.deepEqual([x.did.asked, x.ears.length, x.did.looked], [1, 1, 0], "one listener, asked once, and no list looked in");

  for (const dev of [false, true]) await t.test(`it fails before the app was ever drawn (${dev ? "development" : "release"})`, async () => {
    const x = setup(dev, { broken: true });
    x.hear("a1"); assert.deepEqual([x.inbox.get(), x.inbox.note()], [null, "down"], "before anything is drawn");
    await x.show(); assert.equal(x.texts()[0], DOWN);
    for (const id of ["a1", "a2", "a1"]) {
      x.hear(id); await wait(SETTLE_MS + 50); x.hear(id);
      assert.equal(x.inbox.get(), null);
      await x.press("Try again", 2); assert.equal(x.texts()[0], DOWN_AGAIN);
      assert.equal(x.inbox.get(), null, "nor by trying again");
    }
    x.is.broken = false; await x.press("Try again");
    assert.deepEqual(x.texts(), ["The app", "down"], "the line, and no page");
    x.inbox.dismissNote(); await wait(1100); await x.show();
    assert.deepEqual(x.texts(), ["The app", "No link"]); assert.equal(x.did.shown, 0, "not for one drawing either");
    x.hear("a1"); await x.show();
    assert.deepEqual(x.texts(), ["The app", "The link's page"]); assert.deepEqual(x.inbox.get(), { link: { kind: "chat", chatId: "a1" }, picked: null, more: false }, "one new press: the question, and no desktop chosen");
    x.inbox.close(); await wait(1100); await x.show(); assert.deepEqual(x.texts(), ["The app", "No link"]);
    once(x);
  });

  await t.test("the start link only leaves its hint, in a good start and after a failed one", async () => {
    for (const fresh of [false, true]) for (const broken of [false, true]) {
      const x = setup(false, { broken, fresh });
      await x.show(); if (!broken) x.start(link("a1"));
      if (broken) { await x.press("Try again"); x.is.broken = false; await x.press("Try again"); x.start(link("a1")); }
      await wait(20); await x.show();
      assert.deepEqual(x.texts(), ["The app", "start"], `${fresh}, ${broken}`); assert.equal(x.did.shown, 0);
      x.hear("a1"); await x.show(); assert.deepEqual(x.texts(), ["The app", "The link's page"], "the second press, at once");
      once(x);
    }
  });

  await t.test("it fails later, again and again", async () => {
    const x = setup(false);
    await x.show(); x.hear("a1"); await x.show(); assert.deepEqual(x.texts(), ["The app", "The link's page"]);
    for (let i = 0; i < 3; i++) {
      x.is.broken = true; await x.show(); assert.ok(x.texts()[0]!.startsWith(DOWN)); assert.equal(x.inbox.get(), null, "its page doesn't wait under the fault");
      const shown = x.did.shown;
      x.hear("a2"); await x.press("Try again"); x.hear("a2"); x.is.broken = false; await x.press("Try again");
      assert.deepEqual(x.texts(), ["The app", "down"]); assert.equal(x.did.shown, shown);
    }
    x.is.sheet = true; await x.show(); x.hear("a3"); await x.show(); assert.deepEqual(x.texts(), ["The app", "held"], "a sheet still holds after all that");
    x.is.sheet = false; await x.show(); await wait(SETTLE_MS + 50); x.hear("a3"); await x.show(); assert.deepEqual(x.texts(), ["The app", "The link's page"]);
    once(x);
  });

  await t.test("only the link's own page fails: it is let go, the app stays, and drawing again doesn't bring it back", async () => {
    const x = setup(false); x.is.page = true;
    await x.show(); x.hear("a1"); await x.show();
    assert.deepEqual(x.texts(), ["The app", "down"]); assert.equal(x.inbox.get(), null);
    x.is.page = false; await wait(1100); await x.show(); assert.deepEqual(x.texts(), ["The app", "down"]);
    x.hear("a1"); await x.show(); assert.deepEqual(x.texts(), ["The app", "The link's page"]);
    once(x);
  });

  await t.test("the new screen may come before the old one goes, and without the hook nothing is let in", async () => {
    const x = setup(false);
    await x.show(); x.is.keys = ["a", "b"]; await x.show(); x.is.keys = ["b"]; await x.show();
    x.hear("a1"); assert.ok(x.inbox.get()); once(x);
    const bare = setup(false, { wired: false });
    await bare.show(); await wait(SETTLE_MS + 50); bare.hear("a1"); assert.deepEqual([bare.inbox.get(), bare.inbox.note()], [null, "down"]);
  });
});

test("L15 an app that isn't drawn lets no link in, and no wait follows once it is", async () => {
  const time = { now: 50_000 }, holds = createHolds(() => time.now), drawn = holds.down(), x = createLinkInbox({ holds, place: () => assert.fail("looked"), now: () => time.now });
  x.listen({ initial: async () => link(NEW), startIsFresh: true, onLink: () => {}, onLeave: () => {} });
  x.take(link(NEW)); assert.deepEqual([x.get(), x.note()], [null, "down"]);
  x.take("mystical://open"); assert.equal(x.get(), null);
  const sheet = holds.hold(); drawn(); drawn(); assert.equal(holds.isDown(), false);
  x.take(link(NEW)); assert.equal(x.note(), "held"); sheet(); time.now += SETTLE_MS;
  await soon(); assert.equal(x.get(), null);
  const again = holds.down(); again(); x.take(link(NEW)); assert.ok(x.get(), "at once");
  holds.down(); assert.deepEqual([x.get(), x.note()], [null, "down"], "and it doesn't wait for the next drawing");
  for (const w of Object.values(linkWords.REFUSED)) assert.ok(!w.includes("mystical:"));
});
