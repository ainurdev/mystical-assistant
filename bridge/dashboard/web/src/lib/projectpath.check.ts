import { projectPath } from "./projectpath.ts";

const same = (a: unknown, b: unknown, m: string) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m} (${JSON.stringify(a)})`); console.log(`ok - ${m}`); };
const here = { base: "/home/me/projects/", home: "/home/me" };
const nodes = { box: { base: "/srv/code", home: "/home/op" } };

same(projectPath("/org/app", here), "/home/me/projects/org/app", "a project under the projects folder");
same(projectPath("~/dots", here), "/home/me/dots", "an allowed outside folder, under home");
same(projectPath("~", here), "/home/me", "home itself");
same(projectPath("@box/org/app", here, nodes), "/srv/code/org/app", "a node's project, on that node");
same(projectPath("@box/~/notes", here, nodes), "/home/op/notes", "a node's outside folder, under its home");
same(projectPath("@gone/x", here, nodes), null, "a node whose roots aren't known");
same(projectPath("/org/app", undefined), null, "this machine's roots not read yet");
same(projectPath("rivendell:jobs", here), null, "a sidebar group has no folder");
