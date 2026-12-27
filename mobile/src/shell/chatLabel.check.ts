/* node --import ./shared/themes/extless.mjs --test mobile/src/shell/chatLabel.check.ts
   A job's chat in the Browser, Computer and Designs tabs: never by its prompt. Invented chats, and nothing runs. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { addBoards, BOARD_CHATS, BOARDS, withBoards } from "../../../contract/designBoards/mock.ts";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS } from "../../../contract/mock/index.ts";
import { addProjects, demoProjects } from "../../../contract/projects/mock.ts";
import { desktopSteps as browserSteps } from "../../../shared/browserView/index.ts";
import { stopWays } from "../../../shared/computerStatus/index.ts";
import { addSendTargets } from "../../../contract/projects/sendMock.ts";
import { createBoards, desktopSteps as boardSteps, feedbackGate, outcomeLine } from "../../../shared/designBoards/index.ts";
import { createMystical, withholdReceived, type Chat } from "../../../shared/node/index.ts";
import { pinWorktrees } from "../../../shared/projects/index.ts";
import { jobChat } from "../../../shared/rivendellJobs/index.ts";
import { createSessions, type Snapshot } from "../../../shared/sessions/index.ts";
import { createPhoneControls } from "../controls/phone.ts";
import { quietLink, ruleless } from "../data/quiet.ts";
import { makerLabel, NO_NAME, openLabel, openName, rowSpot } from "./chatLabel.ts";

const S = IDS.studio, L = IDS.laptop, { maker: JOB, other: PLAIN } = BOARD_CHATS, PROMPT = "INVENTED PROMPT of a client", OWN = "Laptop's own chat";
const memory = () => { const had = new Map<string, string>(); return { async getItem(k: string) { return had.get(k) ?? null; }, async setItem(k: string, v: string) { had.set(k, v); }, async removeItem(k: string) { had.delete(k); }, async getAllKeys() { return [...had.keys()]; } }; };
const until = async (f: () => boolean, what: string) => { for (let i = 0; i < 400; i++) { if (f()) return; await new Promise((r) => { setTimeout(r, 1); }); } assert.fail(what); };

/** Studio's maker chat ran a job. The same id at Laptop is an ordinary chat. */
function setup(job: object) {
  const specs = withBoards(demoDesktops()), of = (id: string) => specs.find((d) => d.id === id)!, made = of(S).chats.find((c) => c.chat.id === JOB)!;
  of(L).chats.push({ ...of(L).chats[0]!, chat: { ...of(L).chats[0]!.chat, id: JOB, title: OWN } });
  Object.assign(made.chat, { title: PROMPT, origin: "rivendell:team", device: null, team: null, job });
  const world = createMockWorld(specs, { latencyMs: 0 });
  for (const name of ["studio", "laptop"] as const) { const { grant, code } = DEMO_PAIRING[name]; world.desktop(IDS[name]).openCode(grant, code, true); world.pairNow(IDS[name], grant); }
  world.desktop(L).setLevel("admin");
  addProjects(world, demoProjects()); addBoards(world); addSendTargets(world);
  const storage = memory(), gate = feedbackGate(quietLink(world.link)), placed = withholdReceived(gate.link), link = ruleless(pinWorktrees(placed, storage).link);
  const controls = createPhoneControls({ app: createMystical({ link, pairing: world.pairing }), queueTarget: () => ({ state: "exact" }), lists: placed.rows }), { app } = controls;
  const sessions = createSessions({ app, storage, jobOf: jobChat }), boards = createBoards({ verifies: () => true, link, gate, desktop: (id) => app.desktop(id), keep: storage, guard: { blocked: (n, c) => controls.blocked(n, c), tray: (n, c) => controls.trays.of(n, c).get() } });
  /** As a tab gets it: the chat's page, its row and the sidebar's record. */
  const label = async (node: string, id: string) => {
    const s = await sessions.session(node, id), list = await sessions.chats(node);
    await until(() => s.getSnapshot().link === "online", "opens");
    const now = s.getSnapshot(), chat = list.ok ? list.value.chats.find((c) => c.id === id) : undefined;
    sessions.release(s);
    return { raw: now.title, listed: chat?.title, tab: openLabel(now, controls.rowOf(node, id).get(), { chat, ref: { title: now.title } }) };
  };
  return { world, controls, boards, label, runs: () => world.traffic.filter((r) => /\/(run|send)$/.test(r.path)).length };
}

test("a job's chat has the sidebar's name in the three tabs, and an ordinary one its own", async () => {
  for (const [job, name] of [[{ kind: "review" }, "Review"], [{ kind: "review", title: "Fix sample.example/path?item=fake now" }, "Review"], [{ kind: "review", title: "Fix the login" }, "Fix the login"]] as const) {
    const k = setup(job);
    assert.deepEqual(await k.label(S, JOB), { raw: PROMPT, listed: name, tab: name });
    assert.deepEqual(await k.label(L, JOB), { raw: OWN, listed: OWN, tab: OWN }, "one id on two desktops is two chats");
    const plain = await k.label(S, PLAIN);
    assert.equal(plain.tab, plain.raw);
  }
});

