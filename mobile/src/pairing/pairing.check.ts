/* The rules that matter, over #63's pretend desktops and the real client.
   node --import ../shared/themes/extless.mjs --test src/pairing/pairing.check.ts */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createDemoWorld, DEMO_PAIRING, IDS, type DemoName } from "../../../contract/mock/index.ts";
import { createMystical, type Transport } from "../../../shared/node/index.ts";
import { createPairing } from "./pairing.ts";
import { failedWords, linkWords } from "./words.ts";

function setup(paired: DemoName[] = []) {
  const world = createDemoWorld({ paired, latencyMs: 0 }), said: string[] = [], app = createMystical(world);
  const p = createPairing({ app, forgetAll: async () => { said.push("erase"); },
    onPaired: (n, again) => said.push(`paired ${n.name} ${again}`), onMoved: (id) => said.push(`moved ${id}`), onForgotten: (id) => said.push(`forgot ${id}`) });
  p.pair.opened();
  const fill = (net: Transport, address: string, code: string) => { p.pair.setNet(net); p.pair.setAddress(address); p.pair.setCode(code); };
  return { world, app, said, p, fill };
}
/** Everything a screen could show or keep of the pairing part. */
const all = (p: ReturnType<typeof setup>["p"]) => JSON.stringify([p.pair.get(), p.connections.get()]);

test("each network pairs by itself, says its grants, and leaves no code or route behind", async () => {
  for (const [name, net, level] of [["studio", "lan", "admin"], ["laptop", "tailscale", "work"], ["attic", "cloudflare", "run"]] as const) {
    const { world, said, p, fill } = setup(), { address, code } = DEMO_PAIRING[name];
    fill(net, address, code);
    await p.pair.submit();
    const { phase } = p.pair.get();
    assert.ok(phase.k === "paired" && phase.hello && "info" in phase.hello && phase.hello.info.level === level && !phase.again);
    assert.equal(phase.node.endpoint.transport, net);
    assert.ok(world.dials.every((d) => d.transport === net), "no other network was tried");
    assert.equal(said.length, 1);
    assert.ok(!all(p).includes("mock-route-token") && !all(p).includes(code));
  }
});

test("a mistake in a field is said and nothing leaves", async () => {
  const { world, p, fill } = setup();
  for (const [net, address, code, wrong] of [
    ["lan", "100.101.4.7", "STUD-ABCD-EFGH-JKLM", { address: "wrong_network" }],
    ["lan", "STUD-ABCD-EFGH-JKLM", "192.168.1.20", { address: "is_code", code: "is_address" }],
    ["cloudflare", "https://attic.example.com/node/cf", "STUD-ABCD", { address: "cloudflare_token", code: "code_shape" }],
  ] as const) {
    fill(net, address, code);
    await p.pair.submit();
    assert.deepEqual(p.pair.get().wrong, wrong);
  }
  assert.equal(world.dials.length, 0);
});

test("a wrong code, an ended code and silence are three things, each one attempt", async () => {
  const { world, said, p, fill } = setup(), studio = DEMO_PAIRING.studio;
  const failed = () => { const f = p.pair.get().phase; return f.k === "form" ? f.failed : f.k; };
  fill("lan", studio.address, "ABCD-ABCD-ABCD-ABCD");
  await Promise.all([p.pair.submit(), p.pair.submit()]);
  assert.equal(failed(), "wrong_code");
  assert.equal(world.dials.length, 1, "a second tap while busy does nothing");
  assert.equal(p.pair.get().address, studio.address);
  world.desktop(IDS.studio).invite = null;
  await p.pair.submit();
  assert.equal(failed(), "closed");
  assert.equal(p.pair.get().code, "");
  world.down.add("lan");
  p.pair.setCode(studio.code);
  await p.pair.submit();
  assert.equal(failed(), "unreachable");
  assert.deepEqual([world.dials.length, said.length], [3, 0]);
});

test("a lost last reply stays unknown, also when the sheet closes, until a person acts", async () => {
  const { world, said, p, fill } = setup(), { address, code } = DEMO_PAIRING.studio;
  world.lose("reply", "pair");
  fill("lan", address, code);
  await p.pair.submit();
  assert.equal(p.pair.get().phase.k, "unknown");
  assert.deepEqual([world.dials.length, said.length], [1, 0]);
  p.pair.closed();
  assert.ok(!all(p).includes(code));
  p.pair.opened();
  assert.equal(p.pair.get().phase.k, "unknown");
  p.pair.restart();
  fill("lan", address, code);
  await p.pair.submit();
  assert.deepEqual(said, ["paired Studio false"]);
});

