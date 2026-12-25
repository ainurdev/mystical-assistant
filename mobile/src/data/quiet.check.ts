import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { createMystical, type NodeLink } from "../../../shared/node/index.ts";
import { createProfilesClient } from "../../../shared/profiles/index.ts";
import { createDemoWorld, IDS } from "../../../contract/mock/index.ts";
import { quietApp, quietLink } from "./quiet.ts";

test("nothing that answers with keys or sign-in links is ever asked", async () => {
  const asked: string[] = [], link: NodeLink = { request: async (r) => { asked.push(r.path); return { status: 200, body: {} }; }, bytes: async (r) => { asked.push(r.path); return { status: 413, body: null }; } };
  const q = quietLink(link);
  for (const path of ["/node/api/acp/agents", "/node/api/acp/agents?x=1", "/node/api/acp/agents/", "/node/api/accounts", "/node/api/accounts/2/usage", "/node/api/x/../accounts", "/node/api/acp%2Fagents", "/node/api//accounts", "/node/api/%"]) {
    await assert.rejects(q.request({ nodeId: "a", method: "GET", path }), { code: "not_sent" }, path);
    await assert.rejects(q.bytes!({ nodeId: "a", path, maxBytes: 1 }), { code: "not_sent" }, path);
  }
  assert.deepEqual(asked, []);
  for (const path of ["/node/info", "/node/api/sessions/1?cursor=0", "/node/api/queue?s=accounts"]) await q.request({ nodeId: "a", method: "GET", path });
  assert.equal(asked.length, 3);
  assert.equal(quietLink({ request: link.request }).bytes, undefined, "a link without files stays one");
});

test("Codex's modes are told without asking, also in a review, and Claude's lists still come from the desktop", async () => {
  const world = createDemoWorld({ latencyMs: 0, paired: ["studio"] }), link = quietLink(world.link), app = quietApp(createMystical({ link, pairing: world.pairing })), at = app.desktop(IDS.studio);
  await at.connect();
  const codex = await at.controls.choices({ agent: "codex" }), other = await at.controls.choices({ agent: "kimi" });
  assert.ok(codex.ok && other.ok);
  assert.deepEqual([codex.value.modes.map((m) => m.label), codex.value.defaultMode, other.value.modes], [["Read only", "Ask first", "Auto", "Full access"], "auto", []]);
  assert.ok((await createProfilesClient(link, at).choices("codex", "")).ok);
  assert.ok(!world.traffic.some((r) => /acp|accounts/.test(r.path)));
  const claude = await at.controls.choices({ agent: "claude" });
  assert.ok(claude.ok && claude.value.models.length > 0);
});

test("the app gives nobody the bare connection", () => {
  const app = readFileSync(new URL("../shell/App.tsx", import.meta.url), "utf8");
  assert.equal(app.match(/node\.link/g)!.filter(Boolean).length, 2, "once in a comment, once inside quietLink");
  assert.match(app, /pinWorktrees\(quietLink\(node\.link\), storage\)/);
  assert.match(app, /quietApp\(createMystical\(/);
  const src = new URL("../", import.meta.url);
  for (const f of readdirSync(src, { recursive: true, encoding: "utf8" })) if (/\.tsx?$/.test(f) && !/\.check\.ts$|quiet\.ts$/.test(f)) assert.doesNotMatch(readFileSync(new URL(f, src), "utf8"), /acp\/agents|api\/accounts|["'`]accounts["'`/?]/, f);
});
