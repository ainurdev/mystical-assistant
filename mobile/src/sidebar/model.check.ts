/* node --import ./shared/themes/extless.mjs --test 'mobile/src/sidebar/*.check.ts' */
import assert from "node:assert/strict";
import { test } from "node:test";
import { ageOf, buildList, tidy, asksIn, connectionLine, countsIn, DEFAULT_PREFS, editorLine, emptyLine, ownWorktree, pluginAsks, scopeOf, toPrefs, type Item } from "./model";
import { HOME, leaveMachine, pushSheet, showChat, showDetail, stepBack } from "./nav";
import type { Chat, Machine, SidebarData, SidebarPrefs } from "./types";

const ws = [{ id: "default", name: "Default" }, { id: "home", name: "Home" }];
const m = (id: string, state: Machine["state"] = "online"): Machine => ({ id, name: id, state, workspaces: ws });
const chat = (machine: string, id: string, o: Partial<Chat> = {}): Chat =>
  ({ machine, id, workspace: "default", project: "/api", title: id, lane: "idle", at: 100, ...o });
const project = (machine: string) => ({ machine, workspace: "default", id: "/api", name: "api" });
const data = (o: Partial<SidebarData>): SidebarData => ({ machines: [m("a"), m("b")], projects: [], chats: [], butlers: [], ...o });
const list = (raw: SidebarData, p: Partial<SidebarPrefs> = {}, find = "", transcripts?: Parameters<typeof buildList>[0]["transcripts"]) => {
  const d = tidy(raw);
  const prefs = { ...DEFAULT_PREFS, ...p };
  return buildList({ data: d, prefs, scope: scopeOf(d.machines, prefs), find, transcripts });
};
const shape = (items: Item[]) => items.map((i) =>
  i.t === "group" ? `${i.machine}/${i.workspace}` : i.t === "chat" ? i.chat.id : i.t === "lane" ? `[${i.lane}]` : i.t === "project" ? `{${i.project.machine}:${i.project.name}}` : `(${i.t})`);

test("All splits by desktop and workspace and never merges two of the same name", () => {
  const d = data({
    projects: [project("a"), project("b")],
    chats: [chat("b", "b1"), chat("a", "a1"), chat("a", "a2", { workspace: "home" })],
  });
  assert.deepEqual(shape(list(d, { tab: "recent" })), ["a/Default", "a1", "a/Home", "a2", "b/Default", "b1"]);
  assert.deepEqual(shape(list(d, { tab: "projects" })), ["a/Default", "{a:api}", "a1", "a/Home", "{a:api}", "a2", "b/Default", "{b:api}", "b1"]);
  const keys = list(d, { tab: "projects" }).map((i) => i.key);
  assert.equal(new Set(keys).size, keys.length, "a repeated key would drop a row");
});

test("a new chat gets a worktree by default, and never in a place to talk", () => {
  const repo = project("a"), talk = { ...repo, id: "/.mystical-chats/general-chat", talk: true as const }, low = { ...m("a"), canWorktree: false };
  assert.deepEqual([ownWorktree(m("a"), repo), ownWorktree(m("a"), repo, false), ownWorktree(low, repo, true)], [true, false, false]);
  assert.deepEqual([ownWorktree(m("a"), talk), ownWorktree(m("a"), talk, true)], [false, false]);
  // The sheet keeps one pick while you go from a repository to a place to talk and back: it means nothing there, and holds again here.
  for (const [picked, here] of [[undefined, true], [true, true], [false, false]] as const) {
    assert.deepEqual([repo, talk, repo].map((p) => ownWorktree(m("a"), p, picked)), [here, false, here]);
  }
});

test("one desktop lists its picked workspace, without headings", () => {
  const d = data({ chats: [chat("a", "a1"), chat("a", "a2", { workspace: "home" }), chat("b", "b1", { workspace: "home" })] });
  assert.deepEqual(shape(list(d, { machine: "a", tab: "recent", workspaces: { a: "home" } })), ["a2"]);
  assert.deepEqual(shape(list(d, { machine: "a", tab: "recent", workspaces: { b: "home" } })), ["a1"]);
});

