/* npm run check, in mobile/. Butlers and their tasks in the sidebar, from what the desktop at cc07d702 really
   answers (contract/butlerRows/real.json, made by real_rows.py), through the phone's own link, client and lists. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS } from "../../../contract/mock/index.ts";
import { sidebarPins } from "../butler/adapt";
import { makerLabel, openLabel, openName } from "../shell/chatLabel";
import { taskChat, type Here, type ListedChat, type Seen } from "../../../shared/butlerActivity/index.ts";
import type { Pin } from "../../../shared/butler/index.ts";
import { createMystical, withholdReceived, type LinkResponse } from "../../../shared/node/index.ts";
import { asksIn, buildList, countsIn, DEFAULT_PREFS, scopeOf, tidy, type Item } from "../sidebar/model";
import type { SidebarPrefs } from "../sidebar/types";
import { createDesktops } from "./desktops";

type Row = Record<string, unknown> & { id: string };
type Body = Record<string, unknown> & { sessions: Row[]; old_tasks?: Row[] };
interface Answer { status: number; body: Body }
const real = JSON.parse(readFileSync(new URL("../../../contract/butlerRows/real.json", import.meta.url), "utf8")) as
  { ids: Record<"shop" | "web" | "plain" | "one" | "two" | "header" | "prices" | "again"
    | "moved" | "counted" | "pinned" | "short" | "report" | "copy" | "there" | "went" | "talk" | "quoted" | "given" | "alike" | "logged" | "mirrored" | "mirroredTask" | "afar", string>; steps: Record<string, Record<string, Answer>> };
const ID = real.ids, NAME = new Map(Object.entries(ID).map(([k, v]) => [v, k])), { studio: S, laptop: L } = IDS;

/** Two paired desktops, both answering as recorded, each at its own step: every id and task number is on both. */
async function phone(steps: Record<string, string> = { [S]: "asks", [L]: "answered" }) {
  const world = createMockWorld(demoDesktops(), { latencyMs: 0 }), data = new Map<string, string>(), plain = world.link.request.bind(world.link), asked: string[] = [];
  world.pairNow(S, DEMO_PAIRING.studio.grant); world.pairNow(L, DEMO_PAIRING.laptop.grant);
  for (const id of [S, L]) world.desktop(id).setLevel("admin");
  /** Changes an answer on its way, as another desktop could give it. */
  const change = new Map<string, (path: string, body: Body) => void>(), failing = new Map<string, string>();
  world.link.request = async (r) => {
    const path = r.path.replace("/node/api/", ""), step = real.steps[steps[r.nodeId]!]!;
    const got = await plain(r);                                     // the pretend desktop's own door, first
    if (path === "sessions") asked.push(r.nodeId);
    if (failing.get(r.nodeId) === path) return { status: 500, body: { error: "broken" } };
    const said = step[path] ?? (["workspaces", "projects"].includes(path) ? real.steps.asks![path] : undefined);
    if (r.method !== "GET" || !said || got.status === 401) return got;
    const out = structuredClone(said);
    if (out.status === 200) change.get(r.nodeId)?.(path, out.body);
    return out as LinkResponse;
  };
  const link = withholdReceived(world.link), app = createMystical({ link, pairing: world.pairing });
  const storage = { getItem: async (k: string) => data.get(k) ?? null, setItem: async (k: string, v: string) => void data.set(k, v), removeItem: async (k: string) => void data.delete(k), getAllKeys: async () => [...data.keys()] };
  const desktops = createDesktops(app, storage, { link, async butlers(nodeId, workspaceOf) {
    const got = await link.request({ nodeId, method: "GET", path: "/node/api/butlers" });
    return got.status === 200 ? sidebarPins(nodeId, (got.body as { butlers: Pin[] }).butlers, workspaceOf) : [];
  } });
  await desktops.refresh();
  const prefs = (p: Partial<SidebarPrefs>): SidebarPrefs => ({ ...DEFAULT_PREFS, openLanes: ["idle", "unknown"], ...p });
  const list = (p: Partial<SidebarPrefs> = {}, find = "") => { const d = tidy(desktops.data()), q = prefs(p); return buildList({ data: d, prefs: q, scope: scopeOf(d.machines, q), find }); };
  const chat = (id: string, on = S) => desktops.data().chats.find((c) => c.machine === on && c.id === id);
  const old = (on = S) => (desktops.data().oldTasks ?? []).filter((c) => c.machine === on);
  return { world, app, desktops, steps, change, failing, list, chat, old, async to(step: string, on = S, level?: "run" | "work" | "admin") { steps[on] = step; if (level) world.desktop(on).setLevel(level); await desktops.refresh(); } };
}
/** The list as words: a lane with its number, a chat with what stands beside its name. */
const shown = (items: Item[]) => items.map((i) => {
  if (i.t === "lane") return `[${i.lane} ${i.count}]`;
  if (i.t !== "chat") return i.t === "group" ? `${i.machine}/${i.workspace}` : i.t === "butler" ? `pin ${i.pin.name}: ${i.pin.needs}, ${i.pin.line}` : `(${i.t})`;
  const { chat: c, tasks } = i;
  return [NAME.get(c.id), c.butler && `Butler ${c.butler.name}`, c.task && `#${c.task.n} of ${c.task.of ?? "?"}`, tasks && `${tasks.asks}+${tasks.runs}`].filter(Boolean).join(", ");
});
const on = (machine: string, workspace = "default"): Partial<SidebarPrefs> => ({ machine, workspaces: { [machine]: workspace } });
const at = (machine: string, workspace = "default") => ({ machine, workspace });