test("an attempt that ends after the sheet closed is told, and wipes what was typed", async () => {
  const { said, p, fill } = setup(["studio"]), { address, code } = DEMO_PAIRING.studio;
  fill("lan", address, code);
  const going = p.pair.submit();
  p.pair.closed();
  await going;
  assert.deepEqual(said, ["paired Studio true"]);
  assert.ok(!all(p).includes(code));
});

test("storage that can't be opened stops a pairing before anything is sent, and can be erased", async () => {
  const { world, said, p, fill } = setup(), { address, code } = DEMO_PAIRING.studio, list = world.pairing.list;
  world.pairing.list = async () => { throw new Error("storage"); };
  fill("lan", address, code);
  await p.pair.submit();
  assert.deepEqual(p.pair.get().phase, { k: "form", failed: "storage" });
  await p.vault.check();
  assert.equal(p.vault.get(), "broken");
  assert.equal(world.dials.length, 0);
  world.pairing.list = list;
  await p.vault.eraseAll!();
  assert.deepEqual([p.vault.get(), said], ["ok", ["erase", "forgot null"]]);
});

test("another address is saved only after the same desktop let this phone in there", async () => {
  const { world, said, p } = setup(["studio"]), id = IDS.studio, c = p.connections, d = world.desktop(id);
  c.opened(id);
  await c.check(id);
  c.edit(id, "tailscale");
  assert.equal(c.at(id).edit!.text, "100.101.4.2", "the desktop's own address is offered, not used");
  const tried = world.dials.length;
  d.setNetwork("lan");
  await c.move(id);
  assert.equal(c.at(id).edit!.failed, "closed");
  c.type(id, "100.101.4.7");                                     // Laptop's
  await c.move(id);
  assert.equal(c.at(id).edit!.failed, "wrong_machine");
  assert.equal(c.at(id).node!.endpoint.transport, "lan");
  assert.deepEqual(said, []);
  d.setNetwork("both");
  c.type(id, "100.101.4.2");
  await c.move(id);
  assert.deepEqual([c.at(id).node!.endpoint.transport, c.at(id).link, c.at(id).moved, c.at(id).edit], ["tailscale", "ok", true, undefined]);
  assert.deepEqual(said, [`moved ${id}`]);
  assert.equal(world.dials.length, tried + 4, "three saves and one look, nothing by itself");
});

test("a new tunnel hostname is enough, and a silent desktop isn't tried elsewhere", async () => {
  const { world, p } = setup(["attic"]), id = IDS.attic, c = p.connections, d = world.desktop(id);
  await c.check(id);
  d.spec.addresses.cloudflare = d.spec.addresses.cloudflare!.replace("attic.", "fresh.");
  await c.check(id);
  assert.equal((c.at(id).link as { kind: string }).kind, "unreachable");
  assert.ok(c.at(id).said, "what it said last is kept");
  c.edit(id);
  c.type(id, "fresh.example.com");
  await c.move(id);
  assert.deepEqual([c.at(id).link, c.at(id).node!.endpoint.host], ["ok", "fresh.example.com"]);
  assert.ok(world.dials.every((x) => x.transport === "cloudflare"));
  assert.ok(!all(p).includes("mock-route-token"));
});

test("only `unpaired` reads as removed; forgetting here leaves the desktop's list alone", async () => {
  const { world, said, p } = setup(["studio", "attic"]), c = p.connections;
  const title = (id: string) => { const l = c.at(id).link; return typeof l === "object" ? linkWords(l, "X", c.at(id).node?.endpoint).title : l; };
  world.desktop(IDS.attic).removeDevice();                        // the tunnel answers 404
  await c.check(IDS.attic);
  assert.equal(title(IDS.attic), "Can't reach X");
  c.askForget(IDS.studio, true);
  await c.forget(IDS.studio);
  assert.deepEqual(said, [`forgot ${IDS.studio}`]);
  assert.ok(world.desktop(IDS.studio).device, "still on its list");
  world.pairNow(IDS.studio, DEMO_PAIRING.studio.grant);
  world.desktop(IDS.studio).removeDevice();
  await c.check(IDS.studio);
  assert.equal(title(IDS.studio), "X removed this phone");
  assert.equal((await world.pairing.list()).length, 2, "neither answer erased a pairing");
});

test("no outcome's words repeat an address or a code", () => {
  for (const why of ["unreachable", "closed", "wrong_code", "wrong_machine", "address", "storage"] as const) for (const net of ["lan", "tailscale", "cloudflare"] as const)
    assert.ok(!/\d+\.\d+|https/.test(JSON.stringify(failedWords(why, net))));
});
