/**
 * node --test contract/releaseNotes/releaseNotes.check.ts
 *
 * answers.json is the independent side: the bridge's own handlers wrote it (real_answers.py). The
 * rest is behaviour over the mock.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { NodeLink } from "../../shared/node/index.ts";
import * as r from "../../shared/releaseNotes/index.ts";
import { IDS, manualClock } from "../mock/index.ts";
import { createReleaseNotesDemo, HIDDEN, rawUpdate } from "./mock.ts";

interface Said { name: string; level: string; status: number; body: { notices?: Record<string, unknown>[] } }
const { answers, limits } = JSON.parse(readFileSync(new URL("./answers.json", import.meta.url), "utf8")) as { answers: Said[]; limits: { updates: number; body: number } };
const said = (name: string): Said => { const a = answers.find((x) => x.name === name); assert.ok(a, name); return a; };
const S = IDS.studio, L = IDS.laptop, NOW = 1798185600;
const words = (u: r.Update): string => [u.title, r.sayKind(u), ...u.changes.flatMap((c) => [c.area, c.text, ...r.sayChange(c, "Studio")]), ...r.sayFacts(u, "Studio")].join("\n");

function demo() {
  const clock = manualClock(), { world, notes } = createReleaseNotesDemo({ clock, latencyMs: 0, paired: ["studio", "laptop"] });
  world.desktop(L).setLevel("admin");
  return { world, notes, clock, on: (id: string) => r.createNotesReader(world.link, id, clock.now) };
}
/** A connection that answers when told to. */
function held() {
  const waiting: ((body: unknown, status?: number) => void)[] = [];
  const link: NodeLink = { request: () => new Promise((ok) => { waiting.push((body, status = 200) => ok({ status, body })); }) };
  return { link, waiting };
}
const one = (title: string) => ({ notices: [rawUpdate(1, NOW - 60, title, ["Lists — Faster"])] });

test("the real desktop's answers: only full access, and reading marks nothing", () => {
  assert.deepEqual(["notes at run", "notes at work", "notes at admin", "a route it hasn't got"].map((x) => said(x).status), [403, 403, 200, 404]);
  assert.deepEqual(said("notes again").body, said("notes at admin").body);
  assert.deepEqual(said("notes again").body.notices!.map((n) => n.read), [false, false]);
  assert.deepEqual(limits, { updates: r.MOST.updates, body: r.MOST.body });
  assert.deepEqual(r.readNotes(said("before any update").body, NOW), { updates: [], skipped: 0, full: false });
  const got = r.readNotes(said("notes at admin").body, NOW)!;
  assert.deepEqual(got.updates.map((u) => [u.kind, u.title, u.from, u.to, u.commits, u.rest, u.by, u.at]), [["waiting", "Invented waiting update", "bbbbbbb", "ccccccc", 1, 0, "commits", NOW - 60], ["recorded", "Invented update", "aaaaaaa", "bbbbbbb", 5, 3, "model", NOW]]);
  assert.deepEqual(got.updates[1]!.changes, [{ area: "Lists", text: "Open faster", when: "", place: "settings:appearance", picture: false }, { area: "Answers", text: "Show what you picked", when: "a question was answered", place: null, picture: true }]);
});

test("the mock's rows have the real one's fields", async () => {
  const { world } = demo(), got = await world.link.request({ nodeId: S, method: "GET", path: "/node/api/changelog" });
  const real = said("notes at admin").body, mine = got.body as typeof real;
  assert.deepEqual(Object.keys(mine).sort(), Object.keys(real).sort());
  assert.deepEqual(Object.keys(mine.notices![0]!).sort(), Object.keys(real.notices![0]!).sort());
});