test("an unpinned Butler is told as one, stands where its tasks do, and each task names it and its number", async () => {
  const k = await phone();
  assert.deepEqual(shown(k.list(on(S))), ["[ask 1]", "shop, Butler Butler of the shop, 1+1", "one, #1 of Butler of the shop",
    "[work 2]", "two, #2 of Butler of the shop", "prices, #2 of Web", "[idle 1]", "plain"]);
  assert.deepEqual(shown(k.list(on(S, "w-client00"))), ["[work 1]", "web, Butler Web, 0+2", "header, #1 of Web"]);
  // The task that asks is what waits. Its Butler's row leads to it, and is no second thing.
  assert.deepEqual([countsIn(k.desktops.data(), at(S)), countsIn(k.desktops.data(), at(S, "w-client00"))], [{ ask: 1, done: 0, work: 2 }, { ask: 0, done: 0, work: 1 }]);
});

test("the same ids and numbers on another desktop are its own: nothing crosses", async () => {
  const k = await phone();
  assert.deepEqual(shown(k.list(on(L))), ["[work 3]", "shop, Butler Butler of the shop, 0+2", "one, #1 of Butler of the shop", "two, #2 of Butler of the shop", "prices, #2 of Web", "[idle 1]", "plain"]);
  const d = k.desktops.data();
  assert.deepEqual([asksIn(d, { machine: null, workspace: null }), asksIn(d, at(S)), asksIn(d, at(L))], [1, 1, 0]);
  const all = k.list({}).filter((i) => i.t === "chat");
  assert.equal(new Set(all.map((i) => i.key)).size, all.length);
  // Only the other one's Butler is there: a task here doesn't take its name.
  k.change.set(S, (path, b) => { if (path === "sessions") b.sessions = b.sessions.filter((c) => c.id !== ID.shop); });
  await k.desktops.refresh();
  assert.deepEqual([k.chat(ID.one)?.task, k.chat(ID.one, L)?.task?.of], [{ butler: ID.shop, n: 1 }, "Butler of the shop"]);
});

test("a task that asks from another workspace lifts its Butler here, and is counted once wherever it is looked for", async () => {
  const k = await phone({ [S]: "asks from another workspace", [L]: "answered" }), d = k.desktops.data();
  assert.deepEqual(shown(k.list(on(S, "w-client00"))), ["[ask 1]", "web, Butler Web, 1+1", "[work 1]", "header, #1 of Web"], "else this list would be silent on it");
  assert.deepEqual(shown(k.list(on(S))).slice(0, 2), ["[ask 1]", "prices, #2 of Web"]);
  assert.deepEqual([countsIn(d, at(S)).ask, countsIn(d, at(S, "w-client00")).ask, countsIn(d, { machine: null, workspace: null }).ask], [1, 1, 1]);
});

