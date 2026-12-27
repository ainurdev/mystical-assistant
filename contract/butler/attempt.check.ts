/**
 * node --test contract/butler/attempt.check.ts: the three buttons on a task's page, in the app's own screens (contract/navigation/app.ts
 * says what is pretend). A question that is open is about one attempt, and goes with it.
 */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { UNSUPPORTED } from "../../shared/butler/index.ts";
import { openBoard } from "./screens.ts";

async function setup(t: TestContext, task: RegExp, older = false) {
  const x = await openBoard(t, older);
  await x.until(() => x.has(task), "the board"); await x.tap(task); await x.until(() => x.sees("Details"), "the task");
  return { ...x, acts: () => x.world.traffic.filter((r) => /butler\/(attempt|task)$/.test(r.path)).map((r) => [r.path.replace("/node/api/", ""), (r.body as { attempt?: string }).attempt]) };
}

test("a question goes when the task is run again, however alike the next attempt looks, and its old button does nothing", async (t) => {
  for (const [task, label, yes, seq] of [[/^#4 /, "Cancel task", "Cancel the task", 4], [/^#4 /, "Mark done", "Mark it done", 4], [/^#6 /, "Run it again", "Run it again", 6]] as const) {
    const x = await setup(t, task), id = x.studio.task(seq).id;
    await x.tap(label); await x.calm(1200);
    assert.ok(x.has("Not now"), label);
    const old = x.grab(yes); assert.ok(old, `${yes} is ready`);
    x.attempts.again(id);
    for (let i = 0; i < 30 && x.has("Not now"); i++) await x.calm(300);     // the board is read every 4 seconds
    assert.ok(!x.has("Not now"), `${label}: the question went`); assert.ok(x.has(label));
    old(); await x.calm(200);
    assert.deepEqual(x.acts(), [], label);
    // Asked anew, it is about the new one.
    await x.tap(label); await x.calm(1200); await x.tap(yes); await x.calm(200);
    assert.deepEqual(x.acts(), [["butler/attempt", `${id}~2`]], label);
    await x.end();
  }
});

test("a board that names no attempt has no such button, and says where to do it", async (t) => {
  const x = await setup(t, /^#3 /, true);
  assert.ok(!x.has("Cancel task") && !x.has("Mark done")); assert.ok(x.sees(UNSUPPORTED.attempt));
});
