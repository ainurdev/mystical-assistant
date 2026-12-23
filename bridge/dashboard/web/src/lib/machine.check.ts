import { boardMachine, isRemoteProject, routeFor, setBoardRoute, setChatRoute, chatMachine } from "./machine.ts";

const ok = (c: unknown, m: string) => { if (!c) throw new Error(m); console.log(`ok - ${m}`); };
const same = (a: unknown, b: unknown, m: string) => ok(JSON.stringify(a) === JSON.stringify(b), `${m} (${JSON.stringify(a)})`);

// A project on another machine: its files, git and completions go there, with its path there.
same(routeFor("/local/files/tree?project=%40lab%2Fsrc%2Fapp&branch=main").path,
  "/local/nodes/lab/api/files/tree?project=%2Fsrc%2Fapp&branch=main", "FILES reads the node's tree, at its path");
same(routeFor("/local/git?project=@lab/src/app").path, "/local/nodes/lab/api/git?project=%2Fsrc%2Fapp", "GIT too");
same(routeFor("/local/git/commit", { project: "@lab/src/app", message: "m" }),
  { path: "/local/nodes/lab/api/git/commit", body: { project: "/src/app", message: "m" } }, "a write's body names its path there");
same(routeFor("/local/complete/paths?project=@lab/~/notes&prefix=a").path,
  "/local/nodes/lab/api/complete/paths?project=%7E%2Fnotes&prefix=a", "a folder outside its projects keeps its ~ label");
same(routeFor("/local/files/tree?project=%2Fsrc%2Fapp").path, "/local/files/tree?project=%2Fsrc%2Fapp", "a project here stays here");
same(routeFor("/local/sessions", { project: "@lab/src/app" }).path, "/local/sessions", "a new chat's project key is the bridge's to read");
same(routeFor("/local/terminals?project=@lab/src/app").path, "/local/terminals?project=@lab/src/app",
  "terminals stay: their stream never crosses (the drawer says so)");
same(routeFor("/local/nodes/lab/api/git?project=%2Fx").path, "/local/nodes/lab/api/git?project=%2Fx", "already routed: unchanged");
ok(isRemoteProject("@lab/x") && !isRemoteProject("/x") && !isRemoteProject(null), "which keys are another machine's");

// A chat whose turns run on a node: the routes keyed by the chat use its id there.
setChatRoute("here1", "lab", "there1");
same(routeFor("/local/chat/docs?session=here1").path, "/local/nodes/lab/api/chat/docs?session=there1", "DOCS asks the node, by its id there");
same(routeFor("/local/chat/design-boards", { session_id: "here1" }),
  { path: "/local/nodes/lab/api/chat/design-boards", body: { session_id: "there1" } }, "DESIGN's body too");
same(routeFor("/local/sessions/here1/meter").path, "/local/nodes/lab/api/sessions/there1/meter", "the SESSION meter");
same(routeFor("/local/council/here1").path, "/local/nodes/lab/api/council/there1", "COUNCIL");
same(routeFor("/local/agents?session=here1").path, "/local/nodes/lab/api/agents?session=there1", "its Claude subagents (the agents pill)");
same(routeFor("/local/agents/activity?session=here1&agent=a1").path, "/local/nodes/lab/api/agents/activity?session=there1&agent=a1", "an agent's run (its pane)");
same(routeFor("/local/tree?ids=here1").path, "/local/tree?ids=here1", "the sidebar's tree stays here: the bridge asks the nodes");
same(routeFor("/local/council/settings").path, "/local/council/settings", "the council's settings aren't a chat");
same(routeFor("/local/worklist?session=here1&project=@lab/src/app").path,
  "/local/nodes/lab/api/worklist?session=there1&project=%2Fsrc%2Fapp", "WORK: the chat and its project, both theirs");
same(routeFor("/local/chat/file-refs", { session_id: "here1", addresses: ["router.conf"] }),
  { path: "/local/nodes/lab/api/chat/file-refs", body: { session_id: "there1", addresses: ["router.conf"] } },
  "which names in its messages are files: the node's files");
same(routeFor("/local/chat-images/upload", { data: "data:image/png;base64,x", session_id: "here1" }),
  { path: "/local/nodes/lab/api/chat-images/upload", body: { data: "data:image/png;base64,x", session_id: "there1" } },
  "a picture pasted into its message is kept in its project there, where the turn reads it");
same(routeFor("/local/chat/open-file", { session_id: "here1", address: "a" }).path, "/local/chat/open-file",
  "opening on a desktop is never sent to the node's desktop");
ok(chatMachine("here1") === "lab" && chatMachine("other") === null && chatMachine(null) === null, "whose files a chat's are");
same(routeFor("/local/sessions/here1").path, "/local/sessions/here1", "the transcript stays here");
same(routeFor("/local/chat/docs?session=other").path, "/local/chat/docs?session=other", "another chat stays here");
// Everything the design view says about a board goes where the board is, its comments included.
for (const p of ["design", "design-comments", "design-version", "design-critique", "design-reference", "design-references", "design-delete"])
  same(routeFor(`/local/chat/${p}`, { session_id: "here1", board: "home" }),
    { path: `/local/nodes/lab/api/chat/${p}`, body: { session_id: "there1", board: "home" } }, `${p} goes to the board's machine, by the chat's id there`);
for (const p of ["design-live", "design-browser"])
  same(routeFor(`/local/chat/${p}`, { session_id: "here1", board: "home" }).path, `/local/chat/${p}`, `${p} answers with a loopback address or this machine's browser: never relayed`);
setChatRoute("here1", null);
// A design whose chat no list here has: its own board only, and nothing else of that chat.
setBoardRoute("old1", "home", "lab", "old1");
same(routeFor("/local/chat/design-comments", { session_id: "old1", board: "home", put: {} }).path, "/local/nodes/lab/api/chat/design-comments", "an unlisted chat's design is still on its machine");
same(routeFor("/local/chat/design", { session_id: "old1", board: "other" }).path, "/local/chat/design", "another board isn't");
same(routeFor("/local/chat/docs?session=old1").path, "/local/chat/docs?session=old1", "nor the chat's docs");
ok(boardMachine("old1", "home") === "lab" && boardMachine("old1", "other") === null && boardMachine(null, "home") === null, "which machine a design is on");
setChatRoute("old1", null);
same(routeFor("/local/chat/design", { session_id: "old1", board: "home" }).path, "/local/chat/design", "listed as this machine's: the list wins");
setChatRoute("old2", "attic", "there2");
setBoardRoute("old2", "home", "lab", "old2");
same(routeFor("/local/chat/design", { session_id: "old2", board: "home" }),
  { path: "/local/nodes/attic/api/chat/design", body: { session_id: "there2", board: "home" } }, "or as another's");
setBoardRoute("old3", "home");
ok(boardMachine("old3", "home") === null, "a design here has no route");
same(routeFor("/local/chat/docs?session=here1").path, "/local/chat/docs?session=here1", "back here: unrouted");
