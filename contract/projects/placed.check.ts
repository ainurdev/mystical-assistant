/**
 * node --test contract/projects/placed.check.ts
 *
 * A message to a chat that already exists, by where that chat works. placed.json is the independent
 * side: contract/projects/real_placed.py got the rows, the statuses and the places the turns went to
 * from the desktop's own code. Here a desktop gives those rows to the phone, and what leaves is counted.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { queueTargetFrom } from "../../mobile/src/controls/queue.ts";
import { elsewhere } from "../../mobile/src/controls/words.ts";
import { createMystical, type Chat, type LinkRequest, type NodeLink } from "../../shared/node/index.ts";
import { pinWorktrees, turnsOn, type PinStore } from "../../shared/projects/index.ts";

type Obj = Record<string, any>;
interface Went { status: number; error?: string; sent: Obj[]; ran: string[]; queue?: string[] | null }
interface Case { list: Obj | null; page: { status: number; body: Obj }; trees: { status: number; body: Obj }; run: { status: number; error?: string }; sent: Obj[]; ran: string[]; ended: string | null; said?: string[] }
const { desktop: D, other: OTHER, projects, cases, queued, raced, busy, arrived, waited } = JSON.parse(readFileSync(new URL("./placed.json", import.meta.url), "utf8")) as
  { desktop: string; other: string; projects: { base: string; projects: string[] }; cases: Record<string, Case>; queued: Record<string, { item: string[]; sent: Obj[]; ran: string[] }>; raced: Record<string, Went>; busy: Record<string, Went>; waited: Record<string, { status: number | null; before: Obj; after: Obj; ran: string[]; sent: Obj[] }>; arrived: Record<string, Went> };
const SHOP = "/home/you/work/shop";
const of = (name: string): Case => { const c = cases[name]; assert.ok(c, `nothing recorded for "${name}"`); return structuredClone(c); };

/** That desktop, with this one chat. `is` can be changed under the phone; `lose` drops the answer to a prompt. */
function desk(name: string, store?: PinStore) {
  const is = of(name), posts: LinkRequest[] = [], id = (is.page.body.session?.id ?? is.list?.id) as string, set = { lose: false, projects: structuredClone(projects) };
  const link: NodeLink = { async request(r) {
    const sub = r.path.replace("/node/api/", "").split("?")[0]!;
    if (r.method === "POST") {
      posts.push(r);
      if (set.lose) throw Object.assign(new Error("gone"), { code: "no_reply" });
      return sub === "run" && is.run.status !== 200 ? { status: is.run.status, body: { error: is.run.error } } : { status: 200, body: { job_id: "9".repeat(32), session_id: id } };
    }
    if (sub === "projects") return { status: 200, body: set.projects };
    if (sub === "sessions") return { status: 200, body: { sessions: is.list ? [is.list] : [] } };
    if (sub === "git/worktrees") return is.trees;
    if (sub === `sessions/${id}`) return is.page;
    return { status: 404, body: { error: "not found" } };
  } };
  const pins = pinWorktrees(link, store), at = is.page.body.session as Obj;
  const post = (path: string, body: Obj = {}, p = pins) => p.link.request({ nodeId: D, method: "POST", path: `/node/api/${path}`, body: { session_id: id, project: at?.project, prompt: "Go on", ...body } });
  return { is, id, at, pins, posts, link, set, send: (body?: Obj, p = pins) => post("run", body, p), post,
    node: (change: (n: Obj) => void) => { const n = JSON.parse(at.node); change(n); at.node = JSON.stringify(n); } };
}
const why = (t: { ok: boolean; why?: string }) => (t.ok ? "ok" : t.why);
const memory = () => { const kept = new Map<string, string>(); return { kept, getItem: async (k: string) => kept.get(k) ?? null, setItem: async (k: string, v: string) => { kept.set(k, v); } }; };