test("answered, failed, stopped, and a Butler that asks by itself", async () => {
  const k = await phone();
  await k.to("answered");
  assert.equal(countsIn(k.desktops.data(), at(S)).ask, 0);
  await k.to("ended");
  assert.deepEqual([ID.one, ID.two, ID.header, ID.plain].map((id) => [k.chat(id)?.lane, k.chat(id)?.ended]), [["idle", "failed"], ["idle", "interrupted"], ["idle", undefined], ["idle", undefined]]);
  assert.deepEqual(shown(k.list(on(S))).slice(0, 2), ["[ask 1]", "shop, Butler Butler of the shop"], "no task of it runs, and none is told of");
});

test("a second attempt: the earlier chat is no task's any more; and a pinned Butler has its one row on top", async () => {
  const k = await phone({ [S]: "again, pinned", [L]: "answered" }), rows = shown(k.list(on(S)));
  assert.deepEqual([k.chat(ID.one)?.task, k.chat(ID.one)?.ended, k.chat(ID.again)?.task], [undefined, "failed", { butler: ID.shop, n: 1, of: "Shop" }]);
  assert.deepEqual(rows.slice(0, 4), ["(butlers)", "pin Shop: 1, 1 waiting", "[ask 1]", "again, #1 of Shop"]);
  assert.ok(!rows.some((r) => r.startsWith("shop")));
  assert.equal(asksIn(k.desktops.data(), at(S)), 1);
});

test("a Butler that is gone, or is one no more, lends no name; its task keeps its number", async () => {
  const k = await phone({ [S]: "no Butler any more", [L]: "answered" });
  assert.deepEqual([k.chat(ID.shop)?.butler, k.chat(ID.again)?.task, k.chat(ID.prices)?.task], [undefined, { butler: ID.shop, n: 1 }, { butler: ID.web, n: 2 }]);
  assert.ok(!JSON.stringify(k.desktops.data().chats.filter((c) => c.machine === S)).includes("Keep the site going"), "an archived Butler's title comes with its task's row");
});

test("less access: what runs isn't known at work, nothing is told at run, and it comes back", async () => {
  const k = await phone();
  await k.to("asks, at work", S, "work");
  const rows = shown(k.list(on(S)));
  assert.deepEqual([rows[0], rows.length], ["[unknown 7]", 8], "never idle, and no made-up counts");
  assert.ok(rows.includes("shop, Butler Butler of the shop") && rows.includes("one, #1 of Butler of the shop") && rows.includes("header, #1 of Web"));
  assert.deepEqual(countsIn(k.desktops.data(), at(S)), { ask: 0, done: 0, work: 0 });
  await k.to("asks, at run", S, "run");
  assert.deepEqual([k.desktops.data().chats.filter((c) => c.machine === S), k.old()], [[], []]);
  assert.equal(k.desktops.data().chats.filter((c) => c.machine === L).length, 7);
  await k.to("asks", S, "admin");
  assert.equal(countsIn(k.desktops.data(), at(S)).ask, 1);
});

test("hidden there, hidden here; and a copy of another machine's chat is nobody's task, with no made-up rest", async () => {
  const k = await phone();
  k.change.set(S, (path, b) => {
    if (path !== "sessions") return;
    for (const c of b.sessions) {
      if (c.id === ID.web) c.workspace = "hidden";
      if (c.id === ID.two) Object.assign(c, { origin: `mirror:${"9".repeat(32)}`, mirror: { node: "9".repeat(32), origin: "butler", project: "/shop" } });
    }
  });
  k.change.set(L, (path, b) => { if (path === "running") delete (b.status as Record<string, unknown>)[ID.two]; });
  await k.desktops.refresh();
  assert.deepEqual([k.chat(ID.web), k.chat(ID.header)?.task], [undefined, { butler: ID.web, n: 1 }]);
  assert.equal(k.chat(ID.two)?.task, undefined);
  assert.equal(k.chat(ID.two, L)?.lane, "idle");
  k.change.set(S, ((had) => (path: string, b: Body) => { had(path, b); if (path === "running") delete (b.status as Record<string, unknown>)[ID.two]; })(k.change.get(S)!));
  await k.desktops.refresh();
  assert.equal(k.chat(ID.two)?.lane, undefined, "the node port says nothing of what a copy does on its own machine");
});

