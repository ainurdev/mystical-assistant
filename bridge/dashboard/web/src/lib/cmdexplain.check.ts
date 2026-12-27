import assert from "node:assert/strict";
import test from "node:test";
import { explainBy, explainNote, follow, readExplain, type Explain } from "./cmdexplain.ts";

const ready: Explain = { state: "ready", digest: "d1", text: "It lists files.", by: "Claude Sonnet 5.5" };
const wait: Explain = { state: "loading", digest: "d1" };
const none = { state: "unavailable", digest: "" };
const card = (explain?: Explain) => [{ request_id: "cx-1", explain }];

test("only this card's words about this exact text are read", () => {
  assert.equal(readExplain(card(ready), "cx-1", "d1"), ready);
  assert.deepEqual(readExplain(card(ready), "cx-1", "d2"), none, "cx-1 again, for another command");
  assert.deepEqual(readExplain(card(), "cx-1", "d1"), none);
  assert.equal(readExplain(card(ready), "cx-2", "d1"), null);
});

/** Follows until `over`, however slow the machine, then a little longer: a reader that doesn't stop shows in `n`. */
const run = async (reads: (() => Promise<ReturnType<typeof card>>)[], over: (said: Explain[], n: number) => boolean, giveUp?: number) => {
  const said: Explain[] = [];
  let n = 0;
  const stop = follow(() => reads[Math.min(n++, reads.length - 1)](), "cx-1", "d1", (e) => said.push(e), 5, giveUp);
  const end = Date.now() + 20_000;
  while (!over(said, n) && Date.now() < end) await new Promise((r) => setTimeout(r, 5));
  await new Promise((r) => setTimeout(r, 40));
  stop();
  return { said, n };
};
const ok = (c: ReturnType<typeof card>) => async () => c;

test("it reads until it is settled, then stops", async () => {
  const got = await run([ok(card(wait)), async () => { throw new Error("offline"); }, ok(card(wait)), ok(card(ready))], (said) => said.length > 0);
  assert.deepEqual(got, { said: [ready], n: 4 });
});

test("an answered card ends the reading with nothing said", async () => {
  assert.deepEqual(await run([ok(card(wait)), ok([])], (_, n) => n >= 2), { said: [], n: 2 });
});

test("it gives up rather than read for ever", async () => {
  const got = await run([ok(card(wait))], (said) => said.length > 0, 20);
  assert.deepEqual(got.said, [none]);
});

test("a stopped reader says nothing late", async () => {
  let let_ = (_: ReturnType<typeof card>) => {};
  const said: Explain[] = [];
  const stop = follow(() => new Promise((r) => { let_ = r; }), "cx-1", "d1", (e) => said.push(e), 5);
  stop();
  let_(card(ready));
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(said, []);
});

test("it names the model and says it can be wrong", () => {
  assert.equal(explainBy(ready), "Claude Sonnet 5.5 · can be wrong");
  assert.equal(explainBy(wait), "");
  assert.equal(explainNote({ ...ready, note: "Hidden values were left out." }), "Hidden values were left out.");
  assert.equal(explainNote({ state: "unavailable", digest: "" }), "No explanation this time.");
  assert.match(explainNote({ state: "off", digest: "" }), /Settings/);
  assert.equal(explainNote(wait), "");
});
