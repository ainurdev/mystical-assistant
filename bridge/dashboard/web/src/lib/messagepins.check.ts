import { answerCopies } from "./messagepins.ts";
import type { TimedEvent } from "../api.ts";
import { requestReveal } from "./reveal.ts";
import { changedBy, main } from "./queries.ts";

console.assert(requestReveal("a", 0) === "s0", "the first event has an anchor too");
console.assert(requestReveal("b", null) === undefined, "a prompt jump targets the turn");

const events: TimedEvent[] = [
  { type: "text", seq: 0, text: "Draft " },
  { type: "result", seq: 2, result: "Draft", cost: 0, elapsed: 2 },
  { type: "steer", seq: 3, text: "Draft" },
  { type: "result", seq: 4, result: "Draft", cost: 0, elapsed: 3 },
  { type: "text", seq: 5, text: "Final" },
  { type: "result", seq: 8, result: "Final", cost: 0, elapsed: 4 },
];
const { results, copies } = answerCopies(events, true);
console.assert(results.get("Draft") === 1 && copies.get(1)?.[0] === 0, "the streamed first event reveals its answer");
console.assert(copies.get(1)?.length === 1 && !copies.has(3), "steers and identical results retain distinct pins");
console.assert(results.get("Final") === 5 && copies.get(5)?.[0] === 5, "a later update keeps its own sequence");
console.assert(!answerCopies(events, false).results.has("Final"), "single-result mode keeps other prose visible");
console.assert(!answerCopies(events.slice(0, 1), true).copies.size, "an in-progress text block stands alone");
console.assert(changedBy("/local/message-pins").includes(main.messagePins.route), "pinning refreshes both surfaces");