test("T01 a chat that came back from another machine takes a message, in its own folder", async () => {
  const x = desk("came back"), n = JSON.parse(x.at.node);
  assert.deepEqual([n.id, x.is.list!.node, x.is.ran], ["", "", [SHOP]], "the desktop runs it itself");
  assert.equal((await x.send()).status, 200);
  assert.equal(x.posts.length, 1);
  assert.equal((x.posts[0]!.body as Obj).cwd, undefined);
  assert.deepEqual(await x.pins.mayRun(D, x.id), { ok: true, folder: null, branch: null, basis: "fresh", later: "returned" });
  // Its queue stays shut: nothing in a queued row says that this machine was meant, and it has moved before.
  assert.equal(why(await x.pins.mayQueue(D, x.id)), "returned");
  assert.deepEqual(await queueTargetFrom(x.pins)(D, x.is.list as Chat), { state: "worktree", why: "This chat has worked on another machine before." });
  for (const op of ["enqueue", "resume", "retry", "steer"]) assert.deepEqual(await x.post(`queue/${op}`, { item_id: "q1" }).then((r) => [r.status, (r.body as Obj).why]), [409, "folder_returned"], op);
  assert.deepEqual((await x.post("queue/move", { session_id: "f".repeat(32), to: x.id }).then((r) => [r.status, (r.body as Obj).why])), [409, "folder_returned"]);
  assert.equal(x.posts.length, 1, "none of it left");
  // The desktop's own id means the same.
  const y = desk("came back"); y.node((m) => { m.id = D; });
  assert.equal((await y.send()).status, 200);
});

test("T02 a chat that runs on another machine gets no plain message: nothing a phone can send names the machine", async () => {
  // Changed after the phone looked, and the desktop said 200 to each.
  assert.ok(Object.values(raced).every((x) => x.status === 200));
  assert.equal(raced["on the other machine, back on the desktop by then"]!.ran[0], SHOP, "it ran on the desktop itself");
  assert.equal(raced["on the other machine, in another project by then"]!.sent[0]!.project, "/other");
  for (const name of ["on the other machine", "on the other machine, a Butler's task", "on the other machine, in a folder of its own", "on a machine that isn't paired any more", "on the other machine, made by this phone, at work"]) {
    const x = desk(name), got = await x.send();
    assert.deepEqual([got.status, (got.body as Obj).why, x.posts.length], [410, "unverified", 0], name);
    assert.match((got.body as Obj).error, /works on another machine.*add to its turn/);
    assert.deepEqual([why(await x.pins.mayRun(D, x.id)), why(await x.pins.accept(D, x.id, { folder: x.at.cwd ?? SHOP, branch: null })), await x.pins.known(D, x.id)], ["unverified", "unverified", null], name);
  }
});