test("a desktop that stops answering keeps its last word as that", async () => {
  const k = await phone();
  k.world.down.add("lan"); k.world.down.add("tailscale"); k.world.down.add("cloudflare");
  await k.desktops.refresh();
  assert.deepEqual(shown(k.list(on(S))), ["[ask 1]", "shop, Butler Butler of the shop, 1+0", "one, #1 of Butler of the shop", "[lost 2]", "two, #2 of Butler of the shop", "prices, #2 of Web", "[idle 1]", "plain"]);
});

test("a search finds a task by its number and a Butler by its short name", async () => {
  const k = await phone();
  assert.deepEqual(shown(k.list(on(S), "#1")).slice(1), ["one, #1 of Butler of the shop"]);
  assert.deepEqual(shown(k.list(on(S, "w-client00"), "web")).slice(1).sort(), ["header, #1 of Web", "web, Butler Web, 0+2"]);
});

const ONLINE: Seen = { state: "online", lists: "all" };
const here = (nodeId: string, chatId: string): Here => ({ nodeId, chatId, link: "online", access: "full", problem: null, desktop: { rights: { level: "admin", readChats: true, seeRunning: true, driveDesktopChats: true } }, rows: [] });
const card = (chat: string, task: number) => ({ kind: "butler", chat, task }) as unknown as Parameters<typeof taskChat>[0];
/** Where a card of `butler`'s leads, by the lists as App.tsx is to hand them over. */
const leads = (k: Awaited<ReturnType<typeof phone>>, node: string, butler: string, chat: string, n: number) => {
  const d = k.desktops.data(), listed: ListedChat[] = [...d.chats, ...(d.oldTasks ?? [])];
  return taskChat(card(chat, n), here(node, butler), ONLINE, { hidden: false, era: 0 }, listed)?.title;
};

test("tasks past the list's age come apart from it: they open a card's chat, and are in no list, count or search", async () => {
  const k = await phone({ [S]: "a month later", [L]: "answered" }), d = k.desktops.data();
  assert.deepEqual(k.old().map((c) => [NAME.get(c.id), c.task?.n, c.task?.of, c.workspace]).sort(), [["header", 1, "Web", "w-client00"], ["two", 2, "Shop", "default"]]);
  assert.deepEqual([leads(k, S, ID.shop, ID.two, 2), leads(k, S, ID.web, ID.header, 1)], ["Receipt in two languages", "New header"]);
  // Not another task's number, another Butler's, another desktop's, nor an earlier attempt's.
  assert.deepEqual([leads(k, S, ID.shop, ID.two, 1), leads(k, S, ID.web, ID.two, 2), leads(k, L, ID.web, ID.two, 2), leads(k, S, ID.shop, ID.one, 1)], [undefined, undefined, undefined, undefined]);
  assert.ok(!d.chats.some((c) => c.machine === S && (c.id === ID.two || c.id === ID.header)));
  for (const tab of ["attention", "projects", "plugins", "recent"] as const) assert.ok(!shown(k.list({ ...on(S), tab })).some((r) => /^(two|header)/.test(r)));
  assert.ok(!shown(k.list(on(S), "receipt")).some((r) => r.startsWith("two")));
  assert.deepEqual(countsIn(d, at(S)), { ask: 0, done: 0, work: 1 });
});

