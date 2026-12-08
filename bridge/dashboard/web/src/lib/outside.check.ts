// Run: node --import ./tools/strict-assert.mjs src/lib/outside.check.ts  (from web/)
//
// A session found running outside your projects root lists under its repo, a project
// like any other; only the Claude app's scratch sessions share one group.
import { jobGroup } from "./jobs.ts";
import { APP_REL, isClaudeApp } from "./outside.ts";

const SCRATCH = "Library/Application Support/Claude/scratch-workspaces/38057fa7/a9a8fcde/scratch-2026-11-23-1aad20";
const app = { origin: "terminal", project: `~/${SCRATCH}`, cwd: `/Users/me/${SCRATCH}` };

console.assert(jobGroup(app) === APP_REL && isClaudeApp(app), "a Claude app session files under Claude app, not a project per scratch folder");
console.assert(jobGroup({ origin: "terminal", project: "~/Work/Khadang", cwd: "/Users/me/orca/workspaces/Khadang/call-booking" }) === "~/Work/Khadang",
  "an outside session is its repo's project, worktree or not");
console.assert(jobGroup({ origin: "terminal", project: "/tmp/probe", cwd: "/tmp/probe" }) === "/tmp/probe",
  "a folder outside your home is its own project too");
console.assert(jobGroup({ origin: "terminal", project: "/mystical-assistant", cwd: "/Users/me/Projects/mystical-assistant" }) === "/mystical-assistant",
  "a terminal session in one of your projects stays in it");
console.assert(jobGroup({ origin: "rivendell:a", project: "~/Downloads/x", cwd: "/Users/me/Downloads/x" }) !== "~/Downloads/x",
  "a Rivendell job files under its own group, wherever it ran");
console.assert(jobGroup({ origin: "terminal", project: "~", cwd: "/Users/me" }) === "~", "a session started in your home lists as ~");
console.log("outside.check: done");
