// Run: node --experimental-strip-types src/lib/itemtabs.check.ts  (from web/)
//
// Files and documents as Main-area tabs: their ids round-trip, aren't sessions,
// and the strip's own rules carry them like any tab.
import { type Item, fileLabel, isItem, itemId, itemOf, type FileItem } from "./itemtabs.ts";
import { closeTab, openShown, pinTab, type Tab } from "./maintabs.ts";

const ok = (cond: boolean, what: string) => {
  if (!cond) throw new Error(`FAIL: ${what}`);
  console.log(`ok - ${what}`);
};
const eq = (got: unknown, want: unknown, what: string) =>
  ok(JSON.stringify(got) === JSON.stringify(want), `${what} — got ${JSON.stringify(got)}`);

const file: FileItem = { kind: "file", project: "/mystical-assistant", branch: "master", path: "src/lib/a|b.ts" };
eq(itemOf(itemId(file)), file, "a file tab's id gives the file back, odd characters and all");
eq(itemOf(itemId({ kind: "file", project: "/p", path: "README.md" })), { kind: "file", project: "/p", path: "README.md" }, "no branch stays no branch");
eq(itemOf(itemId({ kind: "doc", session: "s1", key: "path:docs/adr/0008.md" })), { kind: "doc", session: "s1", key: "path:docs/adr/0008.md" }, "a doc tab's id gives the doc back");
ok(isItem(itemId(file)) && !isItem("60e78647f1f0418ab848906a5ea940c2") && !isItem(null), "a session id is not an item");
eq(itemOf("file:not json"), null, "a broken id is nobody's");
eq(itemOf('file:["/p","",""]'), null, "a file tab needs a path");

eq(fileLabel(file), { name: "a|b.ts", sub: "src/lib · mystical-assistant" }, "a file tab: its name, then its folder and project");
eq(fileLabel({ kind: "file", project: "/p", path: "README.md" }), { name: "README.md", sub: "p" }, "at the top of the project: the project");

const s = (session: string, pinned = false): Tab => ({ session, pinned });
const f = itemId(file);
let tabs = openShown([s("a"), s("b")], f, true, "a");
eq(tabs.map((t) => t.session), ["a", f, "b"], "a file tab opens after the tab you were on");
tabs = pinTab(tabs, f);
eq(tabs.map((t) => t.session + (t.pinned ? "*" : "")), [f + "*", "a", "b"], "and pins like any tab");
eq(closeTab(tabs, f).map((t) => t.session), ["a", "b"], "and closes like any tab");

const work = { kind: "inspect", session: "s1", task: "t5", path: "src/a.ts", tree: "/work dir", expected: "feat/a" } as const;
const compare = { kind: "inspect", session: "s1", path: work.path, ref: "refs/heads/feat/b" } as const;
const commit = { kind: "inspect", session: "s1", path: work.path, sha: "abcde12", ref: "refs/heads/feat/b" } as const;
ok(new Set([itemId(work), itemId({ ...work, tree: "/other" }), itemId({ ...work, task: "t6" }),
  itemId(compare), itemId(commit), itemId({ ...file, path: work.path })]).size === 6,
  "same path in different tasks, trees, refs, commits and the writable editor never aliases");
eq(fileLabel(work), { name: "a.ts", sub: "feat/a" }, "the inspection tab names its branch");
eq(fileLabel(commit), { name: "a.ts", sub: "feat/b · abcde12" }, "a commit tab says which version");
eq(itemOf('inspect:["s1","","p","","","",""]'), null, "an inspection cannot fall back to the session checkout");
eq(itemOf('inspect:["s1","","p","/tree","main","refs/heads/a",""]'), null, "one source at a time");
eq(itemOf('inspect:["s1","","p","/tree","main","","--stat"]'), null, "invalid saved commit");
const round: Item[] = [
  work, compare, commit,
  { kind: "commit", project: "/p", branch: "dev", sha: "97e6f315abc" },
  { kind: "commit", project: "/p", sha: "97e6f315" },
  { kind: "design", session: "s1", board: "b-123" },
  { kind: "view", session: "s1", id: "2026-12-05_10-00-00-a-table" },
  { kind: "image", src: "/local/attachment?path=%2Ftmp%2Fa.png", name: "a.png" },
  { kind: "image", src: "https://x.test/a.png" },
  { kind: "term", node: "", id: "3f2a9c01d4e5" },
  { kind: "term", node: "a1b2c3", id: "3f2a9c01d4e5" },
  { kind: "council", session: "s1" },
];
for (const it of round) eq(itemOf(itemId(it)), it, `a ${it.kind} tab's id gives it back`);
ok(round.every((it) => isItem(itemId(it))), "every kind is an item");
eq(itemOf('commit:["/p","","--upload-pack=x"]'), null, "a commit needs a sha that looks like one");
eq(itemOf('design:["s1",""]'), null, "a design tab needs its board");
eq(itemOf('image:[1,2]'), null, "parts are strings");
eq(itemOf('council:[""]'), null, "a review tab needs its chat");
eq(itemOf('term:["","../x"]'), null, "a terminal needs an id that looks like one");
eq(itemOf('term:["a/b","3f2a9c01d4e5"]'), null, "and a machine id the socket would take");
eq(itemOf(itemId({ kind: "auto", id: "3f2a9c01d4e5" })), { kind: "auto", id: "3f2a9c01d4e5" }, "an automation's editor tab gives its id back");
eq(itemOf(itemId({ kind: "auto", id: "new" })), { kind: "auto", id: "new" }, "and the New tab is one tab");
eq(itemOf('auto:["../x"]'), null, "an automation tab needs an id the bridge makes");