test("T03 what a 200 from the desktop came to: no other machine, folder or checkout did the work", () => {
  const unpaired = of("on a machine that isn't paired any more"), gone = of("on the other machine, its own folder gone there");
  assert.deepEqual([unpaired.run.status, unpaired.sent, unpaired.ran, unpaired.ended], [200, [], [], "error"]);
  assert.match(unpaired.said![0]!, /isn't paired any more/);
  assert.deepEqual([raced["on the other machine, not paired by then"]!.sent, raced["on the other machine, not paired by then"]!.ran], [[], []]);
  // One request left, with that folder named. The other machine's refusal is played there, and is its real route's in `arrived`.
  assert.deepEqual([gone.run.status, gone.sent.length, gone.sent[0]!.cwd, gone.ran, gone.ended], [200, 1, "/home/you/there/.worktrees/till/help", [], "error"]);
  assert.match(gone.said![0]!, /didn't run this turn.*is gone there/);
  assert.deepEqual([arrived["its folder named"]!.status, arrived["its folder named"]!.ran], [410, []]);
  assert.deepEqual([arrived["no folder named"]!.status, arrived["no folder named"]!.ran], [200, [SHOP]], "a worktree nobody named slides into the main checkout there");
});

test("T04 a busy chat: a plain send queues nothing, and words for its turn go into that very turn", async () => {
  for (const who of ["a task", "a Butler"]) {
    const at = (what: string) => busy[`${who}, ${what}`]!;
    assert.deepEqual([at("the phone's plain send").status, at("the phone's plain send").sent], [409, []], who);
    assert.deepEqual([at("the phone adds to that turn").status, at("the phone adds to that turn").sent[0]!.turn], [200, "9".repeat(32)], who);
    assert.deepEqual([at("the phone changes its machine while it runs").status, at("the managing desktop changes its machine while it runs").status], [403, 400], `${who}: it can't go elsewhere under that turn`);
    assert.deepEqual([at("the phone adds to a turn that is over").status, at("the phone adds to a turn that is over").sent], [409, []], `${who}: and starts no new one`);
  }
  assert.deepEqual([busy["a task, queued on the managing desktop"]!.queue, busy["a Butler, queued on the managing desktop"]!.queue], [["queued"], ["done"]], "a Butler takes it into its turn, a task lets it wait");
  const x = desk("on the other machine, a Butler's task"), turn = "9".repeat(32);
  assert.equal((await x.pins.link.request({ nodeId: D, method: "POST", path: `/node/api/run/${turn}/steer`, body: { text: "Also this" } })).status, 200);
  assert.deepEqual(x.posts.map((r) => [r.path, r.body]), [[`/node/api/run/${turn}/steer`, { text: "Also this" }]], "the phone sends it, once and as it is");
});

test("T05 a copy takes nothing, and neither does a row nobody can read", async () => {
  const copy = desk("a copy of the other machine's");
  assert.equal(copy.is.run.status, 403, "the desktop says no as well: one hop");
  const got = await copy.send();
  assert.deepEqual([got.status, copy.posts.length], [410, 0]);
  assert.match((got.body as Obj).error, /copy of a chat on another machine/);
  for (const node of ["{", "[]", "null", "7", '"x"', "laptop", OTHER, '{"id":7}', "{}", 7, true, {}, []]) {
    const x = desk("on the other machine");
    x.at.node = node;
    const no = await x.send();
    assert.deepEqual([no.status, (no.body as Obj).why, x.posts.length], [410, "unverified", 0], JSON.stringify(node));
    assert.equal((await x.post("queue/enqueue", { text: "Later" })).status, 409, JSON.stringify(node));
  }
  const wrong = desk("on the other machine"); wrong.at.id = "1".repeat(32);
  assert.equal(why(await wrong.pins.mayRun(D, wrong.id)), "unverified", "another chat came back");
});

test("T06 access: no look, no message to another machine, also with an old pin", async () => {
  const x = desk("on the other machine, made by this phone, at run"); // the desktop would take it, and won't say where it goes
  assert.deepEqual([x.is.page.status, x.is.run.status], [403, 200]);
  assert.deepEqual([(await x.send()).status, x.posts.length], [410, 0]);
  const y = desk("on the desktop");
  assert.equal((await y.send()).status, 200);
  y.at.node = of("on the other machine").page.body.session.node;
  assert.equal(why(await y.pins.mayRun(D, y.id)), "unverified");
  y.is.page = { status: 403, body: { error: "no" } };
  assert.equal((await y.send()).status, 410, "what was saved of it doesn't count any more");
  // An outside project's own folder is never good on what was saved: its owner can take the leave back.
  const z = desk("a project outside");
  assert.equal((await z.send()).status, 200);
  z.is.page = { status: 403, body: { error: "no" } };
  assert.deepEqual([(await z.send()).status, z.posts.length], [410, 1]);
  const shut = desk("on the other machine"); shut.is.page = { status: 401, body: { error: "unpaired" } };
  assert.deepEqual([(await shut.send()).status, shut.posts.length], [401, 0]);
});

test("T07 one tap is one message, and a lost answer sends no second", async () => {
  for (const name of ["came back", "a folder inside a worktree"]) {
    const x = desk(name);
    x.set.lose = true;
    const got = await createMystical({ link: x.pins.link, pairing: {} as never }).desktop(D).send({ chatId: x.id, project: x.at.project, prompt: "Go on", key: "draft-0001" });
    assert.ok(!got.ok && got.problem.kind === "uncertain", name);
    assert.equal(x.posts.length, 1, name);
    x.set.lose = false;
    assert.equal(why(await x.pins.mayRun(D, x.id)), "ok");
    assert.equal(x.posts.length, 1, "connected again, looking sends nothing");
  }
});

test("T08 the queue stays shut for another machine and for a worktree: a queued prompt goes where the chat is by then", async () => {
  for (const q of Object.values(queued)) assert.deepEqual(q.item, [], "its row names no machine and no folder");
  assert.deepEqual(queued["on the other machine, back on the desktop by then"]!.ran, [SHOP]);
  assert.equal(queued["on the other machine, in another project by then"]!.sent[0]!.project, "/other");
  assert.deepEqual(queued["in a worktree, gone by then"]!.ran, [SHOP]);
  const far = queued["a copy, from the managing desktop's own queue"]!.sent[0]!;
  assert.deepEqual([far.cwd, far.session], [null, "c".repeat(32)], "nor does the managing desktop's own queue name a folder");
  for (const name of ["on the other machine", "on the other machine, a Butler's task", "on the other machine, in a folder of its own", "a folder inside a worktree", "a folder inside the project"]) {
    const x = desk(name);
    for (const op of ["enqueue", "resume", "retry", "steer"]) assert.equal((await x.post(`queue/${op}`, { item_id: "q1" })).status, 409, `${name}: ${op}`);
    assert.equal((await x.post("queue/move", { session_id: "f".repeat(32), to: x.id })).status, 409, name);
    assert.equal(x.posts.length, 0, name);
    assert.notEqual((await queueTargetFrom(x.pins)(D, x.is.list as Chat)).state, "exact", name);
  }
});

test("T09 a folder inside a checkout takes a message, named, so that the desktop looks once more", async () => {
  for (const [name, branch] of [["a folder inside the project", null], ["a folder inside a worktree", "wt/tidy"], ["a folder inside a project outside", null]] as const) {
    const x = desk(name);
    assert.deepEqual([x.is.run.status, x.is.ran], [200, [x.at.cwd]], name);
    assert.equal((await x.send()).status, 200, name);
    assert.deepEqual(x.posts.map((r) => (r.body as Obj).cwd), [x.at.cwd], name);
    assert.deepEqual(await x.pins.mayRun(D, x.id), { ok: true, folder: x.at.cwd, branch, basis: "fresh", later: "within" }, name);
  }
  assert.deepEqual(of("a folder inside the project, gone and not named").ran, [SHOP], "unnamed, it would slide into the main checkout");
  const gone = desk("a folder inside the project, gone");
  assert.equal((await gone.send()).status, 410);
  assert.equal((gone.posts[0]!.body as Obj).cwd, `${SHOP}/packages/till-gone`, "named: the desktop's own no");
});

test("T10 any other folder takes nothing", async () => {
  const tree = "/home/you/work/.worktrees/shop/tidy";
  for (const cwd of ["/etc", "/home/you", "/home/you/work", "/home/you/work/shopping", "/home/you/work/other/x", `${SHOP}/../other`, `${SHOP}/./packages`, `${SHOP}/packages/`, `${SHOP}//packages`, `${SHOP}/.git/hooks`,
    `${SHOP}/.claude/worktrees/old`, `${SHOP}/.worktrees/old/src`, `${tree}-gone`, `${tree}-gone/packages`, "packages/till", ""]) {
    const x = desk("a folder inside the project");
    x.at.cwd = cwd;
    assert.deepEqual([(await x.send()).status, x.posts.length], [410, 0], cwd);
  }
  // Another project is in between: whose folder that is isn't clear.
  const x = desk("a folder inside the project");
  x.set.projects.projects.push("/shop/packages");
  assert.deepEqual([(await x.send()).status, x.posts.length], [410, 0]);
  // Inside a worktree no device may use.
  const y = desk("a folder inside a worktree");
  y.is.trees.body.worktrees.find((t: Obj) => t.path === tree).rel = null;
  assert.equal(why(await y.pins.mayRun(D, y.id)), "outside");
  // It was in a worktree inside the checkout, and only the checkout is around it now.
  const z = desk("a folder inside the project"), inner = `${SHOP}/packages`;
  z.is.trees.body.worktrees.push({ path: inner, branch: "wt/in", head: "1", detached: false, is_main: false, rel: "/shop/packages" });
  assert.equal(why(await z.pins.mayRun(D, z.id)), "ok");
  z.is.trees.body.worktrees.pop();
  assert.equal(why(await z.pins.mayRun(D, z.id)), "gone");
});

test("T11 a project outside takes a message only while its desktop allows it", async () => {
  const x = desk("a project outside", memory());
  assert.equal((await x.send()).status, 200);
  assert.equal((x.posts[0]!.body as Obj).cwd, x.at.cwd, "named, so leave taken back in between is a no");
  const shut = of("a project outside, not allowed any more");
  assert.deepEqual([shut.trees.status, shut.run.status, of("a project outside, not allowed any more and not named").ran], [400, 410, [x.at.cwd]], "unnamed, the desktop works there all the same");
  x.is.trees = shut.trees;
  assert.equal(why(await x.pins.mayRun(D, x.id)), "outside");
  assert.deepEqual([(await x.send()).status, x.posts.length], [410, 1]);
});

test("T12 whose machine runs it, from a list's row and from a page", () => {
  const at = (row: Obj) => turnsOn(row, D);
  for (const c of ["came back", "on the desktop", "a project outside"]) assert.deepEqual([at(of(c).list!), at(of(c).page.body.session)], ["here", "here"], c);
  for (const c of ["on the other machine", "on the other machine, a Butler's task"]) assert.deepEqual([at(of(c).list!), at(of(c).page.body.session)], ["away", "away"], c);
  for (const [name, c] of Object.entries(cases)) for (const row of [c.list, c.page.body.session]) if (row) assert.equal(elsewhere(row as Chat), at(row) !== "here", name);
  assert.equal(elsewhere(of("came back").page.body.session as Chat), false, "its turns are the desktop's own");
  assert.deepEqual([at(of("a copy of the other machine's").list!), at(of("a copy of the other machine's").page.body.session)], ["copy", "copy"]);
});

test("T13 what a named folder doesn't close: the desktop looks at it before its relevance check, and not again", async () => {
  const at = (what: string) => raced[what]!, tree = "/home/you/work/.worktrees/shop/late";
  assert.deepEqual(at("in a project outside, not allowed any more by then").ran, ["/home/you/elsewhere/notes"], "leave taken back meanwhile: it still ran there");
  assert.deepEqual(at("in a worktree, in another checkout by then").ran, [SHOP]);
  assert.deepEqual(at("in a worktree, removed by then").ran, [SHOP]);
  assert.deepEqual(at("in a worktree, on another branch by then").ran, [tree], "the right folder, on another branch");
  assert.deepEqual([at("came back, on the other machine again by then").ran, at("came back, on the other machine again by then").sent[0]!.project], [[], "/till"]);
  // What changed before the phone's last read never leaves the phone.
  for (const [name, change] of [["a project outside", (x: ReturnType<typeof desk>) => { x.is.trees = of("a project outside, not allowed any more").trees; }], ["a folder inside a worktree", (x: ReturnType<typeof desk>) => { x.at.cwd = SHOP; }],
    ["came back", (x: ReturnType<typeof desk>) => { x.at.node = of("on the other machine").page.body.session.node; }]] as const) {
    const x = desk(name);
    assert.equal((await x.send()).status, 200, name);
    change(x);
    assert.deepEqual([(await x.send()).status, x.posts.length], [410, 1], name);
  }
});

test("T14 what Wait does at a usage limit: it takes the question away. The desktop goes on at the reset with or without it", () => {
  for (const who of ["on the desktop", "came back", "a folder inside the project"]) {
    const yes = waited[`${who}, answered Wait`]!, none = waited[`${who}, not answered`]!, stay = waited[`${who}, kept stopped`]!;
    assert.deepEqual([yes.status, none.status, stay.status], [200, null, 200], who);
    assert.deepEqual([yes.before.offer, yes.after.offer], [true, false], `${who}: only the offer goes`);
    assert.deepEqual({ ...yes.after, offer: true }, yes.before, `${who}: the time and the login stay`);
    assert.ok(yes.ran.length === 1, who); assert.deepEqual(yes.ran, none.ran, `${who}: it goes on either way`);
    assert.deepEqual([stay.after, stay.ran], [{}, []], `${who}: only this ends it`);
  }
  const gone = waited["a folder inside the project, gone by the reset, not answered"]!;
  assert.deepEqual(gone.ran, [SHOP], "it went on in the main checkout, and nobody was asked");
  assert.deepEqual([waited["came back, away again by the reset, not answered"]!.ran, waited["came back, away again by the reset, not answered"]!.sent.length], [[], 1], "it went on at the other machine");
});
