import type { SessionBrief } from "../api.ts";
import { ALL, HERE, keyOfNode, keyThere, scoped, scopedSessions } from "./nodescope.ts";

const ok = (c: unknown, m: string) => { if (!c) throw new Error(m); console.log(`ok - ${m}`); };
const same = (a: unknown, b: unknown, m: string) => ok(JSON.stringify(a) === JSON.stringify(b), `${m} (${JSON.stringify(a)})`);

const s = (id: string, extra: Partial<SessionBrief>): SessionBrief => ({ id, title: id, project: "/x", updated: 1, archived: 0, ...extra } as SessionBrief);
const mine = s("mine", { project: "/me/app", origin: "dashboard" });
const mineThere = s("mineThere", { project: "/me/app", origin: "dashboard", node: "lab", node_project: "/src/app" });
const theirs = s("theirs", { project: "@lab/src/lab-only", origin: "mirror:lab", node: "lab", mirror: { node: "lab", origin: "automation", project: "/src/lab-only" } });
const shared = s("shared", { project: "/me/app", origin: "mirror:lab", node: "lab", mirror: { node: "lab", origin: "dashboard", project: "/src/app" } });
const home = s("home", { project: "@lab/~", origin: "mirror:lab", node: "lab", mirror: { node: "lab", origin: "terminal", project: "~" } });
const job = s("job", { project: "@lab/", origin: "mirror:lab", node: "lab", mirror: { node: "lab", origin: "rivendell:prod", project: "/" } });
const other = s("other", { project: "@nas/srv", origin: "mirror:nas", node: "nas", mirror: { node: "nas", origin: "dashboard", project: "/srv" } });
const all = [mine, mineThere, theirs, shared, home, job, other];
const merged = (node: string, rel: string) => (node === "lab" && rel === "/src/app" ? "/me/app" : null);

same(scopedSessions(all, HERE, merged).map((x) => x.id), ["mine", "mineThere"], "this machine: its own chats, one that runs on a node too");
same(scopedSessions(all, ALL, merged).map((x) => x.id), all.map((x) => x.id), "all: every chat");
same(scoped(shared, ALL, merged)?.project, "/me/app", "all: a project both machines have lists once, under this machine's key");
same(scoped(theirs, ALL, merged)?.origin, "automation", "all: another machine's chat keeps the origin it has there");
same(scoped(home, ALL, merged)?.project, "~", "all: one in its home lists under Outside projects, not under its id");
same(scoped(job, ALL, merged)?.origin, "rivendell:prod", "all: a Rivendell job there is a Rivendell job here");

const lab = scopedSessions(all, "lab", merged);
same(lab.map((x) => x.id), ["mineThere", "theirs", "shared", "home", "job"], "a node: its chats and this machine's that run there");
same(lab.map((x) => x.project), ["@lab/src/app", "@lab/src/lab-only", "@lab/src/app", "~", "@lab/"], "a node: its own projects, as its keys here");
same(scopedSessions(all, "nas", merged).map((x) => x.id), ["other"], "another node: only its own");

same(keyThere("@lab/src/app", "lab"), "/src/app", "a node's maps are keyed by its own path");
same(keyThere("@lab/~/notes", "lab"), "~/notes", "its home's folders keep their label");
same(keyThere("rivendell:jobs", "lab"), "rivendell:jobs", "the sidebar's own groups are the same everywhere");
same(keyThere("@nas/srv", "lab"), "@nas/srv", "another node's key isn't this one's");
same(keyOfNode("lab", "~/x"), "~/x", "a folder outside its projects root lists as it is");
same(keyOfNode("lab", "/src"), "@lab/src", "a project there: its key here");