test("a copy is named by what it is a copy of, a teammate's stays what it was, and what nobody can tell has no name", () => {
  const chat = (o: object) => ({ id: "c", title: PROMPT, project: "/shop", origin: "dashboard", ...o }) as unknown as Chat, now = (c: Chat | null, received: Snapshot["received"] = null) => ({ chat: c, title: PROMPT, received });
  const copy = chat({ origin: "mirror:far" }), row = (origin: string) => chat({ origin: "mirror:far", mirror: { node: "far", origin, project: "/x" } }), ref = { title: PROMPT };
  assert.equal(openLabel(now(copy), row("rivendell:team"), { ref }), "Rivendell job");
  assert.equal(openLabel(now(copy), row("dashboard"), { ref }), PROMPT);
  for (const [c, r] of [[copy, null], [copy, { ...row("dashboard"), id: "another" }], [null, null]] as const) assert.equal(openLabel(now(c), r, { ref }), NO_NAME);
  assert.equal(openLabel({ ...now(chat({ origin: "device-run:1", job: { kind: "review" } }), "device_run"), title: "A teammate's run" }, null, { ref }), "A teammate's run");
  assert.equal(makerLabel(chat({ origin: "device-run:1", job: { kind: "review" }, device: {}, team: null }), PROMPT), "A teammate's run");
  assert.equal(makerLabel(null, PROMPT), null);
});

test("the boards of a project name a job's chat no other way, from the list to what became of a message", async () => {
  const k = setup({ kind: "review" });
  await k.boards.refresh(S, PLAIN);
  const made = k.boards.list(S, PLAIN).boards!.find((b) => b.id === BOARDS.shop)!;
  assert.equal(made.makerTitle, PROMPT, "the desktop's own word");
  assert.equal(makerLabel(k.controls.rowOf(S, JOB).get(), made.makerTitle!), null, "before its list was read");
  await k.label(S, JOB);
  assert.equal(makerLabel(k.controls.rowOf(S, JOB).get(), made.makerTitle!), "Review");
  assert.equal(makerLabel(k.controls.rowOf(S, PLAIN).get(), "The basket"), "The basket");
  const said = async (chatId: string) => {
    const desk = k.boards.open(S, chatId, BOARDS.shop);
    await desk.refresh();
    const got = await desk.review([], "Bigger buttons");
    assert.ok(got.ok, JSON.stringify(got));
    const sent = await desk.confirm(got.value, {});
    assert.ok(sent.ok, JSON.stringify(sent));
    desk.close();
    return [got.value.target.title, outcomeLine(sent.value, "Studio")] as const;
  };
  const job = await said(JOB);
  assert.equal(job[0], "Review"); assert.match(job[1], /“Review”/);
  const plain = await said(PLAIN), { raw } = await k.label(S, PLAIN);
  assert.equal(plain[0], raw); assert.ok(plain[1].includes(`“${raw}”`));
});

test("where a person has to find the chat at the desktop, a name that isn't its own there is never given as one", () => {
  const chat = (o: object) => ({ id: "c", title: PROMPT, project: "/shop", origin: "rivendell:team", ...o }) as unknown as Chat, name = (c: Chat) => openName({ chat: c, title: c.title ?? "", received: null }, null, { ref: {} });
  const job = name(chat({ job: { kind: "review" } })), same = name(chat({ title: "Fix the login", job: { kind: "review", title: "Fix the login" } })), plain = name(chat({ origin: "dashboard", title: "Review" }));
  assert.deepEqual([job.chat, same, plain], ["Review", { chat: "Fix the login" }, { chat: "Review" }], "an ordinary chat can be called that");
  const own = { k: "own" } as const, look = { now: null, before: null, looking: false, problem: null }, said = ({ chat: c, spot }: typeof job) => JSON.stringify([browserSteps("Studio", c, own, spot), stopWays(look, "Studio", c, spot), boardSteps("Studio", c, "Checkout ideas", undefined, spot)]);
  assert.equal(said(job).split("under Rivendell jobs (this phone calls it “Review”; its name there may differ)").length, 5, "all four that name it");
  assert.doesNotMatch(said(job), /the chat “Review”|open “Review”|menu of “Review”|INVENTED/);
  assert.match(said(plain), /open the chat “Review”.*open “Review” and press.*menu of “Review” in/); assert.match(said(same), /the chat “Fix the login”/);
  assert.match(rowSpot(chat({}), "Rivendell job")!, /its name there may differ/); assert.equal(rowSpot(null, "x"), undefined);
});

test("a chat renamed at the desktop during a review stops it, also when its safe name is the same", async () => {
  const k = setup({ kind: "review" }), desk = k.boards.open(S, JOB, BOARDS.shop);
  await desk.refresh();
  const got = await desk.review([], "Bigger buttons"); assert.ok(got.ok);
  k.world.desktop(S)["chats"].get(JOB)!.chat.title = "INVENTED PROMPT, another";
  const sent = await desk.confirm(got.value, {}), { review } = desk.get();
  assert.deepEqual([!sent.ok && sent.problem.kind === "not_done" && sent.problem.why, review?.changed, review?.target.title, k.runs()], ["changed", ["the chat"], "Review", 0]);
  assert.doesNotMatch(JSON.stringify(desk.get()), /INVENTED/); desk.close();
});

test("each tab takes its name from here", () => {
  const src = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
  for (const f of ["./Browser.tsx", "./Panels.tsx", "./Boards.tsx"]) { assert.match(src(f), /openName\(/, f); assert.doesNotMatch(src(f), /now\??\.(chat\??\.)?title|ref\.title/, f); }
  assert.match(src("./Boards.tsx"), /makerLabel\(/);
  assert.match(src("./Chat.tsx"), /<ProjectDocs [^>]*\{\.\.\.openName\(open\.now, null, at\)\}/); assert.match(src("./ChatTools.tsx"), /<ChatAsideHost [^>]*chat=\{openLabel\(/);
  for (const f of ["ProjectDocs", "Reader"]) assert.doesNotMatch(src(`../projectDocs/${f}.tsx`), /source\.chat\b/, f);
});