test("an older task counts only while its own Butler is on that very list, once, and as nothing but that task", async () => {
  const k = await phone({ [S]: "a month later", [L]: "answered" }), names = () => k.old().map((c) => NAME.get(c.id)).sort();
  const with_ = async (f: (b: Body, two: Row) => void) => { k.change.set(S, (path, b) => { if (path === "sessions") f(b, b.old_tasks!.find((c) => c.id === ID.two)!); }); await k.desktops.refresh(); return names(); };
  assert.deepEqual(await with_((b) => { b.sessions = b.sessions.filter((c) => c.id !== ID.shop); }), ["header"], "its Butler isn't listed");
  assert.deepEqual(await with_((b) => { b.sessions.find((c) => c.id === ID.shop)!.butler = false; }), ["header"], "is none any more");
  assert.deepEqual(await with_((b) => { b.sessions.find((c) => c.id === ID.shop)!.workspace = "hidden"; }), ["header"], "is hidden");
  assert.deepEqual(await with_((_, two) => { two.butler_of = null; }), ["header"], "an earlier attempt");
  assert.deepEqual(await with_((_, two) => { two.archived = 1; }), ["header"]);
  assert.deepEqual(await with_((b, two) => { b.old_tasks!.push({ ...two, title: "Reused", butler_of: { butler: ID.shop, seq: 7 } }); }), ["header"], "one id for two tasks is neither");
  assert.deepEqual(await with_((b, two) => { b.sessions.push({ ...two, title: "Now a chat", origin: "dashboard", butler_of: null }); }), ["header"], "the list's own row wins");
  assert.deepEqual(await with_((_, two) => { Object.assign(two, { origin: `mirror:${"9".repeat(32)}`, mirror: { node: "9".repeat(32), origin: "butler", project: "/shop" } }); }), ["header"], "a copy");
  assert.deepEqual(await with_((b) => { b.stale = true; }), [], "the saved list from before a restart");
  assert.deepEqual(await with_((b) => { b.old_tasks = "none" as never; }), []);
  assert.deepEqual(await with_(() => {}), ["header", "two"]);
  assert.deepEqual(await with_((_, two) => { two.origin = "device-run:x"; }), ["header"], "a teammate's");
  assert.deepEqual(await with_(() => {}), ["header"], "once told to be a teammate's, it stays that");
});

test("older tasks go with the access, the pairing, and at another machine's answer; silence alone keeps them", async () => {
  const late = () => phone({ [S]: "a month later", [L]: "a month later" });
  const k = await late();
  k.failing.set(S, "sessions"); await k.desktops.refresh();
  assert.deepEqual([k.old().length, k.old(L).length], [2, 2], "a read that broke");
  k.failing.clear(); k.world.impostors.add(S); await k.desktops.refresh();
  assert.deepEqual([k.old().length, k.old(L).length], [0, 2], "another machine answers there");
  k.world.impostors.clear(); await k.desktops.refresh();
  assert.equal(k.old().length, 2);
  await k.to("asks, at run", S, "run");
  assert.deepEqual([k.old().length, k.old(L).length], [0, 2]);
  k.world.desktop(L).removeDevice(); await k.desktops.refresh();
  assert.equal(k.old(L).length, 0);
  const again = await late(), gone = again.desktops.clear(S);
  assert.equal(again.old().length, 0, "at once, before a new pairing is read");
  await gone;
});

/* A chat nobody named is called by the start of its first message, on the list of cc07d702 and of 425b5740 alike. These got theirs from Mystical. */
const FIRST = "named by a first message", hid = (id: string) => `Chat, name not shown (id …${id.slice(-6)})`;
const rawOf = (id: string) => real.steps[FIRST]!.sessions!.body.sessions.find((c) => c.id === id)!;

