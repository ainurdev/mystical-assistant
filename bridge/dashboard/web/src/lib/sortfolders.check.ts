// Run: node --import ./tools/strict-assert.mjs src/lib/sortfolders.check.ts  (from web/)
//
// Sort your folders: each top folder proposed a workspace, what the bridge already
// answers kept; the settled rows saved as one rule per top plus one per exception.
import { propose, toRules, type DiscoveredProject, type DiscoveredTop, type Discovery } from "./sortfolders.ts";

const set = {
  workspaces: [{ id: "default", name: "Ainur" }, { id: "w-snapp", name: "Work" }, { id: "w-pers", name: "Personal" }],
  assign: { "/kept": "w-pers" },
  folders: [{ path: "~/orca/workspaces/khadang", ws: "w-snapp" }, { path: "/elsewhere", ws: "w-pers" }],
};
const proj = (path: string, workspace = "default", sessions = 1): DiscoveredProject =>
  ({ key: path, folder: path.replace("~", "/Users/me"), path, sessions, last: 1, workspace });
const top = (path: string, projects: DiscoveredProject[], more: Partial<DiscoveredTop> = {}): DiscoveredTop => ({
  path, label: path, temp: false, base: false, projects, sessions: projects.reduce((n, p) => n + p.sessions, 0),
  last: 1, workspace: "default", placed: false, ...more,
});
const d: Discovery = {
  unplaced: 6, snoozed_hit: false, tops: [
    top("~/Work", [proj("~/Work/a"), proj("~/Work/b")]),
    top("~/Ainur", [proj("~/Ainur/x")], { base: true }),
    top("/private/tmp", [proj("/private/tmp/q", "default", 0)], { temp: true }),
    top("~/orca", [proj("~/orca/workspaces/khadang", "w-snapp"), proj("~/orca/workspaces/ranker"), proj("~/orca/projects/personal/f")]),
    top("~/Code", [proj("~/Code/one"), proj("~/Code/two")]),
    top("~/Placed", [proj("~/Placed/p", "w-pers")], { placed: true, workspace: "w-pers" }),
  ],
};
const rows = propose(d, set);
const at = (p: string) => rows.find((r) => r.path === p)!;

console.assert(at("~/Placed").target === "w-pers", "an answer the bridge already has is kept");
console.assert(at("~/Work").target === "w-snapp", "a top named like a workspace, case aside, goes there");
console.assert(at("~/Ainur").target === "default", "the projects root stays in the default workspace");
console.assert(at("/private/tmp").target === "hidden", "a temp area is proposed Hidden");
console.assert(at("~/orca").target === "new:Orca", "3+ projects and no match: a new workspace of its name");
console.assert(at("~/Code").target === "default", "otherwise the default");

const orca = at("~/orca");
console.assert(orca.children.map((c) => c.path).join() === "~/orca/projects/personal/f,~/orca/workspaces",
  "2+ projects sharing a folder fold under it; a lone one keeps its own path");
console.assert(orca.children.find((c) => c.path === "~/orca/workspaces")!.projects === 2, "a fold counts its projects");
console.assert(orca.children.every((c) => c.target === "new:Orca"), "a mixed fold follows its top");
const work = at("~/Work");
console.assert(work.children.length === 2 && work.children[0].label === "a", "direct projects stand alone");

// The user sends ~/orca/projects/personal/f to Personal, keeps the rest.
orca.children[0].target = "w-pers";
let n = 0;
const out = toRules(rows, set, () => `w-new${++n}`);
const rule = (p: string) => out.folders.filter((f) => f.path === p).map((f) => f.ws).join();
console.assert(rule("~/Work") === "w-snapp" && rule("/private/tmp") === "hidden", "one rule per top");
console.assert(rule("~/Ainur") === "default" && rule("~/Code") === "default", "a top left on the default is answered too");
console.assert(rule("~/orca") === "w-new1" && rule("~/orca/projects/personal/f") === "w-pers", "an exception gets its own rule");
console.assert(rule("~/orca/workspaces") === "", "a child that follows its top needs none");
console.assert(rule("~/orca/workspaces/khadang") === "w-snapp" && rule("/elsewhere") === "w-pers", "rules the card never showed are kept");
console.assert(out.workspaces.filter((w) => w.name === "Orca").length === 1 && n === 1, "each new workspace is made once");
console.assert(out.workspaces.length === 4 && out.assign["/kept"] === "w-pers", "nothing else is lost");

// A new workspace named only on an exception is still made.
const rows2 = propose({ ...d, tops: [top("~/Code", [proj("~/Code/one"), proj("~/Code/two")])] }, set);
rows2[0].children[1].target = "new:Side";
const out2 = toRules(rows2, set, () => "w-side");
console.assert(out2.workspaces.some((w) => w.id === "w-side" && w.name === "Side") && out2.folders.some((f) => f.ws === "w-side"),
  "a new workspace from an exception");

// Your home folder can't take a rule: its projects are assigned instead.
const home = propose({ ...d, tops: [top("~", [proj("~")])] }, set);
home[0].target = "w-pers";
const out3 = toRules(home, set, () => "x");
console.assert(out3.assign["~"] === "w-pers" && !out3.folders.some((f) => f.path === "~"), "home: assigned, not ruled");
console.log("sortfolders.check: done");
