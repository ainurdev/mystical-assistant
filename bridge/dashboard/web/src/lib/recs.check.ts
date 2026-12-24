// Run: node bridge/dashboard/web/src/lib/recs.check.ts
// What a recommendation and a spin-off say of why they were offered and where they came from.
import assert from "node:assert/strict";
import { findingWord, fromChat, openRecs, opening, recCardsOf, startedWord, whyOf, type Origin, type Rec } from "./recs.ts";

const origin = (o: Partial<Origin> = {}): Origin => ({ known: true, chat: "c", chat_title: "Butler", at: 1, task: null, finding: null, ...o });
const task = (state: string, session = ""): NonNullable<Rec["task"]> => ({ seq: 9, title: "T", state, session, note: "" });
const rec = (o: Partial<Rec> = {}): Rec => ({ id: "r1", title: "T", brief: "", why: "", flow: "", project: "/shop", node_name: "",
  after: "", note: "", note_rev: 0, state: "open", sources: [], origin: origin(), task: null, ...o });

assert.deepEqual(recCardsOf([{ type: "recommendations", card: "a" }, { type: "spinoffs", card: "c1" }, { type: "recommendations", card: "a" }]), ["a"],
  "a turn's recommendation cards, once each, and never its spin-offs");
assert.equal(openRecs([rec(), rec({ state: "started" }), rec({ state: "dismissed" })]).length, 1, "only open ones can be started");
assert.deepEqual(whyOf(undefined), { text: "No reason was recorded", missing: true }, "a missing reason is said");
assert.equal(whyOf("It hurts").missing, false);
assert.match(fromChat(origin({ known: false }), true), /not recorded/, "an old row admits its source is missing");
assert.equal(fromChat(origin(), true), "Found in this chat");
assert.equal(fromChat(origin(), false), "Found in “Butler”");
assert.equal(findingWord(origin({ finding: { kind: "report", quote: "q", at: 1 } })), "its report");
assert.equal(findingWord(origin()), "");
assert.ok(opening(rec({ task: task("queued") })) && !opening(rec({ task: task("running", "s1") })) && !opening(rec({ task: task("failed") })),
  "read again until the session is there to link to");
assert.equal(startedWord(task("waiting")), "Task #9, waits for the one before");
assert.equal(startedWord(task("running")), "Task #9");
