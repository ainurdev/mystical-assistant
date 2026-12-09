// Sessions found running outside your projects root (a terminal, Orca, VS Code, the
// Claude app). bridge/native.py labels each with its repo (outside_project), ~-collapsed,
// so each repo is a project of its own in the sidebar, and a folder rule
// (lib/folderrules) puts it in a workspace. There is no Outside projects group: a
// group by "where it isn't" told you nothing and couldn't be split between workspaces.
//
// The Claude desktop app is the exception: every session it starts in no project gets
// its own random scratch folder, so a project per folder would be one odd project per
// session. Those list under one Claude app group, which lists them but runs each in its
// own folder, like Rivendell jobs.

/** The Claude app group's key in the PROJECTS tree. Not a path (those start with "/"
 *  or "~"), so it can't collide with a folder. */
export const APP_REL = "claude-app:sessions";
export const APP_NAME = "Claude app";

type Listed = { project: string; cwd?: string | null };

// The Claude desktop app's folder for a session started in no project.
const CLAUDE_APP_FOLDER = /\/Claude\/scratch-workspaces\//;

/** A Claude app session started in no project: it lists under the Claude app group. */
export const isClaudeApp = (s: Listed): boolean => CLAUDE_APP_FOLDER.test(s.project);
