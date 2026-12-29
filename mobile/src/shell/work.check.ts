/* node --import ./shared/themes/extless.mjs --test mobile/src/shell/work.check.ts
   Files and Git over the app's own link, for the open chat's folder: never the main checkout instead, nothing written to
   a desktop as it is, and nothing left on the phone once it may not look there any more. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { addFiles, demoFiles } from "../../../contract/files/mock.ts";
import { addGit, demoGit, PROPOSED } from "../../../contract/git/mock.ts";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS, manualClock } from "../../../contract/mock/index.ts";
import { addProjects, demoProjects } from "../../../contract/projects/mock.ts";
import type { Contact } from "../../../shared/deviceRuns/index.ts";
import { createEdits, createFilesClient } from "../../../shared/files/index.ts";
import { createGitClient, createGitMemory, sayFetch, sayOpen, saySettled } from "../../../shared/git/index.ts";
import { createMystical, withholdReceived, type Chat } from "../../../shared/node/index.ts";
import { pinWorktrees } from "../../../shared/projects/index.ts";
import { createSessions, type Snapshot } from "../../../shared/sessions/index.ts";
import { quietLink, ruleless } from "../data/quiet.ts";
import { workplace } from "./work.ts";

const S = IDS.studio, WT = "/home/you/work/.worktrees/shop/wt-checkout", FIX = "/home/you/work/.worktrees/shop/fix-rounding";
const breathe = async () => { for (let i = 0; i < 60; i++) await new Promise((r) => setImmediate(r)); };
const ok = <T,>(r: { ok: true; value: T } | { ok: false; problem: { kind: string; message: string } }): T => { assert.ok(r.ok, r.ok ? "" : `${r.problem.kind}: ${r.problem.message}`); return r.value; };
const kind = (r: { ok: boolean; problem?: { kind: string } }) => r.problem?.kind;

function setup(o: { unreleased?: boolean } = {}) {
  const clock = manualClock(), world = createMockWorld(demoDesktops(), { clock, latencyMs: 0 }), { grant, code } = DEMO_PAIRING.studio;
  world.desktop(S).openCode(grant, code, true);
  world.pairNow(S, grant);
  const projects = addProjects(world, demoProjects()), git = addGit(world, demoGit()).get(S)!, files = addFiles(world, demoFiles({ saves: true })).get(S)!;
  const had = new Map<string, string>(), storage = { getItem: async (k: string) => had.get(k) ?? null, setItem: async (k: string, v: string) => void had.set(k, v), removeItem: async (k: string) => void had.delete(k), getAllKeys: async () => [...had.keys()] };
  const link = ruleless(pinWorktrees(withholdReceived(quietLink(world.link, o.unreleased)), storage).link), app = createMystical({ link, pairing: world.pairing });
  const sessions = createSessions({ app, storage, clock: { now: clock.now, sleep: () => new Promise<void>(() => {}) } }), memory = createGitMemory(storage), edits = createEdits();
  const posts = () => world.traffic.filter((r) => r.method === "POST" && /api\/(git|files|github)/.test(r.path)).map((r) => r.path.replace("/node/api/", ""));
  return { world, projects, git, files, app, sessions, memory, edits, posts, storage, F: createFilesClient(link, S), G: createGitClient(link, S, { memory, ...(o.unreleased ? { proposed: PROPOSED } : {}) }) };
}

test("the folder is the open chat's own, by its desktop's words, and access decides before anything is read", async () => {
  const k = setup(), who = await k.app.desktop(S).connect(), s = await k.sessions.session(S, IDS.longChat);
  assert.ok(who.ok);
  await breathe();
  const now = s.getSnapshot(), fine: Contact = { desktop: who.value, problem: null, readAt: 1 }, at = (c: Contact = fine, n: Partial<Snapshot> = {}, row: Chat | null = null) => workplace("Studio", c, { ...now, ...n }, row);
  assert.deepEqual(at(), { ok: true, level: "admin", folder: WT });
  const moved = { ...now.chat!, work_cwd: FIX } as Chat;
  assert.equal((at(fine, { chat: moved }) as { folder: string }).folder, FIX, "where its agent works by now");
  // Its list row alone says that it is a copy, or that its folder is gone. Another chat's row says nothing.
  for (const more of [{ missing: true }, { mirror: { node: "x" } }]) {
    assert.equal((at(fine, {}, { ...now.chat!, ...more }) as { folder: null }).folder, null);
    assert.equal((at(fine, {}, { ...now.chat!, ...more, id: "another" }) as { folder: string }).folder, WT);
  }
  for (const p of [{ kind: "wrong_machine" }, { kind: "address" }, { kind: "access" }, { kind: "not_paired" }, { kind: "refused", why: "unpaired" }]) assert.equal(at({ ...fine, problem: { message: "", ...p } as Contact["problem"] }).ok, false, p.kind);
  assert.equal(at({ ...fine, problem: { kind: "unreachable", message: "" } }).ok, true, "silence takes nothing away");
  assert.equal(at({ ...fine, desktop: null }).ok, false);
  assert.equal(at({ ...fine, desktop: { ...who.value, rights: { ...who.value.rights, level: "run" } } }).ok, false);
  for (const n of [{ access: "received" }, { access: "mirror" }, { access: "none" }, { access: "unknown" }, { received: "unplaced" }, { received: "device_run" }, { chat: null }] as Partial<Snapshot>[]) assert.equal(at(fine, n).ok, false, JSON.stringify(n));
  assert.equal(workplace("Studio", fine, null, null).ok, false);
});

test("a file Git names opens there, or says why not; the main checkout's never comes instead", async () => {
  const k = setup(), place = ok(await k.G.locate({ project: "/shop", folder: FIX })), state = ok(await k.G.read(place));
  assert.ok(state.files.some((f) => f.path === "src/basket.ts"));
  const target = { place, path: "src/basket.ts" }, file = ok(await k.F.exact(target, "/shop"));
  assert.match(file.kind === "text" ? file.text : "", /Studio, fix\/rounding/);
  k.projects.get(S)!.removeThere("/shop", "fix/rounding");
  for (const got of [await k.F.exact(target, "/shop"), await k.F.open("/shop", FIX), await k.G.read(place)]) assert.ok(["moved", "stale"].includes(kind(got)!), kind(got));
  assert.equal(kind(await createFilesClient({ request: async () => assert.fail("asked") }, IDS.laptop).exact(target, "/shop")), "invalid", "another desktop isn't even asked");
  assert.equal(kind(await k.F.exact(target, "/notes")), "invalid");
});

test("a desktop as it is: a save and a Git change send nothing, also where it says it could", async () => {
  const k = setup(), open = ok(await k.F.open("/shop", FIX)), file = ok(await k.F.read(open.place, "src/basket.ts"));
  assert.ok(open.saves && file.kind === "text");
  assert.equal((await k.F.save(file, "other", { confirmed: true })).ok, false);
  k.git.checked = true;
  const s = ok(await k.G.read(ok(await k.G.locate({ project: "/shop", folder: FIX }))));
  for (const d of [{ do: "commit", what: "staged", message: "x" }, { do: "push" }, { do: "stage", files: s.files }, { do: "discard", file: s.files[0]! }] as const) assert.equal(kind(await k.G.review(s, d)), "unbound", d.do);
  assert.deepEqual([k.posts(), k.files.saved, k.git.ran], [[], [], []]);
});

test("nothing asks the remote but a yes to what it does there, and one yes asks once", async () => {
  const k = setup(), place = ok(await k.G.locate({ project: "/shop", folder: FIX }));
  await k.G.read(place); await k.G.history(place); await k.G.branches("/shop"); await k.F.open("/shop", FIX);
  assert.deepEqual(k.posts(), []);
  const said = JSON.stringify(sayFetch(place, "Studio"));
  for (const w of [/contacts .*remote over the network/, /All worktrees of \/shop share/, /own sign-in/]) assert.match(said, w);
  k.world.lose("reply", (r) => r.path.endsWith("git/fetch"));
  assert.equal(kind(await k.G.fetch(place, ok(await k.G.read(place)).fetchedAt)), "uncertain");
  await breathe();
  assert.deepEqual(k.posts(), ["git/fetch"], "a lost answer isn't asked again");
});

test("a fetch without an answer stays open over a restart, as in the app: only a person's look ends it", async () => {
  for (const lost of ["reply", "request"] as const) {
    const k = setup(), s = ok(await k.G.read(ok(await k.G.locate({ project: "/shop", folder: FIX })))), place = s.place;
    k.world.lose(lost, (r) => r.path.endsWith("git/fetch"));
    assert.equal(kind(await k.G.fetch(place, s.fetchedAt)), "uncertain");
    const again = createGitClient(k.world.link, S, { memory: createGitMemory(k.storage) }), sent = k.posts().length;
    assert.equal(kind(await again.fetch(place, null)), "held", "held also before anything was read");
    const now = ok(await again.read(place));
    assert.equal(again.open(place)?.do, "fetch");
    assert.match(sayOpen(again.open(place)!, "Studio"), /Asking the remote got no answer from Studio/);
    assert.equal(kind(await again.fetch(place, now.fetchedAt)), "held");
    const seen = ok(await again.settle(place));
    assert.equal(seen.outcome, lost === "reply" ? "unknown" : "not_seen", "never a claim that it was this one");
    assert.match(saySettled(seen, "Studio"), lost === "reply" ? /has been to the remote since.*isn't certain/ : /no sign of it.*Nothing is asked again unless you do/);
    assert.deepEqual([again.open(place), k.posts().length], [null, sent], "looking sends nothing");
    assert.equal((await again.fetch(place, now.fetchedAt)).ok, true, "and then a person may");
  }
});

test("with the pretended checks: a lost answer holds the folder over a restart until somebody looks, and nothing goes twice", async () => {
  const k = setup({ unreleased: true });
  k.git.checked = true;
  const s = ok(await k.G.read(ok(await k.G.locate({ project: "/shop", folder: FIX })))), r = ok(await k.G.review(s, { do: "commit", what: "staged", message: "fix: round once" }));
  k.world.lose("reply", (x) => x.path.endsWith("git/checked"));
  assert.equal(kind(await k.G.act(r, { confirmed: true })), "uncertain");
  assert.equal(k.git.ran.length, 1);
  const again = createGitClient(k.world.link, S, { memory: createGitMemory(k.storage), proposed: PROPOSED }), s2 = ok(await again.read(s.place));
  assert.ok(again.open(s.place), "the app was started anew");
  assert.equal((await again.review(s2, { do: "push" })).ok, false);
  assert.equal(ok(await again.settle(s.place)).outcome, "done");
  assert.equal(k.git.ran.length, 1);
});

test("unpaired or lowered: words about its files go with it, another desktop's stay", async () => {
  const k = setup({ unreleased: true }), open = ok(await k.F.open("/shop", FIX)), file = ok(await k.F.read(open.place, "src/basket.ts"));
  assert.ok(file.kind === "text");
  k.edits.open(k.F, "Studio", file).type("mine");
  const place = ok(await k.G.locate({ project: "/shop", folder: FIX })), there = { ...place, nodeId: IDS.laptop };
  k.memory.write(place, { message: "half a message" });
  k.memory.write(there, { message: "another desktop's" });
  assert.equal(k.edits.count(), 1);
  k.edits.forget(S); await k.memory.forget(S);
  assert.deepEqual([k.edits.count(), k.memory.draft(place).message, k.memory.draft(there).message], [0, "", "another desktop's"]);
  k.world.desktop(S).setLevel("run");
  assert.equal(kind(await k.F.read(open.place, "src/basket.ts")), "access");
  assert.equal(kind(await k.G.read(place)), "access");
  k.world.desktop(S).removeDevice();
  assert.equal(kind(await k.F.open("/shop", FIX)), "refused");
});
