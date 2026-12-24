// Run: node src/lib/queuesnap.check.ts
import { shown, takes } from "./queuesnap.ts";
const eq = (got: unknown, want: unknown, what: string) => { if (got !== want) throw new Error(`FAIL: ${what}: ${JSON.stringify(got)}`); };
const a = (seq: number) => ({ session_id: "a", seq }), b = (seq: number) => ({ session_id: "b", seq }), none = { session_id: "", seq: 0 };

eq(takes(none, a(5), "a"), true, "the first reading");
eq(takes(a(5), a(5), "a"), true, "the same revision again");
eq(takes(a(5), a(4), "a"), false, "an older one doesn't undo a newer");
eq(takes(a(90), b(2), "b"), true, "a chat with a smaller count isn't held back by the last one's");
eq(takes(b(2), a(91), "b"), false, "A's late reply doesn't replace B's rows");
eq(takes(none, a(91), "b"), false, "nor get in before B is read, and hold B back");
eq(takes(b(2), b(3), "b"), true, "B goes on updating");
eq(takes(none, a(1), null), false, "no chat open");
const last = a(90);
eq(shown(last, "b", none), none, "the first draw after a switch has no rows of A's");
eq(shown(last, "a", none), last, "the open chat's own");
console.log("ok");
