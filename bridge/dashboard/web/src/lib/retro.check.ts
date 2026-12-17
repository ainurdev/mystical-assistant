// Run: node bridge/dashboard/web/src/lib/retro.check.ts
// The Retrospective card's arithmetic: the strip's groups, the recommended preset on top, picks, Later times.
import type { RetroItem } from "../api.ts";
import { groups, laterUntil, nextOpen, ordered, pick, stateAfter } from "./retro.ts";

const ok = (cond: boolean, what: string) => {
  if (!cond) throw new Error(`FAIL: ${what}`);
  console.log(`ok - ${what}`);
};
const eq = (got: unknown, want: unknown, what: string) =>
  ok(JSON.stringify(got) === JSON.stringify(want), `${what} — got ${JSON.stringify(got)}`);

const item = (id: string, over: Partial<RetroItem> = {}): RetroItem => ({
  id, retro: "r", ord: 0, section: "wait", kind: "choice", title: id, body: "", why: "", ref: {}, presets: [], embed: null,
  source: "fact", state: "open", picks: [], none: false, reply: "", images: [], later_until: null, decision: null, updated: 0, ...over,
});

const its = [item("a", { section: "done" }), item("b"), item("c", { section: "done", state: "done" })];
eq(groups(its).map((g) => [g.id, g.items.length, g.open]), [["wait", 1, 1], ["done", 2, 1]],
  "the strip: sections in order, empty ones left out, open counted");

const ps = [{ label: "a", description: "", recommended: false }, { label: "b", description: "", recommended: true }];
eq(ordered(ps).map((x) => [x.p.label, x.k]), [["b", 1], ["a", 0]], "the recommended preset is on top and keeps its index");
eq(ordered([ps[0]]).map((x) => x.k), [0], "no recommendation: as given");

eq(pick({ kind: "choice", picks: [0] }, 1), [1], "a choice replaces");
eq(pick({ kind: "choice", picks: [1] }, 1), [], "the same pick again unpicks");
eq(pick({ kind: "multi", picks: [2] }, 0), [0, 2], "a multi toggles");

eq(stateAfter({ kind: "choice", picks: [0], none: false, reply: "", state: "open" }), "answered", "a pick answers");
eq(stateAfter({ kind: "choice", picks: [], none: true, reply: "", state: "open" }), "open", "none of these needs your words");
eq(stateAfter({ kind: "action", picks: [], none: false, reply: "The phone test failed", state: "open" }), "answered", "an action can be answered with the outcome");
eq(stateAfter({ kind: "text", picks: [], none: false, reply: "hi", state: "open" }), "answered", "typing answers a text item");
eq(stateAfter({ kind: "choice", picks: [], none: false, reply: "a note", state: "open" }), "open", "a note alone doesn't answer a choice");
eq(stateAfter({ kind: "choice", picks: [0], none: false, reply: "", state: "later" }), "later", "a Later stays Later");

eq(nextOpen([item("x", { state: "done" }), item("y"), item("z")], 2), 2, "next open from here");
eq(nextOpen([item("x"), item("y", { state: "done" })], 1), 0, "wrapping round");
eq(nextOpen([item("x", { state: "done" })], 0), -1, "none open");

const wed = new Date(2026, 11, 16, 21, 0);   // a Wednesday, after 20:00
eq(new Date((laterUntil("tonight", wed) as number) * 1000).getDate(), 17, "tonight after 20:00 is tomorrow's 20:00");
eq(new Date((laterUntil("monday", wed) as number) * 1000).getDay(), 1, "Monday is a Monday");
eq(laterUntil("next", wed), "next", "next retro");