test("a stale pick falls back, and a single desktop is always picked", () => {
  const at = (ms: Machine[], p: Partial<SidebarPrefs>) => scopeOf(ms, { ...DEFAULT_PREFS, ...p });
  assert.deepEqual(at([m("a"), m("b")], { machine: "gone" }), { machine: null, workspace: null });
  assert.deepEqual(at([m("a")], {}), { machine: "a", workspace: "default" });
  assert.deepEqual(at([{ ...m("a"), workspace: "home" }], { workspaces: { a: "deleted" } }), { machine: "a", workspace: "home" });
});

test("a desktop that doesn't answer never claims a chat is running", () => {
  const d = data({ machines: [m("a"), m("b", "offline")], chats: [chat("a", "a1", { lane: "work" }), chat("b", "b1", { lane: "work" }), chat("b", "b2", { lane: "ask" })] });
  assert.deepEqual(shape(list(d)), ["[ask]", "b/Default", "b2", "[work]", "a/Default", "a1", "[lost]", "b/Default", "b1"]);
  assert.deepEqual(countsIn(d, { machine: null, workspace: null }), { ask: 1, done: 0, work: 1 });
});

test("search: titles first, then what was said, and a late answer is left out", () => {
  const d = data({ chats: [chat("a", "a1", { title: "Fix refunds" }), chat("a", "a2")] });
  const hit = { machine: "a", id: "a2", workspace: "default", project: "/api", title: "a2", at: 1, snippet: "…refund twice", turn: "t1", seq: 3 };
  const got = list(d, {}, "Refund", { query: "refund", loading: false, hits: [{ ...hit, id: "a1" }, hit] });
  assert.deepEqual(shape(got), ["a/Default", "(head)", "a1", "(head)", "a2"]);
  const last = got.at(-1)!;
  assert.ok(last.t === "chat" && last.target?.turn === "t1" && last.target.q === "Refund");
  assert.deepEqual(shape(list(d, {}, "refu", { query: "refund", loading: false, hits: [hit] })), ["a/Default", "(head)", "a1"]);
});

test("plugin chats stay under Plugins; a chat of an unlisted project still shows", () => {
  const d = data({ machines: [m("a")], chats: [chat("a", "j", { plugin: "Rivendell" }), chat("a", "x", { project: "/new/one" })] });
  assert.deepEqual(shape(list(d, { tab: "plugins" })), ["(head)", "j"]);
  assert.deepEqual(shape(list(d, { tab: "projects" })), ["{a:one}", "x"]);
});

test("a plugin chat that waits is counted once, on its own tab, first in it, and in its own workspace", () => {
  const job = (machine: string, id: string, o: Partial<Chat> = {}) => chat(machine, id, { plugin: "Rivendell jobs", ...o });
  const d = data({ chats: [job("a", "new", { at: 900, starred: true }), job("a", "asks", { at: 1, lane: "ask" }), chat("a", "mine", { lane: "ask" }), job("a", "asks2", { workspace: "home", lane: "ask" }), job("b", "asks", { lane: "ask" }), job("b", "unseen", { lane: undefined })] });
  const at = (machine: string | null, workspace: string | null = "default") => [countsIn(d, { machine, workspace }).ask, pluginAsks(d, { machine, workspace }), asksIn(d, { machine, workspace })];
  assert.deepEqual([at("a"), at("a", "home"), at("b"), at(null, null)], [[1, 1, 2], [0, 1, 1], [0, 1, 1], [1, 3, 4]]);
  assert.deepEqual(shape(list(d, { machine: "a", tab: "plugins" })), ["(head)", "asks", "new"]);
  for (const tab of ["attention", "recent", "projects"] as const) assert.deepEqual(shape(list(d, { machine: "a", tab })).filter((x) => /^(new|asks|mine)/.test(x)), ["mine"]);
  assert.deepEqual(shape(list(d, { machine: "a" }, "asks")), ["(head)", "asks"], "a search finds it too");
});

test("an editor's activity is told as recent, only while its desktop answers and the list is new", () => {
  const c = chat("a", "x", { editor: { state: "recent", read: 1000 } });
  assert.equal(editorLine(c, m("a"), 1010), "Recently active in an editor or terminal");
  assert.equal(editorLine({ ...c, editor: { state: "working", read: 1000 } }, m("a"), 1010), "At work in an editor or terminal");
  assert.deepEqual([editorLine(c, m("a"), 1060), editorLine(c, m("a", "offline"), 1010), editorLine(c, m("a", "connecting"), 1010), editorLine(c, undefined, 1010), editorLine(chat("a", "y"), m("a"), 1010)], ["", "", "", "", ""]);
});