test("a read is one GET of one route, and nothing shown leads out", async () => {
  const { world, on, notes } = demo(), book = on(S), before = JSON.stringify(notes.get(S)!.rows);
  await Promise.all([book.read(), book.read()]);
  assert.deepEqual(world.traffic.map((t) => [t.nodeId, t.method, t.path]), [[S, "GET", "/node/api/changelog"]]);
  assert.equal(JSON.stringify(notes.get(S)!.rows), before);
  const { updates } = book.get().notes!, all = updates.map(words).join("\n");
  assert.equal(updates.length, 47); assert.equal(updates[0]!.kind, "waiting");
  for (const x of [HIDDEN, "://", "example.com", "invented-value", "undefined", "null", "NaN"]) assert.ok(!all.includes(x) && !JSON.stringify(updates).includes(x === "null" ? HIDDEN : x), x);
  assert.match(words(updates[1]!), /Shows when: a login reaches its limit\nOn Studio: Usage in the right rail\nStudio has a picture of it/);
  assert.match(words(updates[0]!), /hadn't taken this update/);
});

test("two desktops with the same numbers stay apart", async () => {
  const { on } = demo(), a = on(S), b = on(L);
  await Promise.all([a.read(), b.read()]);
  assert.deepEqual(b.get().notes!.updates.map((u) => u.title), ["Another machine's update with the same number"]);
  assert.ok(!a.get().notes!.updates.some((u) => u.title.startsWith("Another machine")));
});

test("malformed, oversize and secret input", () => {
  const key = `sk-${"a1".repeat(10)}`, row = (id: number, title: string, lines: string[], meta = {}, more = {}) => rawUpdate(id, NOW - 9, title, lines, meta, more);
  const got = r.readNotes({ notices: [null, 7, {}, row(0, "no number", ["x"]), row(2, "twice", ["x"]), row(2, "twice", ["y"]), row(3, "kind", ["x"], {}, { kind: "done" }), row(4, "", []), row(5, "b", [], {}, { body: 5 }),
    row(6, `Title ${key}`, [`Keys — ghp_${"b".repeat(20)} and ${key}`, "Env — DB_PASSWORD=hunter2 now", "Head — Bearer abcdefgh1234", `Run — ${"0f".repeat(20)}`, "Turn — a\u202eb\u0007c", "<b>Tag</b> [x](javascript:alert(1)) file:///etc/passwd"],
      { from: "../x", to: 5, commits: -1, branch: "a b", rest: "3", ai: "yes", go: ["rail:usage"], when: 5, media: {} }, { at: "soon" }),
    row(7, "t ".repeat(4500), ["w ".repeat(5000)], { go: ["constructor"], when: [{}], media: ["x"] }, { at: NOW + 9999 })] }, NOW)!;
  assert.equal(got.skipped, 9);
  assert.deepEqual(got.updates.map((u) => u.id), [7, 6]);
  const [big, odd] = got.updates as [r.Update, r.Update], all = words(odd);
  for (const x of [key, "ghp_", "hunter2", "abcdefgh1234", "0f0f0f", "\u202e", "\u0007", "etc/passwd"]) assert.ok(!all.includes(x), x);
  assert.deepEqual([odd.from, odd.to, odd.commits, odd.branch, odd.rest, odd.by, odd.at, odd.changes.every((c) => c.place === null && !c.when && !c.picture)], [null, null, null, null, 0, null, null, true]);
  assert.match(all, /time not known[\s\S]*<b>Tag<\/b>[\s\S]*Which commits isn't told/);
  assert.ok(big.cut && big.title.length === r.MOST.title && big.changes[0]!.text.length <= r.MOST.line);
  assert.deepEqual(r.sayChange(big.changes[0]!, "Studio"), []);
  for (const x of [null, [], "x", {}, { notices: {} }]) assert.equal(r.readNotes(x, NOW), null);
  const many = r.readNotes({ notices: Array.from({ length: 300 }, (_, i) => row(i + 1, "t", ["x"])) }, NOW)!;
  assert.deepEqual([many.updates.length, many.full], [50, true]);
});

test("a desktop that doesn't answer leaves what was read, with its time; lost access leaves nothing", async () => {
  const { world, on } = demo(), book = on(S);
  await book.read();
  const at = book.get().at;
  world.down.add("lan"); world.down.add("tailscale");
  await book.read();
  assert.deepEqual([book.get().problem?.kind, book.get().at, book.get().notes?.updates.length], ["unreachable", at, 47]);
  world.down.clear();
  for (const [lose, kind] of [[() => world.desktop(S).setLevel("work"), "access"], [() => world.desktop(S).removeDevice(), "refused"]] as const) {
    lose(); await book.read();
    assert.deepEqual([book.get().problem?.kind, book.get().notes], [kind, null]);
  }
  const other = on(L);
  await other.read(); world.impostors.add(L); await other.read();
  assert.deepEqual([other.get().problem?.kind, other.get().notes], ["wrong_machine", null]);
});

test("older, broken and empty desktops are told apart", async () => {
  const { world, on, notes } = demo(), book = on(S);
  world.desktop(S).lacks.add("changelog"); await book.read();
  assert.equal(book.get().problem?.kind, "unavailable");
  const answer = async (body: unknown, status = 200) => { const h = held(), b = r.createNotesReader(h.link, S, () => NOW * 1000), done = b.read(); h.waiting[0]!(body, status); await done; return b.get(); };
  for (const [body, status] of [[null, 200], ["<html>", 200], [{ notices: "x" }, 200], [{}, 502]] as const) assert.equal((await answer(body, status)).problem?.kind, "desktop");
  world.desktop(S).lacks.clear(); notes.get(S)!.rows = []; await book.read();
  assert.deepEqual([book.get().problem, book.get().notes], [null, { updates: [], skipped: 0, full: false }]);
});

test("a late answer counts for nothing after leaving, closing or a newer question", async () => {
  const h = held(), book = r.createNotesReader(h.link, S, () => NOW * 1000);
  const first = book.read(); book.leave();
  assert.deepEqual([book.get().problem?.kind, book.get().loading], ["left", false]);
  const second = book.read(); h.waiting[1]!(one("New")); await second;
  h.waiting[0]!(one("Old")); await first;
  assert.equal(book.get().notes!.updates[0]!.title, "New");
  book.leave(); assert.equal(book.get().problem, null, "nothing was on its way");
  const third = book.read(); book.close(); h.waiting[2]!(one("Late")); await third; await book.read();
  assert.deepEqual(book.get(), { notes: null, at: 0, problem: null, loading: false });
  assert.equal(h.waiting.length, 3, "a closed one asks nothing");
});

test("every problem has words of its own, and no text from below", () => {
  for (const kind of ["unreachable", "wrong_machine", "address", "not_paired", "access", "not_found", "desktop", "unavailable", "left"] as const) {
    const s = r.sayProblem({ kind, message: HIDDEN }, "Studio"); assert.ok(s.length > 10 && !s.includes(HIDDEN), kind);
  }
});
