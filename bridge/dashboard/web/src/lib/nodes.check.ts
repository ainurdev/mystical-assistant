import {
  allows, cloudflareBody, cloudflareReady, cloudflareSays, defaultNode, deviceChoices, holds, inviteState, isSettingsRoute, kept, mergeProjects, PAIR_DEFAULT, pairBody, removeSays, splitRemoteKey, viaNode,
  type NodeCloudflare, type NodesInfo,
} from "./nodes.ts";

const ok = (c: unknown, m: string) => { if (!c) throw new Error(m); console.log(`ok - ${m}`); };
const same = (a: unknown, b: unknown, m: string) => ok(JSON.stringify(a) === JSON.stringify(b), `${m} (${JSON.stringify(a)})`);

same(viaNode("/local/accounts", "n1"), "/local/nodes/n1/api/accounts", "a settings read goes to the picked node");
same(viaNode("/local/acp/login", "n1"), "/local/nodes/n1/api/acp/login", "an agent login too");
same(viaNode("/local/nodes", "n1"), "/local/nodes/n1/api/nodes", "the node's own Nodes page");
same(viaNode("/local/sessions", "n1"), "/local/sessions", "the session list stays here");
same(viaNode("/local/accounts", null), "/local/accounts", "no node: unchanged");
same(viaNode("/local/nodes/n1/api/state", "n2"), "/local/nodes/n1/api/state", "already routed: unchanged");
ok(!isSettingsRoute("/local/accountsx"), "a prefix of another word isn't a settings route");
// What the pages the MACHINE menu keeps write: on a node, never this machine's by mistake.
same(viaNode("/local/policy/default", "n1"), "/local/nodes/n1/api/policy/default", "AI MANAGEMENT's fallback policy");
same(viaNode("/local/council/settings", "n1"), "/local/nodes/n1/api/council/settings", "its council seats");
same(viaNode("/local/rivendell/devices/setup", "n1"), "/local/nodes/n1/api/rivendell/devices/setup", "INTEGRATIONS' Rivendell");
same(viaNode("/local/council/abc", "n1"), "/local/council/abc", "a session's council brief stays here");
ok(isSettingsRoute("/local/envsettings?x=1"), "a query doesn't hide the route");

same(splitRemoteKey("@abc/org/repo"), { node: "abc", rel: "/org/repo" }, "a remote key splits");
same(splitRemoteKey("/org/repo"), null, "a local path isn't one");

const merged = mergeProjects(
  { projects: ["/me/app", "/me/local-only"], remotes: { "/me/app": "me/app" } },
  {
    lab: { name: "lab", online: true, projects: ["/src/app", "/src/lab-only"], remotes: { "/src/app": "Me/App" }, names: {} },
  },
);
same(merged.map((p) => p.key), ["/me/app", "/me/local-only", "@lab/src/lab-only"], "one row per project across machines");
same(merged[0].on, { "": "/me/app", lab: "/src/app" }, "matched by its GitHub remote, case aside");

// A node with two clones of one repo: one row, and a chat in either clone finds it.
const twice = mergeProjects(
  { projects: ["/me/app"], remotes: { "/me/app": "me/app" } },
  { mini: { name: "mini", online: true, projects: ["/app", "/work/app"], remotes: { "/app": "me/app", "/work/app": "me/app" }, names: {} } },
);
same(twice.map((p) => p.key), ["/me/app"], "a node's second clone folds into the same row");
same(twice[0].on, { "": "/me/app", mini: "/app" }, "the first clone is where a chat there starts");
ok(holds(twice[0], "mini", "/app") && holds(twice[0], "mini", "/work/app"), "a chat in either clone belongs to the row");
ok(!holds(twice[0], "mini", "/elsewhere"), "another folder there doesn't");
const nodeOnly = mergeProjects({ projects: [] }, { mini: { name: "mini", online: true, projects: ["/a/x", "/b/x"], remotes: { "/a/x": "o/x", "/b/x": "o/x" }, names: {} } });
same(nodeOnly.map((p) => p.key), ["@mini/a/x"], "two clones of a project only a node has: one row too");

same(defaultNode(merged[0], {}, ["lab"]), "", "here when here has it");
same(defaultNode(merged[0], { "/me/app": { node: "lab", project: "/src/app" } }, ["lab"]), "lab", "the always-run-on pick wins");
same(defaultNode(merged[0], { "/me/app": { node: "gone", project: "/x" } }, ["lab"]), "", "a pick of an unpaired node doesn't");
same(defaultNode(merged[2], {}, ["lab"]), "lab", "a project only a node has starts there");

