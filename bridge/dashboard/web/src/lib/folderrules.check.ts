// Run: node --import ./tools/strict-assert.mjs src/lib/folderrules.check.ts  (from web/)
//
// Folder rules: a repo under a rule's folder lists in its workspace, the deepest rule
// winning; a project you placed yourself stays where you put it.
import { folderWorkspace, groupWorkspace, HIDDEN_WS, sessionWorkspace } from "./folderrules.ts";

const set = {
  assign: { "/mystical-assistant": "w-pers", "~/Work/odd": "w-pers" },
  folders: [
    { path: "~/Work", ws: "w-snapp" },
    { path: "~/orca/projects/personal", ws: "w-pers" },
    { path: "~/Personal", ws: "w-pers" },
    { path: "~/Work/sandbox", ws: "default" },
  ],
};

console.assert(folderWorkspace(set, "~/Work") === "w-snapp", "the folder itself matches its rule");
console.assert(folderWorkspace(set, "~/Work/Khadang") === "w-snapp", "and any repo under it");
console.assert(folderWorkspace(set, "~/Workshop") === null, "a sibling that only shares the prefix does not");
console.assert(folderWorkspace(set, "~/Work/sandbox/x") === "default", "the deepest rule wins, whatever the order");

console.assert(groupWorkspace(set, "~/Personal/funder") === "w-pers", "a repo goes where its folder's rule says");
console.assert(groupWorkspace(set, "~/Work/odd") === "w-pers", "one you placed yourself stays there");
console.assert(groupWorkspace(set, "~/Downloads/x") === "default", "no rule: DEFAULT");
console.assert(groupWorkspace(set, "/mystical-assistant") === "w-pers", "a project of yours goes where it is assigned");
console.assert(groupWorkspace({ ...set, folders: [{ path: "~/Work", ws: "w-snapp" }] }, "/Work") === "default",
  "a project in your projects root is no home folder, whatever its name");
console.assert(groupWorkspace({ assign: {} }, "~/Work/x") === "default", "a set from an older bridge has no rules");
console.assert(groupWorkspace(null, "~/Work/x") === "default", "no set yet: DEFAULT");

// The bridge decides (bridge/workspaces.resolve): its answer rides each session.
const s = { origin: "terminal", project: "~/Work/Khadang", cwd: "/Users/me/Work/Khadang" };
console.assert(sessionWorkspace(set, { ...s, workspace: "w-x" }, "~/Work/Khadang") === "w-x", "the bridge's answer wins whatever the rules here");
console.assert(sessionWorkspace(set, s, "~/Work/Khadang") === "w-snapp", "an older bridge sends none: matched here, as before");
console.assert(groupWorkspace({ ...set, projects: { "~/Work/Khadang": "w-pers" } }, "~/Work/Khadang") === "w-pers",
  "a group with no session yet goes by the listing's answer for it");
console.assert(sessionWorkspace(set, { ...s, workspace: HIDDEN_WS }, "~/Work/Khadang") === HIDDEN_WS && (HIDDEN_WS as string) !== "default",
  "hidden is its own answer, no workspace");
console.log("folderrules.check: done");