test("a desktop that holds its chats back says so, and never passes for empty or idle", () => {
  const own: Machine = { ...m("a"), lists: "own" };
  assert.deepEqual(shape(list(data({ machines: [own] }))), ["(limit)"]);
  assert.match(emptyLine({ data: data({ machines: [own] }), prefs: DEFAULT_PREFS, scope: scopeOf([own], DEFAULT_PREFS), find: "" }, list(data({ machines: [own] }))), /This phone hasn't started/);
  const d = data({ machines: [own, m("b")], chats: [chat("a", "same"), chat("b", "same", { lane: undefined })] });
  assert.deepEqual(shape(list(d, { tab: "recent" })), ["a/Default", "same", "b/Default", "same", "(limit)"]);
  assert.deepEqual(shape(list(d)), ["[unknown]", "[idle]", "(limit)"]);
});

test("nothing of a desktop that isn't paired shows, and an unlisted workspace can be picked", () => {
  const pin = { machine: "gone", id: "b", workspace: "default", project: "/api", name: "B", line: "", needs: 1, state: "ask" as const };
  const d = tidy(data({ chats: [chat("gone", "x", { lane: "ask" }), chat("a", "a1", { workspace: "new" })], butlers: [pin], projects: [project("gone")] }));
  assert.deepEqual(shape(list(d, { tab: "recent" })), ["a/new", "a1"]);
  assert.equal(countsIn(d, { machine: null, workspace: null }).ask, 0);
  assert.equal(scopeOf(d.machines, { ...DEFAULT_PREFS, machine: "a", workspaces: { a: "new" } }).workspace, "new");
});

test("an empty list says why", () => {
  const line = (d: SidebarData) => emptyLine({ data: d, prefs: DEFAULT_PREFS, scope: scopeOf(d.machines, DEFAULT_PREFS), find: "" }, list(d));
  assert.match(line(data({ machines: [m("a", "offline")] })), /Can't reach a/);
  assert.equal(line(data({ machines: [m("a")] })), "No chats here yet.");
  assert.equal(line(data({ chats: [chat("a", "a1")] })), "");
});

test("ages and connection lines", () => {
  const now = new Date(2026, 11, 25, 12).getTime() / 1000, day = 86400;
  assert.deepEqual([5, 240, 7200, day + 60, 3 * day, 13 * day, 400 * day].map((s) => ageOf(now - s, now)),
    ["now", "4 min", "2 h", "Yesterday", "Tuesday", "12 Dec", "20 Nov 2025"]);
  assert.equal(connectionLine({ ...m("a", "offline"), seen: now - 2520 }, now), "Can't reach it, last seen 42 min ago");
});

test("stored prefs of any shape read back whole", () => {
  assert.deepEqual(toPrefs(null), DEFAULT_PREFS);
  assert.deepEqual(toPrefs({ tab: "council", shut: [1, "x"], workspaces: { a: 2, b: "home" } }), { ...DEFAULT_PREFS, shut: ["x"], workspaces: { b: "home" } });
});

test("Back undoes one step at a time and leaves only from the sidebar", () => {
  let s = pushSheet(pushSheet(showDetail(showChat(HOME, { machine: "a", id: "1" }), "git"), { k: "settings" }), { k: "pairing" });
  const seen: string[] = [];
  for (let n = stepBack(s); n; n = stepBack(s)) { s = n; seen.push(`${s.sheets.length}${s.detail ?? "-"}${s.chat ? "c" : "-"}`); }
  assert.deepEqual(seen, ["1gitc", "0gitc", "0-c", "0--"]);
  const both = pushSheet(pushSheet(showChat(HOME, { machine: "a", id: "1" }), { k: "settings" }), { k: "machine", id: "a" });
  assert.deepEqual(leaveMachine(both, "a"), { chat: null, detail: null, sheets: [{ k: "settings" }] });
  assert.equal(leaveMachine(both, "b"), both);
  assert.equal(showDetail(HOME, "git"), HOME, "no panel without a chat");
});
