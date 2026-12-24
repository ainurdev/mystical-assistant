// Run: node <this file>. What a follow-up says about itself, and which group it sits in.
import { byOwner, changeOf, morning, newsOf, originOf, sourceKey, type FollowUp } from "./followups.ts";

const eq = (got: unknown, want: unknown, what: string) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`FAIL: ${what} — got ${JSON.stringify(got)}`);
  console.log(`ok - ${what}`);
};
const f = (over: Partial<FollowUp> = {}): FollowUp => ({
  id: "f1", kind: "handoff", owes: "you", state: "open", title: "Test it", why: "", until: null, at: 1, raised: 1, result: null,
  by: "", again: false, back: false, in_retro: false, task: { seq: 13, title: "Ship", session: "s", archived: true },
  asks: [{ task: 13, by: "agent", session: "s", turn: "t", seq: 1, quote: "q", at: 1 }], changed: [], log: [], ...over,
});
const change = { task: 13, state: "done", moved: true, updates: 2, last: null };

const g = byOwner([f(), f({ owes: "agent" }), f({ state: "later" }), f({ state: "resolved", owes: "agent" })]);
eq([g.you.length, g.agent.length, g.later.length, g.resolved.length], [1, 1, 1, 1], "each sits in one group");
eq(changeOf(change), "#13 finished, 2 later updates", "a task that finished since");
eq(changeOf({ ...change, moved: false, updates: 1 }), "#13 1 later update", "an old state is not news");
eq(changeOf({ ...change, updates: 100 }), "#13 finished, 100+ later updates", "a capped count says so");
eq(newsOf(f()), "Nothing new since", "a quiet task says so");
eq(newsOf(f({ asks: [{ ...f().asks[0], task: null }] })), "", "no task, no claim about one");
eq(newsOf(f({ again: true, changed: [change] })), "Asked again since you resolved it", "a repeat comes first");
eq(originOf(f()).startsWith("#13 left this to you"), true, "a handoff names its task");
eq(originOf(f({ kind: "promise", task: null })).startsWith("The Butler promised"), true, "or the Butler");
eq(new Date(morning(1, new Date(2026, 11, 31, 23)) * 1000).getHours(), 9, "tomorrow is a morning");
eq([sourceKey("t", null), sourceKey("t", 0)], ["prompt:t", "t:0"], "a prompt and the first event differ");
