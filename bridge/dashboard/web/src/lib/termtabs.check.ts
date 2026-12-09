// Run: node --experimental-strip-types src/lib/termtabs.check.ts  (from web/)
//
// Terminal tabs against the terminal lists: a tab goes once its terminal has been missing from
// its machine's list for a while, never on a list that can't tell; where a new terminal opens.
import type { TermInfo, TermList } from "../api.ts";
import { itemId } from "./itemtabs.ts";
import { GRACE, goneTerms, projectOn, shortWhere, termMachines } from "./termtabs.ts";

const ok = (cond: boolean, what: string) => {
  if (!cond) throw new Error(`FAIL: ${what}`);
  console.log(`ok - ${what}`);
};
const eq = (got: unknown, want: unknown, what: string) =>
  ok(JSON.stringify(got) === JSON.stringify(want), `${what} — got ${JSON.stringify(got)}`);

const term = (id: string) => ({ id }) as TermInfo;
const list = (...ids: string[]): TermList => ({ terminals: ids.map(term), v: 2 });
const here = itemId({ kind: "term", node: "", id: "aaaaaa01" });
const there = itemId({ kind: "term", node: "n1", id: "bbbbbb02" });
const file = itemId({ kind: "file", project: "/p", path: "a.ts" });
const ids = [here, there, file, "60e78647f1f0418ab848906a5ea940c2"];

let r = goneTerms(ids, { "": list("aaaaaa01"), n1: list("bbbbbb02") }, new Map(), 1000);
eq([r.gone, [...r.missing]], [[], []], "both listed: nothing goes");

r = goneTerms(ids, { "": list(), n1: list("bbbbbb02") }, new Map(), 1000);
eq([r.gone, [...r.missing]], [[], [[here, 1000]]], "missing from its list: noted, not gone yet");
r = goneTerms(ids, { "": list(), n1: list("bbbbbb02") }, r.missing, 1000 + GRACE - 1);
eq(r.gone, [], "still inside the grace");
r = goneTerms(ids, { "": list(), n1: list("bbbbbb02") }, r.missing, 1000 + GRACE);
eq([r.gone, [...r.missing]], [[here], []], "missing past the grace: gone");

r = goneTerms(ids, { "": list(), n1: list() }, new Map([[here, 1000]]), 2000);
r = goneTerms(ids, { "": list("aaaaaa01"), n1: list() }, r.missing, 3000);
eq([...r.missing], [[there, 2000]], "back in the list: forgotten; the other keeps its time");

eq(goneTerms(ids, { "": { terminals: [] }, n1: undefined }, new Map([[here, 0], [there, 0]]), GRACE * 10).gone, [],
  "an older bridge's list (no v) and an unread one can't tell: the tabs stay");

eq(termMachines(ids), ["", "n1"], "the machines with terminal tabs");

eq(shortWhere("~"), "~", "home");
eq(shortWhere("~/Documents/x"), "~/Documents/x", "a short path as it is");
eq(shortWhere("~/Documents/projects/private/mystical-assistant"), "…/private/mystical-assistant", "a long one keeps its last two folders");
eq(shortWhere(undefined), "", "an older bridge says nowhere");

const merged = [{ key: "/mystical-assistant", name: "mystical-assistant", on: { "": "/mystical-assistant", n1: "/code/mystical" } }];
eq(projectOn("", "/mystical-assistant", merged), "/mystical-assistant", "this machine's project, here");
eq(projectOn("n1", "/mystical-assistant", merged), "/code/mystical", "and its path on a machine that has it too");
eq(projectOn("n2", "/mystical-assistant", merged), null, "a machine without it");
eq(projectOn("n1", "@n1/code/mystical", merged), "/code/mystical", "a chat's project on a node, there");
eq(projectOn("", "@n1/code/mystical", merged), "/mystical-assistant", "and here, matched across machines");
eq(projectOn("", "@n9/only/there", merged), null, "a project only a node has isn't here");
eq(projectOn("", null, merged), null, "no project");
