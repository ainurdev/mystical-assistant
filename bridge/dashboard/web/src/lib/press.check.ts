// run: node src/lib/press.check.ts
import { cardKey, pressGuard } from "./press.ts";

const ok = (cond: boolean, what: string) => {
  if (!cond) throw new Error(`FAIL: ${what}`);
  console.log(`ok - ${what}`);
};

// Two jobs whose agents both count from cx-1, one after the other in the same row.
const a = { session: "s", job: "jA", request: "cx-1" }, b = { ...a, job: "jB" };
let draws = 0;
const g = pressGuard(() => { draws++; });
ok(g.press(a) && g.has(a) && draws === 1, "the first press goes, and its buttons redraw as waiting");
ok(!g.press(a) && draws === 1, "a second press on the same card doesn't");
ok(!g.has(b), "another job's card with the same id starts with its buttons on");
ok(g.press(b) && !g.press(b), "and takes one press of its own");
g.failed(a);
ok(g.has(b) && !g.press(b), "the old card's late failure leaves the new card's guard shut");
ok(!g.has(a) && g.press(a), "and frees only the old card, to try again");
g.failed(b);
ok(g.has(a) && !g.has(b), "the new card's own failure frees it, and nothing else");
ok(!g.has({ ...a, session: "t" }), "the session is part of the name");
ok(cardKey({ session: "s", job: "j 1", request: "2" }) !== cardKey({ session: "s", job: "j", request: "1 2" }), "ids never run into each other");