// DEVICE: the machine a chat is on stays a choice when the lists lose it, so it can come back here.
const lab = { id: "lab", name: "lab", host: "192.168.1.9", port: 8792, transport: "lan" as const, online: true };
same(deviceChoices("/me/app", merged[0], [lab], "lab", "here").map((d) => d.id), ["", "lab"], "here and the node that has it");
const offline = mergeProjects({ projects: ["/me/app"] }, { lab: { name: "lab", online: false, projects: [], remotes: {}, names: {} } });
same(deviceChoices("/me/app", offline[0], [{ ...lab, online: false }], "lab", "here"),
  [{ id: "", label: "here" }, { id: "lab", label: "lab", offline: true }], "a node that's offline, its projects unread: still listed");
same(deviceChoices("/me/app", undefined, [], "gone", "here").map((d) => d.id), ["", "gone"], "a node no longer paired: still listed");
same(deviceChoices("@lab/src/x", undefined, [lab], "", "here"), [], "a remote key isn't this machine's");
// The work pages on another machine: PROJECTS, AGENT TOOLS, MOVE go there; WORKSPACES keeps this
// window's own set (it writes a node's through that node's path) and the project list stays here.
same(viaNode("/local/project/settings?project=%2Fa", "n1"), "/local/nodes/n1/api/project/settings?project=%2Fa", "a project's settings there");
same(viaNode("/local/agent-tools?scope=machine", "n1"), "/local/nodes/n1/api/agent-tools?scope=machine", "AGENT TOOLS' grid there");
same(viaNode("/local/hooks", "n1"), "/local/nodes/n1/api/hooks", "its hooks there");
same(viaNode("/local/move/plan", "n1"), "/local/nodes/n1/api/move/plan", "MOVE runs there");
same(viaNode("/local/workspaces", "n1"), "/local/workspaces", "this window's workspaces stay here");
same(viaNode("/local/projects", "n1"), "/local/projects", "the sidebar's project list stays here");

// Removing says what goes on: a guest never had the owner's chats or a shell.
ok(/chats it started here stop\./.test(removeSays({ name: "phone", kind: "guest" })) && !/shells/.test(removeSays({ name: "phone", kind: "guest" })), "a guest's turns stop");
ok(/your own chats goes on, and so do its shells/.test(removeSays({ name: "arda", kind: "mine" })), "one of yours: the owner's chats and its shells go on");

// Pairing: what the dialog sends. Managing is said in so many words, and never by default.
same(pairBody(PAIR_DEFAULT), { action: "pairing_open", network: "lan", level: "run", manage: false }, "the first answer is the least");
same(pairBody({ network: "tailscale", level: "work", manage: true }), { action: "pairing_open", network: "tailscale", level: "admin", manage: true },
  "managing is everything, whatever level was picked before");
ok(allows("both", "lan") && allows("both", "tailscale") && !allows("both", "cloudflare"), "both is the local network and Tailscale");
ok(!allows("off", "lan") && !allows("lan", "tailscale") && !allows(undefined, "lan"), "nothing else comes in");
const self = (more: Partial<NodesInfo["self"]>): NodesInfo["self"] =>
  ({ id: "me", name: "me", access: { who: "mine", telegram: null, port: 8792 }, peers: [], pairing: null, revert: null, ...more });
const open = { id: "i1", until: 100, code: "X" };
same(inviteState(self({ pairing: open }), "i1", 99_000).state, "waiting", "the code is open");
same(inviteState(self({ pairing: open }), "i1", 101_000).state, "expired", "it ran out before the next read");
same(inviteState(self({ pairing_ended: { id: "i1", why: "locked" } }), "i1", 0).state, "locked", "five wrong codes");
same(inviteState(self({ pairing: { ...open, id: "i2" } }), "i1", 0).state, "gone", "another code replaced it");
const paired = self({ peers: [{ id: "old", name: "old", level: "admin" }, { id: "d", name: "arda", level: "run", invite: "i1" }] });
same(inviteState(paired, "i1", 0).peer?.name, "arda", "the device that used this code, not one paired before");

// Cloudflare: an address needs a hostname that works now; the form sends only what its kind uses.
const cf: NodeCloudflare = { on: true, mode: "quick", port: 8793, tunnel_id: "t", credentials_file: "/c", hostname: "", state: "starting", error: "" };
ok(!cloudflareReady(undefined) && !cloudflareReady(cf) && !cloudflareReady({ ...cf, on: false, hostname: "a.b" }) && cloudflareReady({ ...cf, hostname: "a.b" }), "ready is on, with a hostname");
same(cloudflareBody({ ...cf, hostname: "old.example.com" }), { action: "cloudflare", on: true, mode: "quick", port: 8793 }, "a quick tunnel takes no hostname");
same(Object.keys(cloudflareBody({ ...cf, mode: "shared", hostname: " n.example.com " })), ["action", "on", "mode", "port", "hostname"], "nor another kind the tunnel's ID");
ok(/Not working: x/.test(cloudflareSays({ ...cf, state: "error", error: "x" })), "a failure is said as one");
same(kept({ self: self({}), remotes: [], prefs: {}, address: "https://n.example.com/node/cf#x" }).address, undefined, "an address said once isn't kept with the page's data");
