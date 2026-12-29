/**
 * node --test contract/butler/retroNotice.check.ts: a Retro whose send lost its answer, in the app's own screens. The line under its name
 * and the notice on top are read apart, and must say the same of how far its message got.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { openBoard } from "./screens.ts";

const STARTED = /The Butler's turn with it has started/, HANDED = /was handed to the Butler. That doesn't say that it has read it/, FAILED = /didn't go, and won't by itself. Not sent: another folder now/;
test("a lost answer: heading and notice go on together, from started to handed over, or to a late failure", async (t) => {
  for (const [state, why, heading, words, old] of [["delivered", "", "Retro 3, handed to the Butler", HANDED, STARTED], ["failed", "Not sent: another folder now.", "Retro 3, saved, but not sent", FAILED, STARTED]] as const) {
    const x = await openBoard(t), sends = () => x.world.traffic.filter((r) => /retro\/(send|drop|submit)$|respond$/.test(r.path)).length, says = (w: RegExp) => x.texts().filter((s) => w.test(s)).length;
    Object.assign(x.studio.seed.retro.items[0]!, { state: "answered", picks: [0] });
    x.studio.delivery = { state: "starting", why: "" };
    await x.until(() => x.has(/^Retro/), "the board"); await x.tap(/^Retro/); await x.until(() => x.has("Send to the Butler"), "the Retro");
    x.world.lose("reply", (r) => r.path.endsWith("retro/send"));
    await x.tap("Send to the Butler"); await x.calm(1200); await x.tap("Send it"); await x.until(() => x.sees(/^No answer came back/), "the notice"); await x.calm(200);
    assert.ok(x.sees("Retro 3, on its way to the Butler")); assert.equal(says(STARTED), 2, "under the name and in the notice");
    x.studio.delivery = { state, why };
    for (let i = 0; i < 30 && !x.sees(heading); i++) await x.calm(300);     // read every 4 seconds
    assert.ok(x.sees(heading));
    assert.deepEqual([says(words), says(old), says(/^No answer came back/), sends()], [2, 0, 1, 1], x.texts().filter((s) => /Butler's turn|handed|answer came|didn't go/.test(s)).join(" | "));
    await x.end();
  }
});
