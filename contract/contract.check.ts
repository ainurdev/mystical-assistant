/** node --test contract/contract.check.ts — the client over the mock's wires, on a clock that takes no real time. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { checkCard, checkSend, createMystical, follow, mergeEvents, parseAddress, parseCode, parseTunnelHost, readOnly, removedThere, resume, retryable,
  type CardRef, type DesktopClient, type Result, type Run } from "../shared/node/index.ts";
import { createDemoWorld, DEMO_PAIRING, IDS, levelFor, manualClock, type DemoName } from "./mock/index.ts";

const val = <T>(r: Result<T>): T => { assert.ok(r.ok, r.ok ? "" : `${r.problem.kind}: ${r.problem.message}`); return r.value; };
const kind = (r: Result<unknown>) => (r.ok ? "ok" : r.problem.kind);

function setup(o: Parameters<typeof createDemoWorld>[0] = {}) {
  const clock = manualClock();
  const world = createDemoWorld({ clock, latencyMs: 0, ...o });
  return { clock, world, app: createMystical(world) };
}
const send = (d: DesktopClient, chatId: string, prompt: string, key = "draft-0001") => d.send({ chatId, project: "/notes", prompt, key });
async function start(d: DesktopClient, chatId: string, prompt: string): Promise<string> {
  const s = val(await send(d, chatId, prompt));
  assert.equal(s.state, "started");
  return s.state === "started" ? s.jobId : "";
}
async function card(d: DesktopClient, chatId: string, jobId: string): Promise<CardRef> {
  const c = val(await d.run(jobId)).pending[0];
  assert.ok(c, "a card waits");
  return { chatId, jobId, card: c };
}
const posts = (w: ReturnType<typeof setup>["world"]) => w.traffic.filter((r) => r.method === "POST").length;

test("addresses and codes are read by the desktop's rules", () => {
  assert.deepEqual(parseAddress(" 192.168.1.20 "), { ok: true, address: { transport: "lan", host: "192.168.1.20", port: 8792 } });
  assert.deepEqual(parseAddress("[fd7a:115c:a1e0::5]:9000"), { ok: true, address: { transport: "tailscale", host: "fd7a:115c:a1e0::5", port: 9000 } });
  assert.deepEqual(parseAddress("100.101.4.7", "lan"), { ok: false, error: "wrong_network" });
  for (const x of ["8.8.8.8", "studio.local", "127.0.0.1", "http://192.168.1.20"]) assert.equal(parseAddress(x).ok, false, x);
  assert.deepEqual(parseAddress("https://a.example.com/node/cf"), { ok: false, error: "cloudflare_token" });
  assert.equal(parseTunnelHost("new.example.com").ok, true);
  assert.equal(parseCode("abcd-efgh jklm-npqr"), "ABCDEFGHJKLMNPQR");
  assert.equal(parseCode("ABCD-EFGH-JKLM-NPQ0"), null);
});

test("pairing over each network grants what the code said, and leaks no token", async () => {
  const { app, world } = setup({ paired: [] });
  for (const n of Object.keys(DEMO_PAIRING) as DemoName[]) {
    const { address, code, grant } = DEMO_PAIRING[n];
    const at = parseAddress(address);
    assert.ok(at.ok);
    const got = await app.pair({ address: at.address, code });
    assert.ok(got.ok);
    const desk = val(await app.desktop(got.value.id).connect());
    assert.equal(desk.rights.level, grant.level);
    assert.equal(desk.perDeviceNetwork, n !== "tower");
    assert.deepEqual([...desk.features], ["run_target", "send_only_if"], "what addSendTargets adds, and nothing proposed");
    assert.equal(val(await app.desktop(got.value.id).projects()).projects.length > 0, true);
  }
  assert.ok(!JSON.stringify(await app.machines()).includes("mock-route-token"));
  assert.equal(world.dials.every((d) => ["lan", "tailscale", "cloudflare"].includes(d.transport)), true);
});

test("pairing: a wrong code, and a last reply that never came", async () => {
  const { app, world } = setup({ paired: [] });
  const address = { transport: "lan", host: "192.168.1.20", port: 8792 } as const;
  const wrong = await app.pair({ address, code: "WRNG-ABCD-EFGH-JKLM" });
  assert.equal(!wrong.ok && wrong.problem.kind, "wrong_code");
  world.lose("reply", "pair");
  const lost = await app.pair({ address, code: DEMO_PAIRING.studio.code });
  assert.equal(!lost.ok && lost.problem.kind, "uncertain");
  assert.ok(world.desktop(IDS.studio).device, "the desktop lists the phone");
  assert.deepEqual(await app.machines(), [], "and the phone holds nothing");
});

test("each level reaches what the desktop allows, and no more", async () => {
  const { app, world } = setup({ paired: ["studio", "attic", "laptop"] });
  const { deviceId } = await app.device();
  const run = app.desktop(IDS.attic), work = app.desktop(IDS.laptop), admin = app.desktop(IDS.studio);

  assert.equal(kind(await run.chats()), "access");
  const own = val(await run.createChat({ project: "/backups" }));
  assert.equal(own.origin, `node:${deviceId}`);
  await start(run, own.id, "hello");
  assert.equal(kind(await run.chat(own.id)), "access", "at run not even its own chat's history");

  const r = val(await work.connect()).rights;
  const [theirs] = val(await work.chats()).sessions;
  assert.ok(theirs);
  assert.equal(readOnly(theirs, deviceId, r), "level");
  assert.equal(kind(await work.chat(theirs.id)), "ok");
  assert.equal(kind(await send(work, theirs.id, "hello")), "access");
  const there = world.desktop(IDS.laptop).sendThere(theirs.id, "approve");
  assert.ok(there);
  assert.equal(kind(await work.run(there)), "not_found", "nor its turns");
  assert.equal(val(await resume(work, theirs.id, { readOnly: true })).state, "live");
  assert.equal(kind(await work.running()), "access");

  const all = val(await admin.chats()).sessions;
  const mirror = all.find((c) => c.id === IDS.mirrorChat);
  assert.ok(mirror);
  assert.equal(readOnly(mirror, deviceId, val(await admin.connect()).rights), "other_machine");
  assert.equal(kind(await send(admin, mirror.id, "hello")), "access");
  await start(admin, IDS.editorChat, "hello");
  assert.equal(val(await admin.running()).jobs.length, 1);
});

test("a permission: allow one, deny one, and no other word leaves the phone", async () => {
  const { app, clock, world } = setup();
  const d = app.desktop(IDS.studio);
  const job = await start(d, IDS.shortChat, "approve");
  clock.step(5000);
  const first = await card(d, IDS.shortChat, job);
  const before = posts(world);
  assert.equal(kind(await d.answerPermission(first, "alow" as "allow")), "invalid");
  assert.equal(kind(await d.answerPermission(first, "allow", { scope: "chat" })), "invalid", "a scope the card doesn't offer");
  assert.equal(posts(world), before);
  val(await d.answerPermission(first, "allow"));
  clock.step(5000);
  const second = await card(d, IDS.shortChat, job);
  assert.equal(val(await d.answerPermission(second, "deny", { say: "Not today" })).noted, true);
  assert.equal(kind(await d.answerPermission(first, "allow")), "conflict");
  clock.step(5000);
  const run = val(await d.run(job));
  assert.equal(run.exited, true);
  assert.deepEqual(run.events.filter((e) => e.type === "permission_resolved").map((e) => (e as { behavior?: string }).behavior), ["allow", "deny"]);
  assert.equal(run.events.filter((e) => e.type === "tool").length, 1, "the denied command didn't run");
});

test("a question is answered; a card of an unknown kind can't be", async () => {
  const { app, clock } = setup();
  const d = app.desktop(IDS.studio);
  const q = await start(d, IDS.shortChat, "question");
  clock.step(5000);
  const ask = await card(d, IDS.shortChat, q);
  assert.equal(kind(await d.answerPermission(ask, "allow")), "invalid");
  assert.equal(kind(await d.answerQuestion(ask, [])), "invalid");
  val(await d.answerQuestion(ask, [{ header: "Basket", labels: ["Nothing"] }]));
  const u = await start(d, IDS.editorChat, "unknown");
  clock.step(5000);
  const odd = await card(d, IDS.editorChat, u);
  assert.equal(kind(await d.answerPermission(odd, "allow")), "invalid");
  val(await d.stop(u));
});

test("an answer without a reply: found on record, still waiting, answered by someone else, or changed", async () => {
  const { app, clock, world } = setup();
  const d = app.desktop(IDS.studio);
  const job = await start(d, IDS.shortChat, "approve");
  clock.step(5000);
  const ref = await card(d, IDS.shortChat, job);

  world.lose("request");
  assert.equal(kind(await d.answerPermission(ref, "deny")), "uncertain");
  assert.equal((await checkCard(d, ref)).state, "waiting");
  assert.equal((await checkCard(d, { ...ref, card: { ...ref.card, summary: "npm run other" } })).state, "changed");

  world.lose("reply");
  assert.equal(kind(await d.answerPermission(ref, "allow")), "uncertain");
  const sent = posts(world);
  const fate = await checkCard(d, ref);
  assert.equal(fate.state === "recorded" && (fate.event as { behavior?: string }).behavior, "allow");
  assert.equal(posts(world), sent, "finding out sent nothing");

  clock.step(5000);
  const next = await card(d, IDS.shortChat, job);
  assert.ok(world.desktop(IDS.studio).answerThere(IDS.shortChat, "deny"));
  assert.equal(kind(await d.answerPermission(next, "allow")), "conflict");
  const theirs = await checkCard(d, next);
  assert.equal(theirs.state === "recorded" && (theirs.event as { behavior?: string }).behavior, "deny");
});

test("a prompt without a reply is looked up, never sent again", async () => {
  for (const proposed of [undefined, ["run_key" as const]]) {
    const { app, world } = setup({ proposed });
    const d = app.desktop(IDS.studio);
    assert.equal(val(await d.connect()).keepsKeysS, proposed ? 86400 : null);
    const known = val(await d.chat(IDS.shortChat)).turns.map((t) => t.id);
    const lose = async (what: "reply" | "request", key: string) => {
      world.lose(what);
      const got = await send(d, IDS.shortChat, "long one", key);
      assert.ok(!got.ok && got.problem.kind === "uncertain" && !retryable(got.problem));
      assert.equal(got.problem.keyed, !!proposed);
      return checkSend(d, { chatId: IDS.shortChat, prompt: "long one", key, keyed: got.problem.keyed }, known);
    };
    assert.deepEqual(await lose("request", "draft-0001"), { state: "not_seen", keyed: !!proposed });
    const sent = posts(world);
    assert.equal((await lose("reply", "draft-0002")).state, proposed ? "started" : "looks_started");
    assert.equal(posts(world), sent + 1);
    assert.equal(world.desktop(IDS.studio).turnsOf(IDS.shortChat).length, known.length + 1);
    // The person sends the unchanged text again. Only a desktop with C4 knows it for the same.
    assert.equal(kind(await send(d, IDS.shortChat, "long one", "draft-0002")), proposed ? "ok" : "conflict");
    assert.equal(world.traffic.some((r) => "key" in ((r.body ?? {}) as object)), !!proposed);
  }
});

test("held: nothing starts until the person says so", async () => {
  const { app, world } = setup();
  const d = app.desktop(IDS.studio);
  assert.equal(val(await send(d, IDS.shortChat, "held subject")).state, "held");
  assert.equal(world.desktop(IDS.studio).turnsOf(IDS.shortChat).length, 1);
  assert.equal(val(await d.send({ chatId: IDS.shortChat, project: "/notes", prompt: "held subject", key: "draft-0001", force: true })).state, "started");
});

test("the long chat opens from its end and pages back to all 2,600 events", async () => {
  const { app } = setup();
  const d = app.desktop(IDS.studio);
  const first = val(await d.chat(IDS.longChat, { tail: 5 }));
  assert.equal(first.events.length, 100);
  assert.equal(first.turns.length, 130);
  let have = mergeEvents([], first), page = first;
  while (page.has_older) {
    page = val(await d.chat(IDS.longChat, { tail: 40, before: page.oldest_seq ?? 0 }));
    have = mergeEvents(have, page);
  }
  assert.equal(have.length, 2600);
  assert.equal(new Set(have.map((e) => e.seq)).size, 2600);
  assert.equal(val(await d.chat(IDS.longChat, { cursor: first.next_cursor })).events.length, 0);
});

test("stop asks, and the turn ends a moment later; steering lands in it", async () => {
  const { app, clock } = setup();
  const d = app.desktop(IDS.studio);
  const job = await start(d, IDS.shortChat, "long");
  clock.step(3000);
  val(await d.steer(job, "Skip the pictures"));
  assert.equal(val(await d.stop(job)).exited, false);
  clock.step(1000);
  const run = val(await d.run(job));
  assert.equal(run.exited, true);
  assert.deepEqual(run.events.slice(-2).map((e) => e.type), ["steer", "stopped"]);
  assert.equal(kind(await d.stop(job)), "conflict");
});

test("following and coming back: a new list, a dropped line, a restart", async () => {
  for (const proposed of [undefined, ["run_wait" as const]]) {
    const { app, clock, world } = setup({ proposed });
    const d = app.desktop(IDS.studio), desk = world.desktop(IDS.studio);
    val(await d.connect());
    const job = await start(d, IDS.shortChat, "long");
    const reads: { run: Run; fresh: boolean }[] = [];
    let relisted = false;
    const end = await new Promise<{ ended: boolean }>((done) => {
      follow(d, job, {
        sleep: clock.sleep,
        onEnd: done,
        onRun(run, fresh) {
          reads.push({ run, fresh });
          if (run.next_cursor >= 5 && !relisted) { relisted = true; desk.newList(job); }
          else if (relisted && run.next_cursor >= 3) world.down.add("lan");
        },
      });
    });
    assert.equal(end.ended, false);
    assert.equal(reads.filter((r) => r.fresh).length, 2, "the new list was noticed and drawn from its start");
    const texts = reads.flatMap((r) => r.run.events).map((e) => (e as { text?: string }).text);
    assert.equal(new Set(texts).size, texts.length, "no event twice");
    assert.equal(world.dials.some((x) => x.transport === "tailscale"), false, "the other network was up and was not tried");

    world.down.clear();
    const back = val(await resume(d, IDS.shortChat));
    assert.equal(back.state, "live");
    assert.equal(back.turn?.id, job);
    assert.ok(back.page.events.length > (back.run?.events.length ?? 0), "the chat has what the new list lacks");
    desk.restart();
    assert.equal(val(await resume(d, IDS.shortChat)).state, "ended");
    assert.equal(back.page.turns.length, 2);
  }
});

test("only the desktop's own word erases a pairing; the address changes only when it answers", async () => {
  const { app, world } = setup({ paired: ["studio", "attic"] });
  const studio = app.desktop(IDS.studio), attic = app.desktop(IDS.attic);
  const why = async (d: DesktopClient) => { const r = await d.connect(); assert.ok(!r.ok); return r.problem; };

  world.impostors.add(IDS.studio);
  const before = world.traffic.length;
  assert.equal((await why(studio)).kind, "wrong_machine");
  assert.equal(world.traffic.length, before, "nothing was sent to it");
  world.impostors.clear();

  world.desktop(IDS.studio).setNetwork("tailscale");
  const moved = await why(studio);
  assert.ok(moved.kind === "refused" && moved.why === "network" && !removedThere(moved));
  const bad = await app.move({ nodeId: IDS.studio, address: { transport: "lan", host: "192.168.1.31", port: 8792 } });
  assert.equal(!bad.ok && bad.problem.kind, "wrong_machine");
  assert.equal((await app.machines())[0]?.endpoint.host, "192.168.1.20");
  assert.ok((await app.move({ nodeId: IDS.studio, address: { transport: "tailscale", host: "100.101.4.2", port: 8792 } })).ok);
  assert.equal(kind(await studio.connect()), "ok");

  world.desktop(IDS.studio).removeDevice();
  assert.ok(removedThere(await why(studio)));
  world.desktop(IDS.attic).removeDevice();
  for (let i = 0; i < 4; i++) assert.equal((await why(attic)).kind, "unreachable", "over Cloudflare a removal looks like silence");
  assert.equal((await why(attic)).kind, "address");
});

test("the mock's levels are routes.json, and shared/node needs nothing from here, and of the rest only what tells whose chat a row is", () => {
  const { routes } = JSON.parse(readFileSync(new URL("./routes.json", import.meta.url), "utf8")) as { routes: { method: string; path: string; level: string }[] };
  for (const r of routes) assert.equal(levelFor(r.method, r.path.replace("{id}", "0123abcd")), r.level, r.path);
  assert.equal(levelFor("GET", "files/read"), null);
  const dir = new URL("../shared/node/", import.meta.url);
  for (const f of readdirSync(dir)) {
    for (const [, from] of readFileSync(new URL(f, dir), "utf8").matchAll(/^(?:import|export)[^;]*? from "([^"]+)"/gm)) if (f !== "received.ts" || from !== "../deviceRuns/guard.ts") assert.match(from ?? "", /^\.\/[a-z]+\.ts$/, f);
  }
});
