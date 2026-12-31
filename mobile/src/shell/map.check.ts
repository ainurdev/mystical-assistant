/* node --import ./shared/themes/extless.mjs --test mobile/src/shell/map.check.ts
   A project's code map over the app's own link, with the checkouts and Files the app really has. Invented maps. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { addFiles, demoFiles } from "../../../contract/files/mock.ts";
import { addGit, demoGit } from "../../../contract/git/mock.ts";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS } from "../../../contract/mock/index.ts";
import { addMaps } from "../../../contract/projectMap/world.ts";
import { addProjects, demoProjects } from "../../../contract/projects/mock.ts";
import { feedbackGate } from "../../../shared/designBoards/index.ts";
import { createFilesClient } from "../../../shared/files/index.ts";
import { withholdReceived, type NodeLink } from "../../../shared/node/index.ts";
import { createAppearanceBook } from "../../../shared/projectAppearance/index.ts";
import { createMapClient, createMapView, type MapFile } from "../../../shared/projectMap/index.ts";
import { createProjectsClient, pinWorktrees } from "../../../shared/projects/index.ts";
import { quietLink, ruleless } from "../data/quiet.ts";
import { workplace } from "./work.ts";

const S = IDS.studio, L = IDS.laptop, PROJECT = "/shop";
const memory = () => { const had = new Map<string, string>(); return { async getItem(k: string) { return had.get(k) ?? null; }, async setItem(k: string, v: string) { had.set(k, v); }, async removeItem(k: string) { had.delete(k); }, async getAllKeys() { return [...had.keys()]; } }; };
const rest = () => new Promise((r) => { setTimeout(r, 25); });
function setup() {
  const world = createMockWorld(demoDesktops(), { latencyMs: 0 });
  for (const name of ["studio", "laptop"] as const) { const { grant, code } = DEMO_PAIRING[name]; world.desktop(IDS[name]).openCode(grant, code, true); world.pairNow(IDS[name], grant); }
  world.desktop(L).setLevel("admin");
  const projects = addProjects(world, demoProjects()), maps = addMaps(world, projects);
  addFiles(world, demoFiles());
  const placed = withholdReceived(feedbackGate(quietLink(world.link)).link), link = ruleless(createAppearanceBook(pinWorktrees(placed, memory()).link).link) as NodeLink;
  const view = (id: string, folder: string | null) => { const v = createMapView({ client: createMapClient(link, createProjectsClient(link, id)), project: PROJECT, first: { folder }, now: () => 0, later: () => () => {} }); v.setOn(true); return v; };
  const repo = projects.get(S)!.repos.get(PROJECT)!, tree = repo.trees.find((t) => t.branch === "wt/checkout")!;
  return { world, projects, maps, link, view, repo, tree };
}

test("with Git's sample desktop in front, whose commits are its own, a map still opens in the main checkout and in a worktree", async () => {
  const k = setup(); addGit(k.world, demoGit());
  for (const folder of [k.repo.trees[0]!.path, k.tree.path]) {
    const v = k.view(S, folder); await rest(); await rest();
    assert.deepEqual([v.get().problem, v.get().look?.place.path], [null, folder]);
    v.open(); await rest(); await rest();
    assert.deepEqual([v.get().trouble, v.get().problem, !!v.get().map], [null, null, true]);
  }
});

test("the map is of the chat's own checkout, over the app's link, and its file opens there or not at all", async () => {
  const k = setup(), v = k.view(S, k.tree.path), got: MapFile[] = [];
  await rest();
  assert.deepEqual([v.get().look?.place.path, v.get().look?.place.kind], [k.tree.path, "tree"]);
  v.open(); await rest();
  assert.ok(v.get().map!.value.whole && v.get().trail.length === 1);
  v.file("src/basket.ts", (f) => got.push(f)); await rest();
  assert.deepEqual([...got] as unknown[], [{ place: { nodeId: S, project: PROJECT, path: k.tree.path, branch: "wt/checkout", main: false }, path: "src/basket.ts" }]);
  // Files looks for itself: what the map handed on is refused once that checkout is on another branch.
  k.tree.branch = "wt/other";
  const opened = await createFilesClient(k.link, S).exact(got[0]!, PROJECT);
  assert.equal(opened.ok, false);
  v.open(); v.file("src/basket.ts", (f) => got.push(f)); await rest();
  assert.equal(got.length, 1);
  assert.deepEqual([v.get().look, v.get().problem?.kind], [null, "moved"]);
  k.repo.trees = k.repo.trees.filter((t) => t !== k.tree);
  v.look(); await rest();
  assert.equal(v.get().look, null, "and never the main one instead");
  const asked = k.world.traffic.filter((r) => r.path.includes("graph/"));
  assert.ok(asked.length > 0 && asked.every((r) => r.method === "GET" && r.path.includes(encodeURIComponent("wt-checkout"))));
  assert.deepEqual(k.maps.get(S)!.others, []);
});

test("one project key on two desktops stays two maps, and a lost access or another machine leaves nothing", async () => {
  const k = setup(), at = (id: string) => k.projects.get(id)!.repos.get(PROJECT)!.trees[0]!.path, one = k.view(S, at(S)), two = k.view(L, at(L));
  await rest();
  assert.deepEqual([one.get().look?.nodeId, two.get().look?.nodeId], [S, L]);
  one.open(); await rest();
  assert.ok(one.get().map);
  k.world.impostors.add(S); one.look(); await rest();
  assert.deepEqual([one.get().map, one.get().look, one.get().problem?.kind], [null, null, "wrong_machine"]);
  k.world.impostors.delete(S); k.world.down.add("lan"); one.look(); await rest();
  assert.deepEqual([one.get().map, one.get().look], [null, null], "silence gives nothing back");
  k.world.desktop(L).setLevel("work"); two.look(); await rest();
  assert.deepEqual([two.get().look, two.get().problem?.kind], [null, "access"]);
  // Leaving while an answer is on its way.
  const three = k.view(L, at(L)); three.setOn(false); await rest();
  assert.equal(three.get().look, null);
  // The tab itself goes with the refusal, and so does all it read.
  const contact = { problem: { kind: "wrong_machine", message: "" }, desktop: null } as unknown as Parameters<typeof workplace>[1];
  assert.equal(workplace("Studio", contact, null, null).ok, false);
  const app = readFileSync(new URL("./App.tsx", import.meta.url), "utf8"), work = readFileSync(new URL("./WorkTabs.tsx", import.meta.url), "utf8");
  assert.match(app, /createMapClient\(link, desktops\.projects\(id\)\)/);
  assert.match(app, /works\.delete\(x\); maps\.delete\(x\);/);
  assert.match(work, /MapTab[\s\S]{0,300}if \(!place\.ok \|\| !machine \|\| !project\) return <Closed>/);
  assert.match(work, /folder=\{place\.folder\} onOpenFile/);
});