test("a name taken from a message that Mystical wrote is in no row, no Butler's name and no pin", async () => {
  const k = await phone({ [S]: FIRST, [L]: "answered" }), d = k.desktops.data(), all = JSON.stringify(d);
  for (const id of [ID.moved, ID.copy, ID.report, ID.went, ID.mirrored]) {
    assert.match(rawOf(id).title as string, /^(\[mystical\] A task of yours moved|The device run you sent finished on `HIDDEN-DEVICE`|This chat also ran on another machine)/, "what the desktop sent");
    assert.equal(k.chat(id)?.title, hid(id));
  }
  assert.doesNotMatch(all, /HIDDEN-|yours moved:|#1 “|device run you sent finished on|also ran on another|This runs on/);
  assert.deepEqual([k.chat(ID.moved)?.butler, k.chat(ID.counted)?.task], [{ name: hid(ID.moved) }, { butler: ID.moved, n: 1, of: hid(ID.moved) }]);
  assert.deepEqual([k.chat(ID.short)?.title, k.chat(ID.short)?.butler], [hid(ID.short), { name: "Stock" }], "the short name was given");
  assert.equal(d.butlers.find((b) => b.id === ID.pinned)?.name, hid(ID.pinned));
  assert.equal(k.chat(ID.there)?.title, "Paint it\n\nTwo coats.", "a task's own words stay, the orders behind them go");
});

test("a search finds such a chat by the name that is shown, and never by the one that isn't", async () => {
  const k = await phone({ [S]: FIRST, [L]: "answered" }), finds = (q: string) => k.list(on(S), q).flatMap((i) => (i.t === "chat" ? [NAME.get(i.chat.id)] : [])).sort();
  for (const q of ["HIDDEN-DEVICE", "yours moved:", "#1 “count", "sent finished on", "also ran on", "this runs on"]) assert.deepEqual(finds(q), [], q);
  assert.deepEqual(finds("name not shown"), ["afar", "alike", "copy", "mirrored", "moved", "pinned", "report", "short", "went"]);
  assert.deepEqual([finds("yours moved"), finds("two coats"), finds("stock (").length], [["quoted"], ["there"], 0]);
});

test("a flow's branch, which the desktop makes of such a name, goes where the name goes", async () => {
  const k = await phone({ [S]: FIRST, [L]: "answered" });
  k.change.set(S, (path, b) => { if (path === "sessions") for (const c of b.sessions) c.branch = c.id === ID.moved ? "feat/mystical-a-task-of-yours-moved-1-count" : "feat/basket"; });     // flowbranch.title_slug of it
  await k.desktops.refresh();
  assert.deepEqual([k.chat(ID.moved)?.branch, k.chat(ID.given)?.branch], [undefined, "feat/basket"]);
  assert.deepEqual(k.list(on(S), "moved-1-count").filter((i) => i.t === "chat"), []);
});

/** The slug a flow makes of such a title, and what a desktop says beside it (bridge/paired_titles.py at cf0b8565): both values stay whole, a mark says not to draw them. */
const SLUG = "feat/mystical-a-task-of-yours-moved-1-count", HELD_BRANCH = { branch: SLUG, worktree: "/x/.worktrees/mystical-a-task-of-yours-moved-1-count", branch_visible: false };

test("a branch that the desktop says not to show is in no label and found by no search, also under a title that may be read", async () => {
  const k = await phone({ [S]: FIRST, [L]: FIRST }), find = (q: string, m = S) => k.list(on(m), q).flatMap((i) => (i.t === "chat" ? [i.chat.id] : []));
  k.change.set(S, (path, b) => { if (path === "sessions") Object.assign(b.sessions.find((c) => c.id === ID.given)!, HELD_BRANCH, { title: "Counting Stock", title_visible: true }); });
  k.change.set(L, (path, b) => { if (path === "sessions") Object.assign(b.sessions.find((c) => c.id === ID.given)!, { title: "Laptop's own", branch: SLUG }); });
  await k.desktops.refresh();
  assert.deepEqual([k.chat(ID.given)?.title, k.chat(ID.given)?.branch], ["Counting Stock", undefined]);
  assert.doesNotMatch(JSON.stringify(k.desktops.data().chats.filter((c) => c.machine === S)), /yours-moved/);
  assert.deepEqual([find("yours-moved"), find("counting stock"), find("yours-moved", L)], [[], [ID.given], [ID.given]], "the same id on Laptop, which said nothing of its branch, keeps it");
});

test("a mark never brings anything out, and one that is missing or odd leaves it to the words", async () => {
  for (const mark of [undefined, true, null, 0, "false"]) {
    const k = await phone({ [S]: FIRST, [L]: "answered" }), marks = mark === undefined ? {} : { title_visible: mark, branch_visible: mark };
    k.change.set(S, (path, b) => { if (path === "sessions") for (const c of b.sessions) Object.assign(c, c.id === ID.moved ? { branch: SLUG } : { branch: "feat/basket" }, marks); });
    await k.desktops.refresh();
    assert.deepEqual([k.chat(ID.moved)?.title, k.chat(ID.moved)?.branch], [hid(ID.moved), undefined], String(mark));
    assert.deepEqual([k.chat(ID.given)?.title, k.chat(ID.given)?.branch], [rawOf(ID.given).title, "feat/basket"], String(mark));
  }
});

test("a title that the desktop withheld goes by the id here, and what it sent of the branch stays as it was", async () => {
  const k = await phone({ [S]: FIRST, [L]: "answered" }), now = { branch: SLUG };
  k.change.set(S, (path, b) => { if (path === "sessions") for (const c of b.sessions) if (c.id === ID.moved || c.id === ID.report) Object.assign(c, HELD_BRANCH, now, { title: "untitled", title_visible: false }); });
  await k.desktops.refresh();
  assert.deepEqual([ID.moved, ID.report].map((id) => [k.chat(id)?.title, k.chat(id)?.branch]), [[hid(ID.moved), undefined], [hid(ID.report), undefined]], "two of them are told apart");
  assert.equal(k.chat(ID.moved)?.butler?.name, hid(ID.moved));
  // What pages compare, aim at and review by: the row as the desktop gave it, through the app's own client and guard.
  const row = async () => { const got = await k.app.desktop(S).chats(); assert.ok(got.ok); const c = got.value.sessions.find((x) => x.id === ID.moved)! as unknown as Record<string, unknown>; return [c.branch, c.worktree, c.branch_visible, c.title_visible]; };
  const was = await row(); now.branch = "feat/another";
  assert.deepEqual([was, await row()], [[SLUG, HELD_BRANCH.worktree, false, false], ["feat/another", HELD_BRANCH.worktree, false, false]], "in one folder, on another branch");
});

test("a person's words, a given name, a task's name, places and counts stay as they were", async () => {
  const k = await phone({ [S]: FIRST, [L]: "answered" });
  for (const id of [ID.talk, ID.quoted, ID.given, ID.logged, ID.mirroredTask, ID.counted, ID.plain]) assert.equal(k.chat(id)?.title, rawOf(id).title);
  assert.equal(k.chat(ID.logged)?.title, "[mystical] in the log: drop it", "a task has its name from its Butler, never from a message");
  assert.equal(k.chat(ID.mirroredTask)?.task, undefined, "a copy is still nobody's task");
  // The price: the row doesn't say who named it, so a given name that starts just as Mystical does is held back too.
  assert.equal(k.chat(ID.alike)?.title, hid(ID.alike));
  assert.deepEqual([k.chat(ID.moved)?.project, k.chat(ID.moved)?.workspace, countsIn(k.desktops.data(), at(S)).ask], ["/shop", "default", 0]);
  assert.equal(k.desktops.data().chats.filter((c) => c.machine === S).length, real.steps[FIRST]!.sessions!.body.sessions.length);
  await k.to("asks, at run", S, "run");
  assert.deepEqual(k.desktops.data().chats.filter((c) => c.machine === S), []);
});

test("the tabs of an open chat call it as the sidebar does", () => {
  const see = (id: string) => { const chat = rawOf(id) as unknown as Parameters<typeof makerLabel>[0] & object, title = chat.title!; return { chat, title, now: { chat, title, received: null } }; };
  for (const id of [ID.moved, ID.report, ID.went, ID.mirrored, ID.copy]) {
    const { chat, title, now } = see(id), name = hid(id);
    assert.deepEqual([openLabel(now, null, { ref: { title } }), openLabel(now, chat, { chat: { title: name }, ref: {} }), makerLabel(chat, title)], [name, name, name]);
    assert.match(openName(now, chat, { ref: {} }).spot ?? "", /its name there differs/);
  }
  for (const id of [ID.quoted, ID.given, ID.logged]) {
    const { chat, title, now } = see(id);
    assert.deepEqual([openName(now, chat, { ref: {} }), makerLabel(chat, title)], [{ chat: title }, title]);
  }
});
