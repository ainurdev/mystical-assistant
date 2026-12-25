/* node --import ./shared/themes/extless.mjs --test mobile/src/shell/lessons.check.ts
   Where lessons are, over the app's own link: three reads for a press and none without one, and a lost access that silence doesn't undo. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { addLessons } from "../../../contract/lessons/mock.ts";
import { createDemoWorld, IDS } from "../../../contract/mock/index.ts";
import { addProfiles } from "../../../contract/profiles/mock.ts";
import { addProjects, demoProjects } from "../../../contract/projects/mock.ts";
import type { Contact } from "../../../shared/deviceRuns/index.ts";
import { createLessons } from "../../../shared/lessons/index.ts";
import { createMystical, withholdReceived } from "../../../shared/node/index.ts";
import { pinWorktrees } from "../../../shared/projects/index.ts";
import { quietLink, ruleless } from "../data/quiet.ts";
import { createLatch } from "./latch.ts";

const S = IDS.studio;
async function setup() {
  const world = createDemoWorld({ latencyMs: 0, paired: ["studio"] }); addProjects(world, demoProjects()); addProfiles(world); addLessons(world);
  const link = ruleless(pinWorktrees(withholdReceived(quietLink(world.link))).link), d = createMystical({ link, pairing: world.pairing }).desktop(S), book = createLessons(link);
  let now: Contact = { desktop: null, problem: null, readAt: null };
  const latch = createLatch(() => now);
  /** What App.tsx does whenever the lists heard something. */
  const read = async () => { const got = await d.connect(); now = { ...now, ...(got.ok ? { desktop: got.value, problem: null } : { problem: got.problem }) }; latch.saw(S); if (latch.state(S) === "shut") book.forget(S); else latch.enter(S); };
  await read();
  return { world, book, latch, read, asked: () => world.traffic.map((r) => r.path) };
}

test("a press asks three things over the app's own link, and what comes back has no lesson, file or folder", async () => {
  const k = await setup(), n = k.asked().length, desk = k.book.open(S, IDS.longChat);
  await new Promise((r) => setTimeout(r, 5)); assert.equal(k.asked().length, n, "nothing by itself");
  await Promise.all([desk.find(), desk.find()]);
  assert.deepEqual(k.asked().slice(n).sort(), ["/node/api/aifeatures", `/node/api/session/brief?session=${IDS.longChat}`, "/node/info"]);
  assert.deepEqual(desk.get().place && Object.keys(desk.get().place!).sort(), ["apart", "desktop", "nodeId", "project", "why"]);
});

test("lost access ends the visit, silence after it opens nothing, and once it is back only a press asks", async () => {
  for (const what of ["lowered", "another machine"] as const) {
    const k = await setup(), desk = k.book.open(S, IDS.longChat); await desk.find(); assert.ok(desk.get().place);
    k.world.down.add("lan"); await k.read(); assert.equal(k.latch.state(S), "open"); assert.ok(desk.get().place, "silence alone takes nothing away"); k.world.down.delete("lan"); await k.read();
    if (what === "lowered") k.world.desktop(S).setLevel("work"); else k.world.impostors.add(S);
    await k.read(); assert.deepEqual([k.latch.state(S), desk.get().place], ["shut", null], what);
    k.world.impostors.delete(S); k.world.down.add("lan"); await k.read(); assert.equal(k.latch.state(S), "shut", "still shut");
    k.world.down.delete("lan"); k.world.desktop(S).setLevel("admin"); await k.read(); assert.equal(k.latch.state(S), "open");
    const n = k.asked().length; await new Promise((r) => setTimeout(r, 5)); assert.deepEqual([k.asked().length, desk.get().place], [n, null]);
    await desk.find(); assert.ok(desk.get().place);
  }
});

test("the app makes them once, and drops them with the pairing and in the background", () => {
  const app = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
  assert.equal(app.match(/createLessons\(link\)/g)!.length, 1);
  for (const x of [/lessons\.forget\(id\)/, /lessons\.suspend\(\)/, /learnLatch\.saw\(id\)/, /learnLatch\.forget\(x\)/]) assert.match(app, x);
  assert.doesNotMatch(readFileSync(new URL("../lessons/Lessons.tsx", import.meta.url), "utf8"), />\{place\.project\}</, "the project's name, and no path");
});
