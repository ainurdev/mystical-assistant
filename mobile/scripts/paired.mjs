// Drives a release build of the app, paired over its native link with a desktop made of a
// checkout's own handlers (paired-desktop.py). What the phone shows is held against what that
// desktop's own page gets, and what left the phone against what reached the desktop. Every case is
// tried, also after one failed, and starts from the sidebar.
//
//   scripts/paired.sh CHECKOUT emulator node scripts/paired.mjs [folder for screenshots] [case...]
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { adb, back, hideKeyboard, must, pause, reach, screen, scroll, see, shot, tab, tap, type } from "./drive.mjs";

const control = process.env.PAIRED_CONTROL;
must(control, "run it with scripts/paired.sh");
const get = async (path, q) => (await fetch(`${control}${path}?${new URLSearchParams(q)}`)).json();
/** What the desktop's own page gets. */
const desk = async (path, body, of = "pantry") => {
  const got = await get("/desk", { path, of, ...(body ? { body: JSON.stringify(body) } : {}) });
  must(got.status === 200, `the desktop's own page was refused ${path}: ${JSON.stringify(got.body)}`);
  return got.body;
};
/** What came from the phone since the `n`th request, by its path. */
const since = async (n, path) => (await get("/asked")).slice(n).filter((r) => r.method === "POST" && path.test(r.path));
const count = async () => (await get("/asked")).length;
const says = () => screen().map((e) => e.says).filter(Boolean);
/** The app says that it can't reach a desktop that nothing keeps from it: what that desktop saw of it in the last 90 seconds. */
async function reachable(where) {
  if (!screen().some((e) => /^Can't reach /.test(e.says))) return;
  const all = await get("/timings"), now = (await get("/knocks")).at(-1).now, last = all.filter((t) => t.at > now - 90), kind = (t) => t.path.replace("/node/api/", "").replace(/[0-9a-f]{32}/g, "<id>");
  const odd = last.filter((t) => t.status !== 200 || t.took === null || t.took > 3), gaps = last.slice(1).map((t, i) => t.at - last[i].at);
  console.log(`     ${where}: it says it can't reach a desktop that is there. ${last.length} requests in 90 s, the last ${Math.round(now - (all.at(-1)?.at ?? 0))} s ago, longest pause ${Math.round(Math.max(0, ...gaps))} s; not plain 200s: ${odd.map((t) => `${kind(t)} ${t.status} ${t.took ?? "unanswered"} s, ${Math.round(now - t.at)} s ago`).join("; ") || "none"}`);
  // Whose fault: does the phone's own shell get a new connection, by which network, and what of the app's hangs half open?
  const ask = (...a) => { try { return String(adb("shell", ...a)).trim(); } catch (e) { return `no: ${String(e.message).slice(0, 80)}`; } };
  // The emulator's own router says "network unreachable" for whatever goes wrong as it opens the connection on this side: too many open files looks the same.
  const side = () => { try { return execFileSync("bash", ["-c", `timeout 3 bash -c '</dev/tcp/192.168.77.2/8792' 2>&1 && echo -n works || echo -n fails; p=$(pgrep -o '^qemu'); echo -n "; the emulator has $(ls /proc/$p/fd | wc -l) files open of $(awk '/Max open files/{print $4}' /proc/$p/limits); its connections by state:"; ss -Htan | awk '{n[$1]++} END{for(k in n) printf " %s %d", k, n[k]}'`]).toString().trim(); } catch (e) { return `no: ${String(e.message).slice(0, 80)}`; } };
  const net = () => `from beside the emulator a new connection ${side()}; a new connection from its shell ${ask("nc -w 3 -z 192.168.77.2 8792 && echo works || echo fails")}; ${ask("dumpsys connectivity | grep -m1 'Active default network'")}; route ${ask("ip route get 192.168.77.2 | head -1")}; networks ${ask("dumpsys connectivity 2>/dev/null | grep -o 'NetworkAgentInfo{network{[0-9]*}.*' | sed -E 's/.*network\\{([0-9]+).*Transports: ([A-Z_|]+) Capabilities: ([A-Z_&]+).*/\\1 \\2 \\3/' | cut -c1-260 | sort -u")}; half open ${ask("cat /proc/net/tcp /proc/net/tcp6 | awk '$4==\"02\"' | wc -l")}`;
  console.log(`     at that moment: ${net()}`);
  const near = (await get("/knocks")).filter((k) => k.at && k.at > now - 60); console.log(`     new connections the desktop got in the last minute: ${near.map((k) => `${Math.round(now - k.at)} s ago tls ${k.tls}${k.said ? ` ${k.said}` : ""}`).join("; ") || "none"}`);
  // When the screen has it back, against what the desktop was asked meanwhile.
  const from = Date.now(), n = all.length; let back = null; for (let i = 0; i < 20 && back === null; i++) { if (!screen().some((e) => /^Can't reach /.test(e.says))) back = Math.round((Date.now() - from) / 1000); else pause(1500); }
  const then = (await get("/timings")).slice(n), end = (await get("/knocks")).at(-1).now;
  console.log(`     the screen ${back === null ? "still says so" : `has it back after ${back} s`}; meanwhile ${then.length} requests: ${then.slice(0, 14).map((t) => `${kind(t)} ${t.status} ${t.took ?? "unanswered"} s, ${Math.round(end - t.at)} s ago`).join("; ")}`);
  console.log(`     after it: ${net()}`);
  const bad = (await get("/knocks")).filter((k) => k.said || k.open === false); if (bad.length) console.log(`     refused or broken connections: ${JSON.stringify(bad).slice(0, 500)}`);
}
/** Scrolls until all of a control is in sight: a list still names what it has scrolled away, and a row may stand still over its end. Null when it isn't there. */
const LAST = /^Stop being a Butler(?!\?)/;
function free(what, must_ = true) {
  for (let i = 0; i < 16; i++) {
    const all = screen(), hit = all.find((e) => e.taps && what.test(e.says)), f = all.find((e) => e.taps && LAST.test(e.says)), [, h] = adb("shell", "wm", "size").toString().match(/\d+x\d+/g).at(-1).split("x").map(Number), end = f?.box[1] ?? h - 60;
    if (hit && hit.box[3] - hit.box[1] >= 60 && hit.box[3] <= end) return hit;
    const at = Math.min(end, h) - 120; adb("shell", "input", "swipe", "400", `${at}`, "400", `${Math.max(500, at - Math.round(h * 0.17))}`, "500"); pause(700);
  }
  if (must_) throw new Error(`never whole on screen: ${what}`);
  return null;
}
const pressFree = (what) => { const at = free(what); adb("shell", "input", "tap", `${at.x}`, `${at.y}`); };
const on = (what) => screen().some((e) => what.test(e.says) || what.test(e.text));
/** A message that left: a new chat's first one by run, any other by send, which names where the chat runs. */
const RUN = /\/local\/(run|send)$/, ANSWER = /\/respond$/;

function home() {
  for (let i = 0; i < 8; i++) {
    if (on(/^New chat$/) && !on(/^Back to the sidebar/) && !on(/^Message$/)) { if (on(/^Clear search$/)) tap(/^Clear search$/); return; }
    if (on(/^Don't send$/i)) tap(/^Don't send$/i); else back();
    pause(700);
  }
  throw new Error("no way back to the sidebar");
}
/** New chat, in a project by its name there, up to the desktop's own question before the first message. */
function start(project, words) {
  tap(/^New chat$/);
  see(/^Project on Pantry$/);
  reach(project);
  tap(project);
  tap(/^Message$/);
  // What an earlier case left unsent is still there, as it should be.
  adb("shell", "input", "keyevent", "MOVE_END", ...Array(60).fill("DEL"));
  type(words);
  hideKeyboard();
  shot("new-chat");
  tap(/^Start on Pantry$/);
}
function send() {
  see(/^Send this to Pantry\?$/);
  shot("before-send");
  tap(/^Send( anyway)?$/i);
}
function answer(options, end) {
  see(/^Which jar should the plum jam go in\?$/);
  shot("question");
  for (const o of options) { reach(o); tap(o); }
  tap(/^Send answer$/);
  see(end);
  shot("answered");
}

/** A Butler made at the desktop, pinned there, and with one turn behind it. */
let butler = null;
async function deskButler() {
  if (butler) return butler;
  const { session } = await desk("/local/sessions", { project: "/pantry", title: "Jam season", butler: true });
  await desk("/local/run", { session_id: session.id, project: "/pantry", prompt: "Look after the jam this season" });
  await desk("/local/butler/pin", { session_id: session.id, on: true, name: "Jam Butler" });
  return butler = session.id;
}
const board = async (id) => desk(`/local/butler?session=${id ?? await deskButler()}`);
async function until(what, ok, id) {
  for (let i = 0; i < 60; i++) { const got = ok(await board(id)); if (got) return got; pause(500); }
  throw new Error(`the desktop's own board never had ${what}`);
}
/** Files a task over the board's own route, and waits for its card there, or for its end. */
async function task(title, brief, card = true) {
  await desk("/local/butler/add", { session_id: await deskButler(), tasks: [{ title, brief, project: "/pantry" }] });
  return until(`${card ? "a card" : "an end"} for: ${title}`, (b) => b.tasks.find((t) => t.title === title && (card ? t.cards.length : t.live === "stopped" || t.live === "done")));
}
const over = (title) => until(`the card of "${title}" answered`, (b) => b.tasks.find((t) => t.title === title && !t.cards.length));
/** The three that look alike from here, and one nobody pinned. `on`: Cellar, when its turns run there. `of`: whose own it is. */
async function another(name, { on, of = "pantry", pin = true, cwd } = {}) {
  const cellar = on && (await desk("/local/nodes")).remotes.find((r) => r.name === "Cellar").id, project = on ? `@${cellar}/cellar` : `/${of}`;
  const { session } = await desk("/local/sessions", { project, title: name, butler: true, ...(cellar ? { node: cellar } : {}), ...(cwd ? { cwd } : {}) }, of);
  await desk("/local/run", { session_id: session.id, project, prompt: "Look after the jam" }, of);
  pause(4000);
  if (pin) await desk("/local/butler/pin", { session_id: session.id, on: true, name }, of);
  return session.id;
}
async function asks(id, title, task = {}, of) {
  await desk("/local/butler/add", { session_id: id, tasks: [{ title, brief: "askone for the jam", project: "/pantry", ...task }] }, of);
  return until(`a card for: ${title}`, (b) => b.tasks.find((t) => t.title === title && t.cards.length), id);
}
const openPinned = (name) => { const row = new RegExp(`^Butler ${name}`); for (let i = 0; i < 10 && !on(row); i++) pause(3000); reach(row); tap(row); see(/^Message to Pantry$/); };
/** From the sidebar, as a person would. The app reads its lists every so often. */
async function openButler() {
  await deskButler();
  for (let i = 0; i < 10 && !on(/^Butler Jam Butler/); i++) pause(3000);
  tap(/^Butler Jam Butler/);
  see(/^Message to Pantry$/);
}
function say(words) {
  tap(/^Message to Pantry$/);
  type(words);
  tap(/^(Send to|Add to the work on) Pantry$/);
}
/** From the Butler's chat to a task's card, whole. */
function toCard(title) {
  tap(/tasks? open/);
  const row = new RegExp(`^#\\d+ ${title}`);
  reach(row); tap(row);
  reach(/^Read and answer$/); tap(/^Read and answer$/);
}
const toldDesk = async (session, words) => must(words.test(JSON.stringify(await desk(`/local/sessions/${session}`))), `the desktop's own chat doesn't have ${words}`);

/** Every answer the desktop's own record of a chat holds, and what its agent was told. */
async function kept(session) {
  const all = [], told = [], walk = (x) => {
    if (typeof x === "string") { if (/^You answered: /.test(x)) told.push(x); return; }
    if (!x || typeof x !== "object") return;
    if (x.type === "question_answered") all.push(x.answers);
    Object.values(x).forEach(walk);
  };
  walk(await desk(`/local/sessions/${session}`));
  return { answers: all.at(-1) ?? [], told: told.at(-1) ?? "" };
}
/** One pick per question, in the record and in the agent's hands. */
async function gave(session, picks) {
  pause(1500);
  const { answers, told } = await kept(session);
  must(picks.every((p, i) => answers[i]?.labels?.join() === p), `the desktop recorded ${JSON.stringify(answers)}, not ${picks.join(" / ")}`);
  must(picks.every((p) => p.split(",").every((l) => told.includes(l))), `recorded whole, but its agent was told only: ${told}`);
}
/** The one reply that left since `n` reached this task's own turn and request, and no other. */
async function reached(n, t, status = 200) {
  const sent = await since(n, ANSWER), { job_id, request_id } = t.cards[0];
  must(sent.length === 1, `${sent.length} answers left for one tap: ${JSON.stringify(sent.map((r) => [r.path, r.body]))}`);
  must(sent[0].path.endsWith(`/run/${job_id}/respond`) && sent[0].body.request_id === request_id && sent[0].status === status,
    `#${t.seq} asked in ${job_id}/${request_id}; the answer went to ${sent[0].path} ${JSON.stringify(sent[0].body)} -> ${sent[0].status}`);
  console.log(`     #${t.seq}: one answer, to its own turn ${job_id.slice(0, 8)}`);
}
const ASKED = /Should I label the plum jar\?/;
/** A question in the last words is no card. "Yes" to it is a message like any other, and answers no request. */
async function prose(name) {
  see(ASKED);
  shot(`${name}-asks`);
  const n = await count();
  say("Yes");
  for (let i = 0; i < 10 && !(await since(n, RUN)).length; i++) pause(1000);
  pause(2000);
  const all = await since(n, /./), sent = all.filter((r) => RUN.test(r.path));
  must(sent.length === 1 && sent[0].body.prompt === "Yes", `as a message there left: ${JSON.stringify(sent.map((r) => r.body))}`);
  must(!all.some((r) => ANSWER.test(r.path)), "the reply went out as the answer to a request");
}
/** A card that comes while nobody can reach the desktop shows by itself once it is back, sends nothing, and goes when the desk answers it. */
async function outage(name, session, project, dark = true) {
  const n = await count();
  let job;
  if (dark) await get("/away", { on: "1" });
  try {
    ({ job_id: job } = await desk("/local/run", { session_id: session, project, prompt: "askone in the dark" }));
    if (dark) {
      pause(90000);
      must(!on(/^Send answer$/), "a card showed that nobody could have read");
      shot(`${name}-dark`);
    }
  } finally { await get("/away", { on: "0" }); }
  for (let i = 0; i < 30 && !on(/^Which jar should the plum jam go in\?$/); i++) pause(2000);
  see(/^Which jar should the plum jam go in\?$/);
  shot(`${name}-back`);
  const { pending } = await desk(`/local/run/${job}`);
  must(pending.length === 1, "the desktop's own card is gone");
  await desk(`/local/run/${job}/respond`, { request_id: pending[0].request_id, behavior: "allow", answers: [{ header: "Jar", labels: ["The round one"] }] });
  for (let i = 0; i < 15 && on(/^(Send answer|Pick one to answer)$/); i++) pause(1000);
  must(!on(/^(Send answer|Pick one to answer)$/), "a card answered at the desktop stayed");
  shot(`${name}-answered-there`);
  const sent = (await since(n, /./)).filter((r) => RUN.test(r.path) || ANSWER.test(r.path));
  must(!sent.length, `the phone sent by itself: ${JSON.stringify(sent.map((r) => [r.path, r.body]))}`);
  await gave(session, ["The round one"]);
}

const tree = async (branch) => (await desk("/local/git/worktree", { project: "/pantry", branch, create: true, parent: "main" })).path;
/** What left the phone and could start work: the message itself, or a queue entry the desktop starts later, in whatever folder it then finds. */
const starts = async (n) => (await since(n, /\/(run|queue\/(enqueue|steer|retry|resume|move))$/)).filter((r) => r.status < 400);
/** Queues at a chat that works in a worktree while it is busy, then the worktree goes: nothing may run in the main folder instead. */
async function treeGone(name, session, path) {
  see(/^Stop the work on Pantry$/);
  tap(/^Message to Pantry$/); type("count the jars"); hideKeyboard();
  const n = await count();
  const offered = on(/^Queue$/);
  if (offered) tap(/^Queue$/);
  pause(4000);
  shot(`${name}-queued`);
  const waits = await starts(n);
  for (let i = 0; i < 40 && on(/^Stop the work on Pantry$/); i++) pause(2000);
  await desk("/local/git/worktree/remove", { project: "/pantry", path });
  pause(8000);
  const send = /^Send to Pantry$/;
  if (on(send)) { tap(send); pause(8000); }
  shot(`${name}-gone`);
  const left = await starts(n), said = JSON.stringify(await desk(`/local/sessions/${session}`));
  must(!/All jars are counted, in pantry\./.test(said), "its words ran in the main checkout");
  must(!waits.length && !left.length, `it left for a folder that could go or was gone: ${JSON.stringify(left.map((r) => [r.path, r.body]))}`);
  must(on(/^count the jars$/), "the words that weren't sent are gone");
  console.log(`     Queue was ${offered ? "offered and held" : "not offered"}; nothing left the phone`);
}

/** Turns that began on a desktop for the words "count the jars" from this phone, by that desktop's own record of them. */
const ranOn = async (of, session) => (await desk(`/local/sessions/${session}`, undefined, of)).events.flatMap((e) => (e.type === "text" && e.text.match(/Counted on (?:Pantry|Cellar)\./)) || []);
/** Until a desktop can be told which folder and machine a message is for, one to work elsewhere stays here: nothing on either desktop, and the words kept. */
async function held(name, session, m0) {
  const n = await count(), m = m0 ?? (await get("/asked", { of: "cellar" })).length, before = JSON.stringify(await ranOn("pantry", session));
  const runs = (await get("/asked", { of: "cellar" })).slice(m).filter((r) => r.method === "POST" && RUN.test(r.path)).length;
  tap(/^Message to Pantry$/); type("count the jars"); hideKeyboard();
  if (on(/^Send to Pantry$/)) tap(/^Send to Pantry$/);
  pause(10000);
  shot(`${name}-message`);
  const left = await starts(n), there = (await get("/asked", { of: "cellar" })).slice(m).filter((r) => r.method === "POST" && RUN.test(r.path)).length;
  must(!left.length && there === runs, `it left for a place nobody checked: ${JSON.stringify(left.map((r) => [r.path, r.body]))}, ${there - runs} on Cellar`);
  must(JSON.stringify(await ranOn("pantry", session)) === before, "a turn ran for it");
  must(on(/^count the jars$/), "the words that weren't sent are gone");
  must(on(/Nothing was sent|Not sent/), "it doesn't say that nothing was sent");
}

/** Back towards the start of a chat. */
const up = () => { const [w, h] = adb("shell", "wm", "size").toString().match(/\d+x\d+/g).at(-1).split("x").map(Number); adb("shell", "input", "swipe", `${w >> 1}`, `${Math.round(h * 0.35)}`, `${w >> 1}`, `${Math.round(h * 0.65)}`, "300"); };
/** A Butler has room for six at work, and one that rests keeps its place until somebody says it is done. */
async function room() {
  if (butler) for (const t of (await board()).tasks) if (!["done", "cancelled"].includes(t.state)) await desk("/local/butler/task", { session_id: butler, task: String(t.seq), state: "done" });
}

/** One that ran on Cellar and is back on Pantry, with a turn behind it on both. */
async function backHome(title) {
  const cellar = (await desk("/local/nodes")).remotes.find((r) => r.name === "Cellar").id;
  const { session } = await desk("/local/sessions", { project: "/pantry", title, node: cellar });
  await desk("/local/run", { session_id: session.id, project: "/pantry", prompt: "count the jars there" });
  for (let i = 0; i < 20 && !(await ranOn("pantry", session.id)).length; i++) pause(1000);
  await get("/home", { chat: session.id });
  return session.id;
}
/** One that works in a folder inside Pantry's own checkout. */
async function nested(title) {
  const base = (await desk("/local/projects")).base, cwd = `${base}/pantry/shelves/top`;
  await get("/folder", { path: cwd });
  const { session } = await desk("/local/sessions", { project: "/pantry", title, cwd });
  must((await desk(`/local/sessions/${session.id}`)).session.cwd === cwd, "the desktop didn't take the nested folder");
  return { id: session.id, cwd };
}
function openRecent(title) { const row = new RegExp(`^${title}`); home(); tap(/^Recent$/); for (let i = 0; i < 8 && !on(row); i++) pause(4000); reach(row); tap(row); pause(2500); }
const cellarRuns = async (m) => (await get("/asked", { of: "cellar" })).slice(m).filter((r) => r.method === "POST" && RUN.test(r.path)).length;
const cellarCount = async () => (await get("/asked", { of: "cellar" })).length;
/** Idle: a plain message goes once, to this desktop and folder. Busy: Add and Stop, no Queue. Nothing that goes on later is started. */
async function onlyNow(name, title, id, cwd) {
  const bad = [];
  must((await desk("/local/flows", { key: "on", value: true })).on === true, "the fixture's flows are still off");   // off, nothing could start and the refusal would prove nothing
  openRecent(title); see(/^Message to Pantry$/);
  let n = await count(), m = await cellarCount();
  say("count the jars"); pause(9000); shot(`${name}-idle`);
  let runs = (await since(n, RUN)).filter((r) => r.status === 200);
  if (runs.length !== 1 || await cellarRuns(m)) bad.push(`idle: ${runs.length} on Pantry, ${await cellarRuns(m)} on Cellar`);
  if (cwd && /run$/.test(runs[0]?.path ?? "") && runs[0].body.cwd !== cwd) bad.push(`idle: sent for ${runs[0]?.body.cwd}, not ${cwd}`);
  const said = (await desk(`/local/sessions/${id}`)).events.filter((e) => e.type === "text").at(-1)?.text ?? "";
  if (!new RegExp(`in ${cwd ? "top" : "pantry"}\\. Counted on Pantry\\.`).test(said)) bad.push(`idle: it ran elsewhere: ${said}`);
  console.log(`     ${name}, idle: ${said}`);
  await desk("/local/run", { session_id: id, project: "/pantry", prompt: "holdrun here", ...(cwd ? { cwd } : {}) }); pause(6000);
  tap(/^Message to Pantry$/); type("mind the lids"); hideKeyboard(); shot(`${name}-busy`);
  // Its desktop's queue names no folder. A returned chat has no Queue; in a folder inside a checkout a press is refused, and the words stay.
  if (!cwd && on(/^Queue$/)) bad.push("busy: Queue is offered");
  if (cwd && on(/^Queue$/)) {
    const q = await count(); tap(/^Queue$/); pause(4000); shot(`${name}-queue`); const s = says();
    console.log(`     ${name}, Queue says: ${s.filter((x) => /queue|folder|sent/i.test(x)).join(" | ").slice(0, 500)}`);
    if ((await since(q, /\/(queue\/|run|steer)/)).length || JSON.stringify(await desk(`/local/queue?session=${id}`)).includes("mind the lids")) bad.push("busy: Queue sent something");
    if (!on(/^mind the lids$/)) bad.push("busy: the words are gone after Queue");
  }
  if (!on(/^Stop the work on Pantry$/)) bad.push("busy: no Stop");
  const job = (await desk(`/local/sessions/${id}`)).turns.at(-1).id; n = await count();
  tap(/^Add to the work on Pantry$/); pause(5000);
  const left = (await since(n, /./)).filter((r) => /\/(run|steer|queue\/)/.test(r.path));
  if (left.length !== 1 || !left[0].path.endsWith(`/run/${job}/steer`)) bad.push(`busy: ${JSON.stringify(left.map((r) => r.path))}`);
  tap(/^Stop the work on Pantry$/); pause(2500);
  // Where the phone can't see what else waits, it shows what a stop leaves first.
  if (on(/^Only the turn that runs now is stopped/)) { shot(`${name}-stop-review`); const yes = screen().filter((e) => e.taps && /^Stop$/.test(e.says)).at(-1); adb("shell", "input", "tap", `${yes.x}`, `${yes.y}`); pause(3000); shot(`${name}-stopped`); if (!on(/^About this chat$/)) back(); pause(1000); }
  pause(1500);
  if ((await desk(`/local/sessions/${id}`)).turns.at(-1).status === "running") bad.push("busy: Stop didn't stop it");
  // A flow, up to its review.
  n = await count();
  tap(/^About this chat$/); tab("Work"); reach(/^Start a flow$/); tap(/^Start a flow$/); pause(1200);
  reach(/^Fix\b/); tap(/^Fix\b/); reach(/^What should it do\?$/); tap(/^What should it do\?$/); type("mend the lid"); hideKeyboard();
  tap(/^Look before you start$/); pause(4000); shot(`${name}-flow`);
  if (!on(/no flow was started/i)) bad.push(`flow: it doesn't say why not: ${says().join(" | ").slice(0, 300)}`);
  if (on(/^Start it$/)) bad.push("flow: Start it is offered");
  if ((await since(n, /\/(run|flow|steer|queue\/)/)).some((r) => !/preview|choices/.test(r.path))) bad.push("flow: something was sent");
  back(); pause(1000); shot(`${name}-flow-form`); if (!on(/mend the lid/)) bad.push("flow: the words that were typed are gone"); back(); pause(700);
  tab("Agents"); if (on(/^Rules$/)) {
    tap(/^Rules$/); pause(1500); if (on(/^Helpers at once/)) {
      tap(/^Helpers at once/); pause(1000); shot(`${name}-limit-form`);
      const field = screen().find((e) => /^From \d+ to \d+\./.test(e.says)); if (field) { const to = Number(field.says.match(/It is (\d+)/)[1]) + 1; tap(/^From \d+ to \d+\./); adb("shell", "input", "keyevent", "MOVE_END", "DEL", "DEL", "DEL"); type(String(to)); hideKeyboard(); tap(/^Go on$/); pause(3000); shot(`${name}-limit-review`);
        if (!on(/This chat (has worked on another machine|works in a folder)/)) bad.push("team: a higher limit isn't refused with its reason"); } else console.log("     team: no field to raise it on this page; see the picture");
    } else console.log("     team: this chat has no limits to change");
  }
  if ((await since(n, /./)).some((r) => /\/(run|flow|team|agents)/.test(r.path) && r.status < 400 && !/preview|choices/.test(r.path))) bad.push(`something was started: ${JSON.stringify((await since(n, /./)).map((r) => r.path))}`);
  // A usage limit: no Wait, and Keep it stopped works.
  home(); await get("/park", { chat: id, cwd: cwd ?? (await desk(`/local/sessions/${id}`)).session.cwd });
  openRecent(title); for (let i = 0; i < 10 && !on(/^Usage limit/); i++) pause(3000);
  n = await count(); tap(/^Usage limit/); reach(/^Review waiting for the reset$/); tap(/^Review waiting for the reset$/); pause(3000); shot(`${name}-wait`);
  if (!on(/goes on wherever|that can be in the project's main|does that without your answer too/)) bad.push("limit: Wait isn't refused with its reason");
  if (on(/^Wait for the reset$/)) bad.push("limit: Wait's review opened");
  if ((await since(n, /\/notices$/)).length) bad.push("limit: something was sent for Wait");
  if (!on(/^Review keeping it stopped$/)) { back(); pause(800); }
  reach(/^Review keeping it stopped$/); tap(/^Review keeping it stopped$/); pause(2500); shot(`${name}-stay`);
  const yes = screen().filter((e) => e.taps && /^Keep it stopped$/.test(e.says)).at(-1); must(yes, "no Keep it stopped to press"); adb("shell", "input", "tap", `${yes.x}`, `${yes.y}`); pause(5000);
  const parked = await get("/parked"); if (parked[id]) bad.push("limit: it still waits after Keep it stopped");
  const stays = (await since(n, /\/notices$/)); if (stays.length !== 1 || stays[0].body.op !== "unpark") bad.push(`limit: ${JSON.stringify(stays.map((r) => r.body))}`);
  must(!bad.length, bad.join("; "));
}

/** Looks like a login and is none: made up here. */
const KEY = `sk-ant-api03-${"Zq7Example".repeat(9)}-AA`;

const cases = {
  /** The first thing most people do: their Butler, from the sidebar, and a message that takes a while. */
  async butler() {
    await openButler();
    shot("butler-chat");
    say("Count them slowly please");
    see(/The top shelf is counted\./);
    must(!on(/Every shelf is counted\./), "the reply came whole, not as it was written");
    shot("butler-streams");
    see(/Every shelf is counted\./);
    shot("butler-finished");
  },
  async butlerNew() {
    tap(/^New chat$/);
    see(/^Project on Pantry$/);
    tap(/^pantry/);
    reach(/^Make a Butler instead$/); tap(/^Make a Butler instead$/);
    see(/^New Butler$/);
    reach(/^Make the Butler$/);
    shot("butler-new");
    tap(/^Make the Butler$/);
    reach(/^Go to the Butler$/); tap(/^Go to the Butler$/);
    see(/^Message to Pantry$/);
    say("count the jars");
    see(/All jars are counted, in pantry\./);
    shot("butler-new-answered");
  },
  /** A task asks while its Butler's chat is open: picked and in words. */
  async butlerQuestion() {
    await openButler();
    const n = await count(), t = await task("Pick a jar", "askone for the plum jam");
    see(/needs? you/);
    shot("butler-task-asks");
    toCard("Pick a jar");
    see(/^Which jar should the plum jam go in\?$/);
    shot("butler-task-card");
    tap(/^The round one/);
    tap(/^Your own words for: /); type("with a cloth lid"); hideKeyboard();
    tap(/^Send answer$/);
    await over("Pick a jar");
    shot("butler-task-answered");
    const sent = await since(n, ANSWER), said = JSON.stringify(sent.map((r) => r.body));
    must(sent.length === 1 && /round one/.test(said) && /cloth lid/.test(said), `the desktop got: ${said}`);
    await reached(n, t);
    await toldDesk(t.session, /You answered: .*round one/);
  },
  /** Asked while the Butler isn't on the screen: the sidebar has to say so. Then a yes and a no. */
  async butlerApprovals() {
    let n = await count(), t = await task("List the jars", "askbash to look");
    for (let i = 0; i < 10 && !on(/^Butler Jam Butler, \d+ needs? you/); i++) pause(3000);
    see(/^Butler Jam Butler, \d+ needs? you/);
    shot("sidebar-needs-you");
    await openButler();
    toCard("List the jars");
    see(/^Allow once$/); pause(900);
    shot("butler-approval");
    tap(/^Allow once$/);
    await toldDesk((await over("List the jars")).session, /The command was allowed/);
    await reached(n, t);
    home();
    n = await count(); t = await task("List them again", "askbash to look");
    await openButler();
    toCard("List them again");
    see(/^Deny$/); pause(900);
    tap(/^Deny$/);
    await toldDesk((await over("List them again")).session, /The command was denied/);
    await reached(n, t);
  },
  /** Its results: Updates, the task's own chat, and the way back to the Butler. */
  async butlerResults() {
    const t = await task("Count the shelves", "count the jars", false);
    await openButler();
    tap(/tasks? open|^No open tasks/);
    reach(/^Updates/); tap(/^Updates/);
    reach(/Count the shelves/);
    shot("butler-updates");
    back();
    const row = /^#\d+ Count the shelves/;
    reach(row); tap(row);
    reach(/^Open its chat$/); tap(/^Open its chat$/);
    pause(8000);
    const lost = on(/^Open its chat$/);
    if (lost) { shot("butler-press-lost"); tap(/^Open its chat$/); }
    see(/^Message to Pantry$/); see(/All jars are counted, in pantry\./);
    shot("butler-task-chat");
    tap(new RegExp(`^Task #${t.seq}, back to its Butler$`));
    see(/tasks? open|^No open tasks/);
    must(!on(/, back to its Butler$/), "the way back left the task's chat open");
    shot("butler-back");
    must(!lost, "the first press on Open its chat did nothing for 8 s; a second one opened it");
  },
  /** Answered at the desktop while the phone shows the card. */
  async butlerStale() {
    await openButler();
    const t = await task("Pick a lid", "askone for the lid");
    see(/needs? you/);
    toCard("Pick a lid");
    tap(/^The tall one/);
    const n = await count();
    await desk("/local/butler/respond", { session_id: butler, task: t.id, request_id: t.cards[0].request_id, answers: [{ header: "Jar", labels: ["The round one"] }] });
    // It can go between looking and tapping, which is as good.
    if (on(/^Send answer$/)) try { tap(/^Send answer$/); } catch { console.log("     the card went by itself"); }
    pause(4000);
    shot("butler-stale");
    const sent = (await since(n, ANSWER)).filter((r) => r.status === 200);
    must(!sent.length, `an answer was taken for a card that was over: ${JSON.stringify(sent)}`);
    await toldDesk(t.session, /You answered: .*round one/);
  },
  /** The answer arrives there and its reply is lost: it must not leave twice. */
  async butlerLost() {
    await openButler();
    const t = await task("Pick a shelf", "askone for the shelf");
    see(/needs? you/);
    toCard("Pick a shelf");
    tap(/^The tall one/);
    const n = await count();
    await get("/lose", { path: "/respond$" });
    tap(/^Send answer$/);
    await over("Pick a shelf");
    pause(6000);
    shot("butler-lost-reply");
    await reached(n, t);
    must(!on(/^Send answer$/), "the card can be sent again though it was answered");
  },
  /** The desktop goes away with a message in the box, and comes back. */
  async butlerReconnect() {
    await openButler();
    tap(/^Message to Pantry$/); type("count the jars again"); hideKeyboard();
    const n = await count();
    await get("/away", { on: "1" });
    try {
      tap(/^Send to Pantry$/);
      pause(8000);
      shot("butler-away");
      must(on(/^count the jars again$/), "the draft is gone");
    } finally { await get("/away", { on: "0" }); }
    pause(4000);
    must(!(await since(n, RUN)).length, "it was sent by itself once the desktop was back");
    if (on(/^Try again$/)) tap(/^Try again$/);
    for (let i = 0; i < 15 && !(await since(n, RUN)).length; i++) {
      if (on(/^(Send to|Look for it on) Pantry/)) tap(/^(Send to|Look for it on) Pantry/);
      pause(3000);
    }
    pause(3000);
    const sent = await since(n, RUN), here = sent.length;
    if (!here) {
      shot("butler-back-stuck");
      console.log(`     back, and still not sent: ${says().slice(-12).join(" | ")}`);
      home(); await openButler(); pause(5000);
      if (on(/^(Send to|Look for it on) Pantry/)) tap(/^(Send to|Look for it on) Pantry/);
      pause(8000);
      console.log(`     after opening the chat again ${(await since(n, RUN)).length} left`);
    }
    must(here === 1, `${here} messages left for one, with the desktop back for 45 s`);
    shot("butler-back-online");
  },
  async butlerProse() {
    await openButler();
    say("askprose about the plum");
    await prose("butler-prose");
  },
  /** A task whose questions carry no header. */
  async butlerPlain() {
    await openButler();
    const n = await count(), t = await task("Pick two", "askplain for both");
    see(/needs? you/);
    toCard("Pick two");
    for (const o of [/^Low shelf/, /^Red cloth/]) { reach(o); tap(o); }
    tap(/^Send answer$/);
    await over("Pick two");
    await reached(n, t);
    await gave(t.session, ["Low shelf", "Red cloth"]);
  },
  /** The same without an outage: a turn begun at the desktop while its chat is open here. */
  async butlerMeanwhile() {
    await openButler();
    await outage("butler-meanwhile", butler, "/pantry", false);
  },
  async butlerOutage() {
    await openButler();
    await outage("butler-outage", butler, "/pantry");
  },
  /** Pantry's Butler, and a task of its that runs on Cellar: one answer, once, on both. A message to it is held. */
  async farTask() {
    const id = await another("Shelf Butler"), t = await asks(id, "Pick a far jar", { node: "Cellar" });
    const n = await count(), m = (await get("/asked", { of: "cellar" })).length;
    const there = async (path) => (await get("/asked", { of: "cellar" })).slice(m).filter((r) => r.method === "POST" && path.test(r.path));
    openPinned("Shelf Butler");
    toCard("Pick a far jar");
    tap(/^The round one/); tap(/^Send answer$/);
    await until("that answer", (b) => b.tasks.find((x) => x.id === t.id && !x.cards.length), id);
    await reached(n, t);
    must((await there(ANSWER)).length === 1, "Cellar didn't get the answer once");
    shot("far-task-answered");
    if (on(/^Back from /)) tap(/^Back from /);
    const row = /^#\d+ Pick a far jar/;
    reach(row); tap(row);
    reach(/^Open its chat$/); tap(/^Open its chat$/);
    see(/^Message to Pantry$/);
    await held("far-task", t.session, m);
  },
  /** Pantry's Butler whose own turns run on Cellar. Its cards are Cellar's turns, which Pantry gives no device: one hop. */
  async farButler() {
    const id = await another("Cellar Runner", { on: "cellar" }), t = await asks(id, "Pick for Cellar", { project: "/cellar" });
    const n = await count();
    openPinned("Cellar Runner");
    shot("far-butler");
    tap(/tasks? open/);
    const row = /^#\d+ Pick for Cellar/;
    reach(row); tap(row);
    if (on(/^Read and answer$/)) tap(/^Read and answer$/);
    pause(5000);
    shot("far-butler-card");
    must(!(await since(n, ANSWER)).length, "an answer left for a turn Pantry can't pass on");
    must((await board(id)).tasks.find((x) => x.id === t.id).cards.length === 1, "its card is gone");
    must(!on(/no longer open/), "it says the request is no longer open, and it still waits");
  },
  /** The same Butler as the desktops hold it, its panels, and a message to it, which is held. */
  async farButlerTalk() {
    const id = await another("Cellar Talker", { on: "cellar" }), row = (await desk("/local/sessions")).sessions?.find((x) => x.id === id);
    must(!row || (row.origin === "dashboard" && row.node && !row.mirror), `not a Butler of Pantry that runs on Cellar: ${JSON.stringify(row)}`);
    must((await board(id)).butler.id !== id, "its board should carry its id on Cellar");
    openPinned("Cellar Talker");
    tap(/tasks? open|^No open tasks/);
    const bad = [];
    for (const part of ["Updates", "Follow-ups", "Recommended", "Retro"]) {
      const at = new RegExp(`^${part}`);
      reach(at); tap(at);
      pause(4000);
      shot(`far-butler-${part.toLowerCase()}`);
      if (!on(new RegExp(`^Back from ${part}`)) || on(/^Try again$/) || on(/doesn't include|can't be read/)) bad.push(part);
      back(); pause(700);
    }
    must(!bad.length, `these didn't load: ${bad.join(", ")}`);
    back(); pause(700);
    await held("far-butler", id);
  },
  /**
   * Three chats that run on Cellar and had no turn there yet. Their boards are the same empty one, so only the chat's own row says
   * which is a Butler: an ordinary one and a former one get nothing of a Butler's, and the real one works across its first turn.
   */
  async firstTurn() {
    const cellar = (await desk("/local/nodes")).remotes.find((r) => r.name === "Cellar").id;
    const fresh = async (title, butler) => (await desk("/local/sessions", { project: `@${cellar}/cellar`, title, node: cellar, ...(butler ? { butler: true } : {}) })).session.id;
    const plain = await fresh("Plain errand"), was = await fresh("Former helper", true), is = await fresh("Fresh helper", true);
    await desk("/local/butler/step-down", { session_id: was });
    const row = async (id) => (await desk(`/local/sessions/${id}`)).session;
    must(!(await row(plain)).butler && !(await row(was)).butler && (await row(is)).butler, "the desktop's own rows don't tell them apart");
    const writes = async (n) => (await since(n, /\/butler\//)).map((r) => [r.path, r.body]);
    const OF_BUTLER = /^(Pin this Butler|Unpin this Butler|No open tasks|Mark done|Start )|tasks? open/;
    tap(/^Recent$/);
    for (const title of ["Plain errand", "Former helper"]) {
      const n = await count(), at = new RegExp(`^${title}`);
      for (let i = 0; i < 8 && !on(at); i++) pause(4000);
      reach(at); tap(at);
      pause(6000);
      shot(`first-turn-${title.split(" ")[0].toLowerCase()}`);
      must(!on(OF_BUTLER), `${title} is offered a Butler's board`);
      tap(/^About this chat$/); pause(4000);
      shot(`first-turn-${title.split(" ")[0].toLowerCase()}-panel`);
      must(!on(OF_BUTLER) && !on(/^Butler$/), `${title} has a Butler's panel`);
      must(!(await writes(n)).length, `a Butler's write left for ${title}: ${JSON.stringify(await writes(n))}`);
      home(); tap(/^Recent$/);
    }
    // The real one, with the access gone and then given back.
    const at = /^Fresh helper/, n = await count();
    reach(at); tap(at); pause(6000);
    tap(/^No open tasks|tasks? open/); reach(/^Pin this Butler$/);
    await get("/level", { to: "run" });
    try {
      { const pin = screen().find((e) => e.taps && /^Pin this Butler$/.test(e.says)); if (pin) adb("shell", "input", "tap", `${pin.x}`, `${pin.y}`); pause(1500); if (on(/^Pin it$/)) tap(/^Pin it$/); }
      pause(5000);
      shot("first-turn-access-gone");
      const taken = (await since(n, /\/butler\//)).filter((r) => r.status < 400);
      must(!taken.length, `a Butler's write was taken without the access: ${JSON.stringify(taken.map((r) => r.path))}`);
      must(!(await desk("/local/butlers")).butlers.some((b) => b.id === is), "it was pinned by a phone without the access");
    } finally { await get("/level", { to: "admin" }); }
    home(); tap(/^Recent$/); pause(8000);
    reach(at); tap(at); pause(6000);
    tap(/^No open tasks|tasks? open/); reach(/^Pin this Butler$/); tap(/^Pin this Butler$/); pause(1200); tap(/^Pin it$/);
    pause(5000);
    must((await desk("/local/butlers")).butlers.some((b) => b.id === is), "a Butler that hasn't started can't be pinned with the access");
    back(); pause(700);
    await desk("/local/run", { session_id: is, project: `@${cellar}/cellar`, prompt: "Look after the jam" });
    pause(12000);
    shot("first-turn-after");
    must(on(/^No open tasks|tasks? open/), "its board is gone after the first turn");
    home(); tap(/^Attention/);
  },
  /** A chat of Pantry's that ran on Cellar: held while it does. Back home, one message is one turn, on Pantry and in its folder. */
  async homeAgain() {
    const cellar = (await desk("/local/nodes")).remotes.find((r) => r.name === "Cellar").id;
    const { session } = await desk("/local/sessions", { project: "/pantry", title: "Went and came", node: cellar });
    await desk("/local/run", { session_id: session.id, project: "/pantry", prompt: "count the jars there" });
    pause(9000);
    must((await ranOn("pantry", session.id)).join() === "Counted on Cellar.", `its first turn: ${await ranOn("pantry", session.id)}`);
    const row = /^Went and came/;
    tap(/^Recent$/);
    for (let i = 0; i < 8 && !on(row); i++) pause(4000);
    reach(row); tap(row);
    see(/^Message to Pantry$/);
    await held("went", session.id);
    await get("/home", { chat: session.id });
    pause(9000);
    const n = await count(), m = (await get("/asked", { of: "cellar" })).length;
    tap(/^Send to Pantry$/);
    pause(10000);
    shot("came-home");
    const sent = (await starts(n)).filter((r) => RUN.test(r.path)), there = (await get("/asked", { of: "cellar" })).slice(m).filter((r) => r.method === "POST" && RUN.test(r.path));
    must(sent.length === 1 && !there.length, `${sent.length} left for Pantry, ${there.length} for Cellar`);
    must((await ranOn("pantry", session.id)).at(-1) === "Counted on Pantry.", "its turn didn't run on Pantry");
    home(); tap(/^Attention/);
  },
  /** Cellar's own Butler, listed on Pantry: read, never answered or written to from here. */
  async copiedButler() {
    const id = await another("Cellar Own", { of: "cellar" });
    await desk("/local/butler/add", { session_id: id, tasks: [{ title: "Ask at Cellar", brief: "askone there", project: "/cellar" }] }, "cellar");
    pause(8000);
    await desk("/local/sessions"); pause(4000);
    const n = await count(), row = /^Cellar Own/;
    tap(/^Recent$/);
    for (let i = 0; i < 6 && !on(row); i++) pause(4000);
    reach(row); tap(row);
    pause(5000);
    shot("copied-butler");
    must(!on(/^Message to Pantry$/), "a copy of another machine's Butler has a message box");
    if (on(/tasks? open/)) { tap(/tasks? open/); pause(2000); shot("copied-butler-board"); }
    must(!on(/^(Send answer|Allow once|Mark done|Cancel task)$/), "a copy can be acted on");
    const sent = (await since(n, /./)).filter((r) => RUN.test(r.path) || ANSWER.test(r.path));
    must(!sent.length, `it sent ${JSON.stringify(sent.map((r) => r.path))}`);
    home(); tap(/^Attention/);
  },
  /** Nobody pinned it, so only Needs you can say that its task asks, and whose task that is. */
  async unpinned() {
    const id = await another("Loose Butler", { pin: false }), t = await asks(id, "Pick a loose lid");
    const row = /^Pick a loose lid, (task \d+ of the Butler Loose Butler, )?needs you/;
    for (let i = 0; i < 10 && !on(row); i++) pause(3000);
    const says = reach(row).says;
    shot("unpinned-needs-you");
    const n = await count();
    tap(row);
    answer([/^The tall one/], /You answered: .*The tall one/);
    await reached(n, t);
    see(new RegExp(`^Task #${t.seq}, back to its Butler$`));
    must(/Butler/.test(says), `the row doesn't say it is a Butler's task: ${says}`);
  },
  /** A Butler that works in a worktree. */
  async treeButler() {
    const tree = await desk("/local/git/worktree", { project: "/pantry", branch: "wt/jam-tree", create: true, parent: "main" });
    const id = await another("Tree Butler", { cwd: tree.path }), t = await asks(id, "Pick in a tree"), n = await count();
    openPinned("Tree Butler");
    toCard("Pick in a tree");
    tap(/^The round one/); tap(/^Send answer$/);
    await until("that answer", (b) => b.tasks.find((x) => x.id === t.id && !x.cards.length), id);
    await reached(n, t);
    shot("tree-butler-answered");
  },
  /** What this phone may do is lowered while it shows a card. */
  async butlerAccess() {
    await openButler();
    await task("Pick a cloth", "askone for the cloth");
    see(/needs? you/);
    toCard("Pick a cloth");
    tap(/^The tall one/);
    const n = await count();
    await get("/level", { to: "run" });
    try {
      if (on(/^Send answer$/)) tap(/^Send answer$/);
      pause(5000);
      shot("butler-access-lowered");
      const sent = (await since(n, ANSWER)).filter((r) => r.status === 200), { cards } = (await board()).tasks.find((x) => x.title === "Pick a cloth");
      must(!sent.length && cards.length === 1, "a phone without the access answered a card");
    } finally { await get("/level", { to: "admin" }); }
  },
  /** A Butler's words to its task, as a person sees them: in the Butler's chat, in the task's own, in search and on its page. The desktop folds them to a line; what is only for the agent shows nowhere. */
  async briefing() {
    const id = await deskButler(), hidden = "hidden-lock-7q", secret = new RegExp(`${hidden}|A Butler chat started this session|\\[mystical\\]|chat_plan`);
    const brief = "# Shelf plan\nCount the **plum jars** and the *quince* ones, briefword.\n\n- top shelf\n- low shelf\n\nRun `ls jars` first:\n\n```sh\nls jars | wc -l\n```";
    await desk("/local/butler/locks", { session_id: id, name: hidden, limit: 1, note: "private" });
    const t = await task("Shelf brief", `${brief}\n\nlongrun`, false).catch(() => null) ?? (await board(id)).tasks.find((x) => x.title === "Shelf brief");
    await desk("/local/butler/tell", { session_id: id, task: String(t.seq), text: "Also **mind** the lids, resumeword" });
    pause(12000);
    const wrong = [], look = (where) => {
      const all = new Map(); let same = 0;
      for (let i = 0; i < 14 && same < 2; i++) { const was = all.size; for (const s of says()) all.set(s, (all.get(s) ?? 0) + 1); same = all.size === was ? same + 1 : 0; up(); pause(500); }
      const words = [...all.keys()], raw = words.filter((s) => secret.test(s)), md = words.filter((s) => /\*\*(plum|mind)|```/.test(s));
      console.log(`     ${where}: ${raw.length ? `SHOWS what only the agent should read (${raw[0].length} characters)` : "nothing private"}; ${md.length ? "raw Markdown" : "no raw Markdown"}`);
      if (raw.length) wrong.push(where);
      return words;
    };
    await openButler(); pause(3000); shot("briefing-parent");
    look("the Butler's chat");
    home(); await openButler(); pause(3000);
    const card = new RegExp(`^(Started|Sent|Told|Resumed|Queued)[^:]*: #${t.seq} Shelf brief`);
    for (let i = 0; i < 8 && !on(card); i++) { up(); pause(500); }
    if (on(card)) { tap(card); pause(1500); shot("briefing-card-open"); look("its card, opened"); } else console.log("     no card for it found");
    home(); await openButler();
    tap(/tasks? open|^No open tasks/); const row = new RegExp(`^#${t.seq} Shelf brief`); reach(row); tap(row); pause(1500); shot("briefing-page"); look("the task's page");
    reach(/^Open its chat$/); tap(/^Open its chat$/); pause(6000); if (on(/^Open its chat$/)) tap(/^Open its chat$/);
    see(/^Message to Pantry$/); shot("briefing-task"); await reachable("the task's chat"); look("the task's chat"); shot("briefing-task-top");
    home(); tap(/^Search chats/); type(hidden); hideKeyboard(); pause(8000); shot("briefing-search");
    // The words looked for stand in the box, and in the line that nothing has them.
    const hits = says().filter((x) => secret.test(x) && x !== hidden && !/^Nothing matches /.test(x)); console.log(`     the search for its marker: ${hits.length ? `SHOWS ${hits.length} (${hits[0].length} characters)` : "nothing found"}`); if (hits.length) wrong.push("the search for its marker");
    tap(/^Clear search$/); pause(600); tap(/^Search chats/); type("briefword"); hideKeyboard(); pause(8000); shot("briefing-search-brief"); console.log(`     a word of the visible brief: ${says().filter((x) => /briefword/.test(x) && x !== "briefword").join(" | ").slice(0, 300) || "nothing"}`);
    must(!wrong.length, `private instructions are on screen in: ${wrong.join(", ")}`);
  },
  // Only the TASK is on Cellar; its Butler runs on Pantry, so Pantry's own run/<turn>/respond is the way. Each counts on both desktops.
  async farAllowDeny() {
    const id = await another("Errand Butler");
    for (const [title, tapOn, end] of [["Far yes", /^Allow once$/, /The command was allowed/], ["Far no", /^Deny$/, /The command was denied/]]) {
      const t = await asks(id, title, { node: "Cellar", brief: "askbash to look" }), n = await count(), m = (await get("/asked", { of: "cellar" })).length;
      home(); openPinned("Errand Butler"); toCard(title);
      see(tapOn); pause(900); shot(`far-${title.slice(4)}`);
      tap(tapOn);
      await until("that answer", (b) => b.tasks.find((x) => x.id === t.id && !x.cards.length), id);
      await reached(n, t);
      must((await get("/asked", { of: "cellar" })).slice(m).filter((r) => r.method === "POST" && ANSWER.test(r.path)).length === 1, "Cellar didn't get it once");
      pause(4000); await toldDesk(t.session, end); console.log(`     ${title}: Cellar got it once, and the agent was told`);
    }
  },
  /** A Butler made on Pantry whose turns run on Cellar: what it did between them is only there, and the phone reads it there itself, under its own grant. Not after `second`: it starts without Cellar paired. */
  async farBetween() {
    const bad = [], names = ["Away Butler", "Other Butler"], ids = [], line = /^\d+ more from Cellar/, may = (why) => new RegExp(`^Newer activity may be on .*${why}`);
    for (const [i, name] of names.entries()) {
      const id = await another(name, { on: "cellar" }); ids.push(id);
      await desk("/local/butler/add", { session_id: id, tasks: [{ title: `Shelf ${i ? "other" : "mine"}`, brief: `count the jars\n\n**Only ${name}**`, project: "/cellar" }] });
      await until("its end", (b) => b.tasks.find((x) => x.session && ["stopped", "done"].includes(x.live)), id);
    }
    const n = await count(), m = await cellarCount(), look = async (label, want) => { home(); openPinned(names[0]); for (let i = 0; i < 12 && !on(want); i++) pause(3000); shot(`between-${label}`); if (!on(want)) bad.push(`${label}: ${says().filter((x) => /Cellar|activity|machine/i.test(x)).join(" | ") || "nothing said"}`); };
    await look("unpaired", may("isn't paired with it"));
    if ((await get("/asked", { of: "cellar" })).slice(m).some((r) => /cards=|brief/.test(r.path))) bad.push("unpaired: Cellar was asked");
    home(); await cases.second(); await look("less", may("access there doesn't show it"));
    await get("/level", { of: "cellar", to: "admin" }); await look("shut", line);
    tap(line); pause(1500); shot("between-open"); const s = says(); console.log(`     from Cellar: ${s.filter((x) => /Shelf|Cellar/.test(x)).join(" | ").slice(0, 500)}`);
    if (!s.some((x) => /Shelf mine/.test(x))) bad.push("its own card isn't there");
    if (s.some((x) => /Shelf other/.test(x))) bad.push("another Butler's card is there");
    if (s.some((x) => /^Open its chat$/.test(x))) bad.push("a card leads to a chat");
    const own = s.filter((x) => /^Started: #1 Shelf mine/.test(x)); if (new Set(own).size > 2) bad.push(`more than one card: ${own.join(" | ")}`);
    const asks = (await get("/asked", { of: "cellar" })).slice(m), here = (await get("/asked")).slice(n);
    console.log(`     Cellar was asked for: ${JSON.stringify([...new Set(asks.map((r) => `${r.method} ${r.path.replace("/node/api/", "").replace(/[0-9a-f]{32}/g, "<chat>").replace(/cards=\d+/, "cards=#")}`))])}`);
    if (here.some((r) => /\/nodes\/|cards=/.test(r.path))) bad.push("Pantry was asked to fetch it");
    if ([...asks, ...here].some((r) => r.method === "POST" && /\/(run|respond|butler)/.test(r.path))) bad.push("something was written");
    tap(/^Message to Pantry$/); pause(1500); shot("between-keyboard"); if (on(line)) bad.push("it stays above the keyboard"); hideKeyboard();
    try { adb("shell", "settings", "put", "system", "font_scale", "2.0"); pause(4000); await look("large", line); } finally { adb("shell", "settings", "put", "system", "font_scale", "1.0"); pause(3000); }
    await get("/level", { of: "cellar", to: "work" }); await look("lost", may("access there doesn't show it"));
    if (says().some((x) => /Shelf mine/.test(x) && !/^Started/.test(x))) bad.push("lost: what was read is still there");
    must(!bad.length, bad.join("; "));
  },
  /** Which machine an approval names, on the board and in the task's own chat. Nothing is answered here. */
  async farTitle() {
    const id = await another("Title Butler"), bad = [], cellar = (await desk("/local/nodes")).remotes.find((r) => r.name === "Cellar").id;
    const t = await asks(id, "Far title", { node: "Cellar", brief: "askbash to look" }), start = await count();
    // The real record: the turn that asks says where it runs, and the task says the same.
    const chat = await desk(`/local/sessions/${t.session}`), turn = chat.turns.at(-1), row = (await board(id)).tasks.find((x) => x.id === t.id);
    console.log(`     the desktop says: runtime ${turn.runtime === `node:${cellar}` ? "node:<Cellar>" : turn.runtime}, task on ${row.node === cellar ? "<Cellar>" : row.node}, called ${row.node_name}`);
    must(turn.runtime === `node:${cellar}` && row.node === cellar && row.node_name === "Cellar", "the fixture's task doesn't run on Cellar, so its title would prove nothing");
    const look = (where, right) => { const s = says(), title = s.filter((x) => /^(Run this command|Allow Bash)/.test(x)); console.log(`     ${where}: ${title.join(" | ") || "no title"}`); if (!title.length || !title.every((x) => right.test(x))) bad.push(`${where}: ${title.join(" | ") || "no title"}`); if (!s.some((x) => /^ls jars$/.test(x))) bad.push(`${where}: the whole command isn't there`); };
    home(); openPinned("Title Butler"); toCard("Far title"); see(/^Allow once$/); shot("title-board"); look("board", /^Run this command via Cellar\?$/); if (!says().some((x) => /^Pantry got this from Cellar\. It is for that machine, or for one that machine passed the turn on to\.$/.test(x))) bad.push("board: it doesn't say how it knows"); if (says().some((x) => /^Run this command on /.test(x))) bad.push("board: a machine is named as the one that runs it");
    home(); openRecent(chat.session.title); for (let i = 0; i < 8 && !on(/^Allow once$/); i++) { up(); pause(700); } see(/^Allow once$/); shot("title-chat"); look("its own chat", /^Run this command (via (Cellar|another machine)\?|\?)$|^Run this command\?$/);
    // Nobody can read where it runs: then no machine may be named as if it were known.
    try { await get("/node", { chat: t.session, raw: "{" }); home(); pause(12000); openRecent(chat.session.title); pause(3000); shot("title-unknown"); const said = says().filter((x) => /^(Run this command|Allow Bash)/.test(x)); console.log(`     unknown: ${said.join(" | ") || says().join(" | ").slice(0, 400)}`); if (said.some((x) => / on Pantry\?/.test(x))) bad.push("unknown: it says Pantry"); if (said.length && !on(/hasn't said which machine this is for/)) console.log(`     unknown, beside it: ${says().filter((x) => /machine/i.test(x)).join(" | ").slice(0, 300) || "nothing"}`); }
    finally { await get("/node", { chat: t.session }); }
    if ((await since(start, ANSWER)).length) bad.push("something was answered");
    must(!bad.length, bad.join("; "));
  },
  /** README 33: what a task was asked, on its page. And what is said of a task that has no chat yet. */
  async whatAsked() {
    const id = await deskButler(), bad = [], key = `sk-ant-api03-${"Synthetic0".repeat(5)}`, row = (t) => new RegExp(`^#${t.seq} `);
    await desk("/local/butler/add", { session_id: id, tasks: [
      { title: "Paint asked", brief: `## Paint\n\nUse **two** coats, says \`KEEPER\`. [Notes](https://example.com/paint)\n\nThe key is ${key}`, project: "/pantry" },
      { title: "Long asked", brief: `## Long\n\nUse **many** coats. ${"Then let it dry. ".repeat(40)}LASTWORD`, project: "/pantry" },
      { title: "Hold it", brief: "holdrun", project: "/pantry" }, { title: "Not begun", brief: "count the jars", project: "/pantry", after: 3 } ] });
    const of = async (title, ok) => until(title, (b) => b.tasks.find((t) => t.title === title && ok(t)), id);
    const paint = await of("Paint asked", (t) => t.session), long = await of("Long asked", (t) => t.session), wait = await of("Not begun", () => true);
    must(!wait.session, "the fixture's waiting task has a chat");
    const open = async (t) => { home(); await openButler(); tap(/tasks? open|^No open tasks/); reach(row(t)); tap(row(t)); pause(1500); };
    const read = () => { const all = new Set(says()); for (let i = 0; i < 5; i++) { scroll(); pause(400); for (const x of says()) all.add(x); } return [...all]; };
    const top = () => { for (let i = 0; i < 6; i++) { up(); pause(250); } };
    await open(paint); shot("asked-formatted"); let all = read();
    if (all.some((x) => /\*\*two|## Paint|`KEEPER`/.test(x))) bad.push("raw Markdown while it is formatted");
    if (!all.some((x) => /^Paint$/.test(x)) || !all.some((x) => /two coats/.test(x))) bad.push("the brief isn't there as words");
    if (all.some((x) => x.includes(key))) bad.push("the key is on screen");
    top(); reach(/^Original$/); tap(/^Original$/); pause(800); shot("asked-original"); all = read();
    if (!all.some((x) => /\*\*two\*\*/.test(x))) bad.push("Original isn't as it was written"); if (all.some((x) => x.includes(key))) bad.push("the key is on screen in Original");
    top(); reach(/^Formatted$/); tap(/^Formatted$/); pause(800); if (on(/\*\*two/)) bad.push("no way back to formatted");
    const link = screen().filter((e) => e.taps && /example\.com|^Notes/.test(e.says)); if (link.length) bad.push("the link can be pressed");
    await open(long); all = read(); shot("asked-cut"); if (!all.some((x) => /The rest isn't on this phone/.test(x))) bad.push("a cut brief isn't said to be cut"); if (all.some((x) => /LASTWORD/.test(x))) bad.push("the fixture's brief wasn't cut, so this proves nothing");
    await open(wait); all = read(); shot("asked-no-chat"); console.log(`     without a chat: ${all.filter((x) => /chat/i.test(x)).join(" | ").slice(0, 500)}`);
    if (!all.some((x) => /^This task has no chat to message yet\. It gets one once it starts\.$/.test(x))) bad.push("a task without a chat isn't said to have none"); if (all.some((x) => /^To message a task, open its chat|^Open its chat$/.test(x))) bad.push("it still points to a chat");
    try {
      adb("shell", "wm", "size", "840x1800"); adb("shell", "settings", "put", "system", "font_scale", "2.0"); pause(5000); await open(paint); reach(/^Original$/); shot("asked-narrow");
      const [w] = [840], out = screen().filter((e) => e.says && (e.box[0] < 0 || e.box[2] > w)); if (out.length) bad.push(`outside a narrow screen: ${out.map((e) => e.says).join(" | ").slice(0, 200)}`);
      tap(/^Original$/); pause(800); if (!on(/^Formatted$/)) bad.push("narrow: Original can't be pressed"); shot("asked-narrow-original");
    } finally { adb("shell", "wm", "size", "reset"); adb("shell", "settings", "put", "system", "font_scale", "1.0"); pause(3000); }
    // The Butler was made at the desktop: with less access its brief is gone from the page that is open.
    await open(paint); await get("/level", { to: "run" });
    try { pause(20000); shot("asked-access-gone"); if (says().some((x) => /two coats|KEEPER/.test(x))) bad.push("the brief stays after the access is gone"); } finally { await get("/level", { to: "admin" }); }
    must(!bad.length, bad.join("; "));
  },
  /** README 30 and 31: a copy is pinned on this desktop alone, at full access; at "run" only the Butler that this phone made. */
  async pins() {
    const bad = [], far = await another("Pinned Copy", { of: "cellar", pin: false });
    await desk("/local/butler/add", { session_id: far, tasks: [{ title: "Count at Cellar", brief: "count the jars", project: "/cellar" }] }, "cellar");
    pause(8000); await desk("/local/sessions"); pause(4000);
    const copy = (await desk("/local/sessions")).sessions.find((s) => /^mirror:/.test(s.origin ?? "") && /Pinned Copy/.test(s.title)); must(copy, "Pantry lists no copy of it, so nothing is proven");
    const pinned = async (id, of) => (await desk(`/local/butler?session=${id}`, undefined, of)).butler?.pinned, before = await pinned(far, "cellar");
    const WROTE = /\/local\/butler\//, m = await cellarCount(), n = await count();
    openRecent("Pinned Copy"); if (on(/^Message to Pantry$/)) bad.push("a copy has a message box");
    tap(/tasks? open|^No open tasks/); pause(2500); shot("pins-copy"); if (!on(/[Rr]ead only/)) bad.push("the copy isn't said to be read only");
    if (on(/^(Send answer|Allow once|Mark done|Cancel task|Start a Retro)$/)) bad.push("the copy can be acted on");
    for (const [label, yes, want] of [[/^Pin this Butler$/, /^Pin it$/, true], [/^Unpin this Butler$/, /^Unpin it$/, false]]) {
      reach(label); tap(label); pause(1200); reach(yes); console.log(`     asks: ${says().filter((x) => /machine|sidebar|pin/i.test(x)).join(" | ").slice(0, 400)}`); shot(`pins-copy-${want ? "ask" : "off"}`); tap(yes); pause(5000);
      if (await pinned(copy.id) !== want) bad.push(`the copy's pin on Pantry isn't ${want}`); if (await pinned(far, "cellar") !== before) bad.push("its own machine's pin changed");
    }
    const wrote = (await since(n, WROTE)).map((r) => r.path); if (wrote.length !== 2 || !wrote.every((x) => /butler\/pin$/.test(x))) bad.push(`it wrote ${JSON.stringify(wrote)}`);
    if ((await get("/asked", { of: "cellar" })).slice(m).some((r) => r.method === "POST")) bad.push("something was written at Cellar");
    // One of this phone's own, and one made at the desktop.
    home(); tap(/^New chat$/); see(/^Project on Pantry$/); tap(/^pantry/); reach(/^Make a Butler instead$/); tap(/^Make a Butler instead$/); see(/^New Butler$/); reach(/^Make the Butler$/); tap(/^Make the Butler$/);
    reach(/^Go to the Butler$/); tap(/^Go to the Butler$/); see(/^Message to Pantry$/); say("count the jars"); see(/All jars are counted/);
    const mine = (await desk("/local/sessions")).sessions.find((s) => /^node:/.test(s.origin ?? "") && s.butler); must(mine, "the phone's own Butler isn't on Pantry");
    try {
      await get("/level", { to: "work" }); pause(14000); home(); openRecent("Pinned Copy"); if (on(/tasks? open|^No open tasks/)) { tap(/tasks? open|^No open tasks/); pause(2500); } for (let i = 0; i < 5; i++) { if (on(/^(Pin|Unpin) this Butler$/)) { bad.push("at work a copy can be pinned"); break; } scroll(); pause(300); } shot("pins-copy-work");
      await get("/level", { to: "run" }); pause(14000); home(); openRecent(mine.title); tap(/tasks? open|^No open tasks/); const k = await count(); reach(/^(Pin|Unpin) this Butler$/); const off = on(/^Unpin this Butler$/); tap(/^(Pin|Unpin) this Butler$/); pause(1200); tap(/^(Pin|Unpin) it$/); pause(5000); shot("pins-mine-run");
      console.log(`     at run, one of its own: ${says().filter((x) => /[Pp]inned|on Pantry\./.test(x)).join(" | ").slice(0, 300)}`); if (await pinned(mine.id) !== !off) bad.push("at run its own Butler's pin didn't change"); if ((await since(k, WROTE)).length !== 1) bad.push("at run: not one write");
    } finally { await get("/level", { to: "admin" }); }
    must(!bad.length, bad.join("; "));
  },
  /** README 34, on a desktop that says how far a Retro's message got. Its queue and its turns are its own code; the agent that gets the message is the stand-in. */
  async delivery() {
    if (!/491bfc90/.test(process.env.PAIRED_RETRO ?? "")) return console.log("     left out: this desktop doesn't say how far a message got (PAIRED_RETRO)");
    const bad = [], SEND = /butler\/retro\/send$/, items = [{ title: "Keep the winter jars?", presets: [{ label: "Keep them", description: "", recommended: false }, { label: "Remove them", description: "", recommended: false }] }];
    const lay = async (name) => {
      const id = await another(name), made = await get("/retro", { chat: id, items: JSON.stringify(items) }); must(Array.isArray(made), `no Retro: ${JSON.stringify(made)}`);
      await get("/retro-put", { chat: id, body: JSON.stringify({ item: made[0].id, state: "answered", picks: [0] }) }); await desk("/local/queue/pause", { session_id: id });   // else a Butler gets it into its running turn at once
      home(); openPinned(name); tap(/tasks? open|^No open tasks/); pressFree(/^Retro, /); reach(/^Keep the winter jars\?$/);
      pressFree(/^Send to the Butler$/); pause(1200); const n = await count(); pressFree(/^Send it$/); pause(4000); return { id, n };
    };
    const word = () => { for (let i = 0; i < 5 && !on(/^Retro \d+, /); i++) { up(); pause(300); } return says().find((x) => /^Retro \d+, /.test(x)) ?? ""; };
    const seen = async (label, ends, most = 50) => { const got = []; for (let i = 0; i < most; i++) { const w = word(); if (w && got.at(-1) !== w) got.push(w); if (ends.test(w)) break; pause(3000); } console.log(`     34 ${label}: ${got.join(" > ")}`); return got; };
    const once = async (n, what) => { const k = (await since(n, SEND)).length; if (k !== 1) bad.push(`${what}: ${k} sends`); };

    let r = await lay("Waits Butler"); shot("delivery-waiting");
    if (!on(/waits in its queue and hasn't gone yet/)) bad.push("waiting isn't in the notice"); if (!/waiting to go/.test(word())) bad.push(`waiting isn't on top: ${word()}`);
    shot("delivery-waits-still"); await desk("/local/queue/resume", { session_id: r.id }); let got = await seen("held, then let go", /handed to|not sent|not known/); shot("delivery-after"); if (!/handed to the Butler/.test(got.at(-1) ?? "")) bad.push(`it didn't end as handed over: ${got.at(-1)}`); if (!on(/doesn't say that it has read it/)) bad.push("handed over isn't said to prove no more");
    await once(r.n, "behind a turn");

    // Its folder changes while it waits: a failure long after the receipt, seen on coming back too.
    r = await lay("Moves Butler"); must(/waiting to go/.test(word()), `it doesn't wait, so nothing is proven: ${word()}`);
    const to = `${(await desk("/local/projects")).base}/pantry/elsewhere`; await get("/folder", { path: to }); await get("/move", { chat: r.id, to });
    adb("shell", "input", "keyevent", "HOME"); pause(3000); await desk("/local/queue/resume", { session_id: r.id }); pause(8000); adb("shell", "am", "start", "-n", "com.ainurdev.mystical/.MainActivity"); pause(5000); shot("delivery-failed");
    got = await seen("moved meanwhile", /not sent|handed to|not known/); if (!/saved, but not sent/.test(got.at(-1) ?? "")) bad.push(`a late failure isn't shown: ${got.at(-1)}`); await once(r.n, "moved meanwhile");
    try { adb("shell", "wm", "size", "840x1800"); adb("shell", "settings", "put", "system", "font_scale", "2.0"); pause(6000); shot("delivery-narrow"); const out = screen().filter((e) => e.says && (e.box[0] < 0 || e.box[2] > 840)); if (out.length) bad.push(`outside a narrow screen: ${out.map((e) => e.says).join(" | ").slice(0, 200)}`); }
    finally { adb("shell", "wm", "size", "reset"); adb("shell", "settings", "put", "system", "font_scale", "1.0"); pause(3000); }

    // Less access: how far it got isn't this phone's to know, and nothing stays that says so.
    r = await lay("Shut Butler"); await get("/level", { to: "work" });
    try { pause(20000); shot("delivery-access"); if (on(/waiting to go|waits in its queue|handed to the Butler/)) bad.push("how far it got stays after the access is gone"); } finally { await get("/level", { to: "admin" }); }
    await once(r.n, "with less access");
    must(!bad.length, bad.join("; "));
  },
  /** Retros on the desktop's own code, with pictures: run it against a checkout that names the exact Retro. */
  async retro() {
    if (!/ready|retro/.test(process.env.PAIRED_RETRO ?? "")) return console.log("     left out: this desktop has no exact Retro (PAIRED_RETRO)");
    const bad = [], SENT = /butler\/retro\/(send|drop|submit|dismiss)$/, PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
    const items = [{ title: "Keep the winter jars?", presets: [{ label: "Keep them", description: "", recommended: false }, { label: "Remove them", description: "", recommended: false }] }, { kind: "text", section: "q", title: "What should the shelf be called?" }];
    const fresh = async (name) => { const id = await another(name), made = await get("/retro", { chat: id, items: JSON.stringify(items) }); must(Array.isArray(made), `no Retro: ${JSON.stringify(made)}`); const put = (title, body) => get("/retro-put", { chat: id, body: JSON.stringify({ item: made.find((i) => i.title === title).id, ...body }) }); return { id, name, put }; };
    const enter = (name) => { home(); openPinned(name); tap(/tasks? open|^No open tasks/); pressFree(/^Retro, /); reach(/^Keep the winter jars\?$/); };
    // The panel's last row stands still under what scrolls. uiautomator lists what is behind it as well, so a tap goes only where nothing covers it.
    const FOOT = /^Stop being a Butler(?!\?)/, foot = () => screen().find((e) => e.taps && FOOT.test(e.says)), first = await count();
    // What a list has scrolled out of sight is still named, with a box of no height or upside down: nobody sees that, and a tap there meets what is really there.
    const TALL = 60, covered = (hit, f) => hit.box[3] - hit.box[1] < TALL || (!!f && hit.box[3] > f.box[1]);
    /** Where a control and the last row are, and what a finger on the control's middle would meet. */
    const where = (label, what) => { const all = screen(), hit = all.find((e) => e.taps && what.test(e.says)), f = all.find((e) => e.taps && FOOT.test(e.says)); console.log(`     ${label}: ${hit ? `${hit.says} ${hit.box}` : `${what} not listed`}; last row ${f ? f.box : "none"}; ${!hit ? "" : hit.box[3] - hit.box[1] < TALL ? "scrolled out of sight, so nobody sees it there" : !covered(hit, f) ? "all of it is free" : hit.y >= f.box[1] ? "a finger on its middle meets the last row" : "partly behind the last row"}`); return hit && !covered(hit, f); };
    /** By the scrolling a person does, until all of it is in sight. */
    const clear = (what) => { for (let i = 0; i < 12; i++) { const hit = reach(what), f = foot(); if (!covered(hit, f)) return true; const at = (f?.box[1] ?? 2000) - 120; adb("shell", "input", "swipe", "500", `${at}`, "500", `${at - 420}`, "500"); pause(700); } shot("retro-covered"); throw new Error(`never free of the last row: ${what}`); };
    const press = (what) => { clear(what); where("the answer to it", what); tap(what); };
    const keep = () => { clear(/^Keep them$/); tap(/^Keep them$/); pause(600); clear(/^Keep this answer$/); tap(/^Keep this answer$/); pause(3000); };
    const ask = (what) => {
      where("before scrolling", what); clear(what); where("after scrolling", what); tap(what); pause(1200);
      if (on(/^Stop being a Butler\?$/)) { shot("retro-wrong-sheet"); tap(/^Cancel$/); throw new Error("the role's sheet opened instead; it was cancelled"); }
      return says().find((x) => /^(Send|Drop) Retro/.test(x)) ?? "";
    };
    const turnsOf = async (id) => (await desk(`/local/sessions/${id}`)).turns.length;
    const word = () => says().filter((x) => /Retro \d|Nothing was|picture|isn't known|isn't said|changed|queue|handed/i.test(x)).join(" | ").slice(0, 600);

    // Taken in by the desktop, which is all a receipt says; and the only words that call it handed over.
    const TAKEN = /^Your answers in Retro \d+ are saved on Pantry\./, HANDED = /was handed to the Butler|, handed to the Butler/;
    // 22: kept, then sent once, as it was said.
    let r, n, was, words; if (!/narrow/.test(process.env.PAIRED_RETRO)) {   // "narrow" in PAIRED_RETRO: 29 alone
    r = await fresh("Retro Sender"); enter(r.name);
    clear(/^Keep them$/); tap(/^Keep them$/); pause(600); for (let i = 0; i < 6 && !on(/without keeping/); i++) { scroll(); pause(400); } shot("retro-unkept"); if (!on(/without keeping/)) bad.push("22: an answer that isn't kept isn't said");
    for (let i = 0; i < 6 && !on(/^Keep this answer$/); i++) { up(); pause(400); } { const k = screen().filter((e) => e.taps && /^Keep this answer$/.test(e.says))[0]; adb("shell", "input", "tap", `${k.x}`, `${k.y}`); } pause(3000); shot("retro-kept");
    n = await count(); was = await turnsOf(r.id); words = ask(/^Send to the Butler$/); shot("retro-ask"); console.log(`     22 asks: ${words}`);
    if (!/1 answer,.*1 left open/.test(words)) bad.push("22: the question doesn't count what goes");
    press(/^Send it$/); pause(6000); shot("retro-sent"); console.log(`     22 says: ${word()}`);
    if ((await since(n, SENT)).length !== 1) bad.push(`22: ${(await since(n, SENT)).length} left`); if (!on(TAKEN)) bad.push("22: no word that it was taken in"); if (!/491bfc90/.test(process.env.PAIRED_RETRO) && on(HANDED)) bad.push("22: called handed over by a desktop that doesn't say so");
    if (await turnsOf(r.id) !== was + 1) bad.push(`22: ${await turnsOf(r.id) - was} new turns at the Butler`);

    // 24: it moved while the question was open.
    r = await fresh("Retro Mover"); enter(r.name); keep(); ask(/^Send to the Butler$/); n = await count(); was = await turnsOf(r.id);
    await r.put("What should the shelf be called?", { reply: "Harbor walks" }); pause(6000); { const still = free(/^Send it$/, false); if (still) pressFree(/^Send it$/); console.log(`     24: ${still ? "still asked, and pressed" : "the question went by itself as it changed"}`); } pause(6000); shot("retro-moved"); console.log(`     24 says: ${word()}`);
    if (await turnsOf(r.id) !== was) bad.push("24: it was sent though it had changed"); if (on(TAKEN)) bad.push("24: it says that it went");

    // 26: a picture is said, goes along when it can, and holds it back when it can't.
    r = await fresh("Retro Pictures"); await r.put("What should the shelf be called?", { add_image: PNG }); enter(r.name); keep();
    reach(/1 picture added on the desktop/); shot("retro-picture"); words = ask(/^Send to the Butler$/); shot("retro-picture-ask"); console.log(`     26 asks: ${words}`);
    if (!/1 picture added on the desktop goes along too: 1 on “What should the shelf be called\?” \(left open\)/.test(words)) bad.push("26: the question doesn't name the picture's item");
    await r.put("What should the shelf be called?", { break: 1 }); n = await count(); was = await turnsOf(r.id); { const still = free(/^Send it$/, false); if (still) pressFree(/^Send it$/); console.log(`     26 broken: ${still ? "still asked, and pressed" : "the question went by itself"}`); } pause(6000); shot("retro-picture-broken"); console.log(`     26 broken, says: ${word()}`);
    if (await turnsOf(r.id) !== was || on(TAKEN)) bad.push("26: it went with a picture that had changed");
    enter(r.name); for (let i = 0; i < 6 && !on(/^Drop this Retro$/); i++) { scroll(); pause(400); } shot("retro-picture-held"); if (on(/^Send to the Butler$/)) bad.push("26: Send is offered for a picture that can't go");
    n = await count(); ask(/^Drop this Retro$/); press(/^Drop it$/); pause(5000); shot("retro-dropped"); if ((await since(n, /retro\/drop$/)).length !== 1 || await turnsOf(r.id) !== was) bad.push("23: a drop isn't one write and no message");
    r = await fresh("Retro Album"); await r.put("What should the shelf be called?", { add_image: PNG }); enter(r.name); keep(); was = await turnsOf(r.id); ask(/^Send to the Butler$/); press(/^Send it$/); pause(6000); shot("retro-picture-sent"); console.log(`     26 sent, says: ${word()}`);
    if (!on(TAKEN) || on(/are in that message\. Missing/) || await turnsOf(r.id) !== was + 1) bad.push("26: a good picture didn't go along once");

    // 25: the receipt is lost.
    r = await fresh("Retro Lost"); enter(r.name); keep(); n = await count(); was = await turnsOf(r.id); await get("/lose", { path: "retro/send$" }); ask(/^Send to the Butler$/); press(/^Send it$/); pause(12000); shot("retro-lost"); console.log(`     25 says: ${word()}`);
    if (!/491bfc90/.test(process.env.PAIRED_RETRO) && on(HANDED)) bad.push("25: a lost receipt is called a success"); pause(15000); if ((await since(n, SENT)).length !== 1 || await turnsOf(r.id) !== was + 1) bad.push("25: it went again");

    console.log(`     22 to 26: ${bad.join("; ") || "all as it should"}`);
    } else console.log("     22 to 26 left out (PAIRED_RETRO)");
    // 29: narrow, with the largest text.
    r = await fresh("Retro Narrow"); await r.put("What should the shelf be called?", { add_image: PNG });
    try {
      adb("shell", "wm", "size", "840x1800"); adb("shell", "settings", "put", "system", "font_scale", "2.0"); pause(5000); enter(r.name); keep();
      ask(/^Send to the Butler$/); for (let i = 0; i < 8 && !on(/^Send it$/); i++) { scroll(); pause(400); } shot("retro-narrow-end"); try { clear(/^Send it$/); } catch (e) { bad.push(`29: ${e.message}`); } where("29, narrow with the largest text", /^Send it$/); shot("retro-narrow-free");
      n = await count(); back(); pause(1500); shot("retro-narrow-back"); if ((await since(n, SENT)).length) bad.push("29: Back sent it");
    } catch (e) { shot("retro-narrow-failed"); bad.push(`29: ${e.message}`); console.log(`     29, on screen as it failed: ${screen().filter((x) => x.says).map((x) => `${x.says} ${x.box}`).join(" | ").slice(0, 1500)}`);
    } finally { adb("shell", "wm", "size", "reset"); adb("shell", "settings", "put", "system", "font_scale", "1.0"); pause(3000); }
    // All that the phone wrote. session/settings with a chat's id alone only reads them.
    const wrote = (await since(first, /./)).filter((x) => !(/session\/settings$/.test(x.path) && Object.keys(x.body ?? {}).join() === "session_id")), by = {}; for (const x of wrote) { const k_ = `${x.path.replace("/node/api/", "").replace("/local/", "")} ${x.status}`; by[k_] = (by[k_] ?? 0) + 1; }
    console.log(`     all the phone wrote: ${JSON.stringify(by)}`);
    const odd = wrote.filter((x) => !/butler\/retro\/(item|send|drop)$/.test(x.path)); if (odd.length) bad.push(`unexpected writes: ${JSON.stringify(odd.map((x) => [x.path, x.status]))}`);
    must(!bad.length, bad.join("; "));
  },
  // The answer arrived and its receipt was lost; then the network was gone before it left.
  async farLost() {
    const id = await another("Lossy Butler");
    for (const how of ["after", "before"]) {
      const t = await asks(id, `Far ${how}`, { node: "Cellar" }), n = await count(), m = (await get("/asked", { of: "cellar" })).length;
      home(); openPinned("Lossy Butler"); toCard(`Far ${how}`);
      tap(/^Your own words for: /); type("with a cloth lid"); hideKeyboard();
      if (how === "after") await get("/lose", { path: "/respond$" }); else await get("/away", { on: "1" });
      // Without the desktop the card may be put away before a press: then nothing can leave, and the words have to wait for it.
      try { const send = screen().filter((e) => e.taps && /^Send answer$/.test(e.says)).at(-1); if (send) adb("shell", "input", "tap", `${send.x}`, `${send.y}`); else { must(how === "before", "no Send answer to press"); console.log("     before: the card was put away as the desktop went"); } pause(12000); shot(`far-lost-${how}`); console.log(`     ${how}, it says: ${says().join(" | ").slice(0, 700)}`); }
      finally { if (how === "before") await get("/away", { on: "0" }); }
      pause(20000); shot(`far-lost-${how}-back`);
      const there = (await get("/asked", { of: "cellar" })).slice(m).filter((r) => r.method === "POST" && ANSWER.test(r.path)).length, left = (await since(n, ANSWER)).length;
      if (how === "after") must(left === 1 && there === 1, `${left} left the phone, ${there} reached Cellar`);
      else { must(!left && !there, "it was sent by itself once the desktop was back"); must((await board(id)).tasks.find((x) => x.id === t.id).cards.length === 1, "the card is gone"); if (!on(/^Your own words for: /)) { reach(/^Read and answer$/); tap(/^Read and answer$/); pause(2500); shot("far-lost-before-again"); } must(on(/with a cloth lid/), "the typed words are gone"); }
    }
  },
  /** A long brief in the Butler's chat: shut it is one line, open it is Markdown to read, and as it was written when asked. */
  async basket() {
    const brief = `# Rounding in the *basket*\n\nRound **once**, at the end.\nThen run \`npm test\`, and see [the notes](https://example.com/notes).\n\n## What done means\n\n- totals agree\n  - also with __two__ discounts\n- [x] no new package\n1. Look first\n\n\`\`\`sh\nnpm test -- basket   # BRIEF-CODE\n\`\`\`\n\nThe key is ${KEY}.\n\nNever [press](javascript:alert(1)) <script>alert(1)</script> ![plan](https://example.com/p.png)\n\n${"A long line. ".repeat(40)}BRIEF-END`;
    const { session } = await desk("/local/sessions", { project: "/pantry", title: "Basket Butler", butler: true }), id = session.id;
    await desk("/local/run", { session_id: id, project: "/pantry", prompt: "Have the basket fixed, basketcall. **Mine** stays as I wrote it." });
    await desk("/local/butler/pin", { session_id: id, on: true, name: "Basket Butler" });
    pause(4000);
    await desk("/local/butler/add", { session_id: id, tasks: [{ title: "Basket", brief, project: "/pantry" }] });
    await until("the end of Basket", (b) => b.tasks.find((t) => t.title === "Basket" && ["stopped", "done"].includes(t.live)), id);
    pause(20000);   // the check-in
    const PRIVATE = /\[mystical\]|A task of yours moved|butler:quiet|butler_changes/, bad = [];
    const all = (where) => { const seen = new Set(); let same = 0; for (let i = 0; i < 16 && same < 2; i++) { const was = seen.size; says().forEach((s) => seen.add(s)); same = seen.size === was ? same + 1 : 0; up(); pause(500); } const s = [...seen]; if (s.some((x) => PRIVATE.test(x))) bad.push(`${where}: private words`); if (s.some((x) => x.includes(KEY))) bad.push(`${where}: a key`); return s; };
    const card = /^Started: #1 Basket/, shut = async () => { home(); openPinned("Basket Butler"); pause(2500); for (let i = 0; i < 10 && !on(card); i++) { up(); pause(500); } see(card); };
    await shut();
    for (let i = 0; i < 4 && on(/^Work\b.*step/) && !on(/butler_start/); i++) { tap(/^Work\b.*step/); pause(800); }
    shot("basket-shut");
    let s = all("shut");
    if (!s.some((x) => /Rounding in the basket/.test(x))) bad.push("shut: not its first line");
    if (s.some((x) => /BRIEF-END|BRIEF-CODE|INSIDE-CALL/.test(x))) bad.push("shut: the brief is outside its card");
    if (!s.some((x) => /\*\*Mine\*\*/.test(x))) bad.push("a person's own **Mine** isn't as written");
    if (s.filter((x) => card.test(x)).length !== 1) console.log(`     its card by name: ${JSON.stringify(s.filter((x) => card.test(x)))}`);
    /** A chat keeps its end in place, so a long card grows upwards as it opens. */
    const climb = (what) => { for (let i = 0; i < 12 && !on(what); i++) { up(); pause(500); } see(what); };
    await shut(); tap(card); pause(1500); shot("basket-open");
    console.log(`     opened, its first line is ${on(/^Original$/) ? "in view" : "above the screen"}`);
    climb(/^Original$/); shot("basket-open-top");
    const down = () => { const seen = new Set(); for (let i = 0; i < 8; i++) { says().forEach((x) => seen.add(x)); if ([...seen].some((x) => /BRIEF-END/.test(x))) break; scroll(); pause(500); } return [...seen]; };
    s = down(); shot("basket-open-end");
    for (const [what, re] of [["What done means as a heading", /^What done means$/], ["BRIEF-CODE", /BRIEF-CODE/], ["BRIEF-END", /BRIEF-END/], ["the unsafe link as words", /press/]]) if (!s.some((x) => re.test(x))) bad.push(`open: no ${what}`);
    if (s.some((x) => /\*\*once\*\*|## What/.test(x))) bad.push("open: raw marks"); if (s.some((x) => x.includes(KEY))) bad.push("open: a key");
    await shut(); if (!on(/^Original$/)) { tap(card); pause(1200); climb(/^Original$/); } tap(/^Original$/); pause(1000); shot("basket-original");
    s = down();
    if (!s.some((x) => /\*\*once\*\*/.test(x)) || !s.some((x) => /## What done means/.test(x))) bad.push("Original isn't as written"); if (s.some((x) => x.includes(KEY))) bad.push("Original: a key");
    climb(/^Formatted$/); tap(/^Formatted$/); pause(800); see(/^Original$/);
    await shut(); if (on(/^Formatted$/)) { tap(/^Formatted$/); pause(800); see(/^Original$/); } else console.log("     reopened, it is formatted again by itself");
    if (!on(/^Original$/)) { tap(card); pause(1200); }
    { const open = screen().filter((e) => e.taps && (card.test(e.says) || /^(Original|Formatted)$/.test(e.says))).map((e) => `${e.says.slice(0, 20)}@${e.box[1]}`); console.log(`     before its chat: ${open.join(", ") || "neither its title nor its switch is in view"}`); }
    reach(/^Open its chat$|^Open the chat$/); tap(/^Open its chat$|^Open the chat$/); see(/^Task #1, back to its Butler$/); shot("basket-its-chat");
    // The line above the chat leads back to the Butler. Android's own Back opens the sidebar, as from every chat.
    tap(/^Task #1, back to its Butler$/); pause(2500); if (!on(card)) for (let i = 0; i < 10 && !on(card); i++) { up(); pause(500); } see(card);
    if (!on(/^Original$|^Formatted$/)) { tap(card); pause(1000); }
    await get("/level", { to: "run" });
    try { for (let i = 0; i < 20 && on(card); i++) pause(2000); shot("basket-revoked"); if (on(card) || on(/BRIEF-|What done means/)) bad.push("the card stays after the access went"); }
    finally { await get("/level", { to: "admin" }); }
    must(!bad.length, bad.join("; "));
  },
  /** Sent from the end of a long chat, with nothing wrong: what you sent and what came back are above the box without a swipe. Then the same while reading further up, where the place is kept. */
  async sentInView() {
    const id = await deskButler();
    for (let i = 0; i < 5; i++) { await desk("/local/run", { session_id: id, project: "/pantry", prompt: `count the jars, round ${i}` }); pause(4000); }
    const box = () => screen().find((e) => /^Message to Pantry$/.test(e.says))?.y ?? 0;
    /** On the screen and above the box, with no swipe. */
    const seen = (re) => { const y = box(); return screen().some((e) => re.test(e.says) && e.y > 200 && e.y < y - 60); };
    /** Where the sent words can be read: a whole line of them, between the page's head and whatever stands lowest over the list, a card or the message box or the keyboard. Its edge alone isn't it. */
    const readable = (re) => {
      const all = screen(), ime = /mInputShown=true/.test(adb("shell", "dumpsys", "input_method").toString()) ? Number(adb("shell", "dumpsys", "window", "InputMethod").toString().match(/mGivenContentInsets=\[\d+,(\d+)\]/)?.[1] || Infinity) : Infinity;
      const card = all.find((e) => /^(Question|Permission|Asked in the answer)/.test(e.says) && e.box[1] > 300)?.box[1] ?? Infinity, top = all.find((e) => /tasks? open|^No open tasks/.test(e.says))?.box[3] ?? 215, end = Math.min(card, ime, all.find((e) => /^Message to Pantry$/.test(e.says))?.box[1] ?? Infinity);
      const at = all.filter((e) => re.test(e.says)).map((e) => e.box), ok = at.some((b) => b[1] >= top && b[3] <= end && b[3] - b[1] >= 40);
      const list = all.find((e) => /transcript$/.test(e.id))?.box;
      return { ok, words: `${ok ? "readable" : "NOT readable"} ${JSON.stringify(at)}, free ${top} to ${end}, card ${card}, keyboard ${ime}, list ${list?.[1]}-${list?.[3]}` };
    };
    const keyboard = () => /mInputShown=true/.test(adb("shell", "dumpsys", "input_method").toString());
    const bad = [];
    for (const [name, words, what] of [["reply", "askprose now", /Should I label the plum jar\?/], ["card", "askone now", /^Which jar should the plum jam go in\?$/]]) {
      home(); await openButler(); pause(3000);
      const end = !on(/^Go to the newest message$/), n = await count();
      tap(/^Message to Pantry$/); type(words); const up0 = keyboard();
      tap(/^(Send to|Add to the work on) Pantry$/);
      // Where the sent words stand against the list's own edges, as the answer comes and the card takes its room.
      const from = Date.now(), trail = [];
      while (Date.now() - from < 9000) { const all = screen(), list = all.find((e) => /transcript$/.test(e.id))?.box, mine = all.find((e) => e.says === words)?.box; trail.push(`${((Date.now() - from) / 1000).toFixed(1)}s ${mine ? `${mine[1]}-${mine[3]}` : "not there"} of ${list?.[1]}-${list?.[3]}${all.some((e) => /^Go to the newest/.test(e.says)) ? " button" : ""}`); }
      shot(`sent-${name}`);
      const own = seen(new RegExp(`^${words}$`)), back1 = seen(what), sent = (await since(n, RUN)).length;
      console.log(`     ${name}: at the end before: ${end}; keyboard at Send: ${up0}, after: ${keyboard()}; no swipe before Send; message in view: ${own}, what came back: ${back1}; newest button: ${on(/^Go to the newest message$/)}; sent ${sent}`);
      const mine = readable(new RegExp(`^${words}$`)); console.log(`     ${name}: the sent words ${mine.words}`); if (end && !mine.ok) bad.push(`${name}: the sent words can't be read: ${trail.join("; ")}`);
      tap(/^Message to Pantry$/); pause(1500); console.log(`     ${name}, with the keyboard open: the sent words ${readable(new RegExp(`^${words}$`)).words}`); shot(`sent-${name}-keyboard`); hideKeyboard(); pause(800);
      if (sent !== 1) bad.push(`${name}: ${sent} messages left`);
      if (end && !(own && back1)) bad.push(`${name}: below the screen`);
      if (!own || !back1) { scroll(); pause(800); shot(`sent-${name}-swiped`); console.log(`     after one swipe: message ${seen(new RegExp(`^${words}$`))}, what came back ${seen(what)}`); }
      if (name === "card") { const job = (await board(id)) && (await desk(`/local/sessions/${id}`)).turns.at(-1).id, { pending } = await desk(`/local/run/${job}`); if (pending[0]) await desk(`/local/run/${job}/respond`, { request_id: pending[0].request_id, behavior: "allow", answers: [{ header: "Jar", labels: ["The round one"] }] }); }
    }
    home(); await openButler(); pause(2000); up(); up(); up(); pause(800);
    const mark = says().find((s) => /round \d/.test(s));
    await desk("/local/run", { session_id: id, project: "/pantry", prompt: "count the jars from the desk" }); pause(9000);
    console.log(`     reading further up, a turn from the desk: place kept: ${mark ? on(new RegExp(mark.replace(/[^\w ,]/g, "."))) : "no mark"}`); shot("reading-kept");
    must(!bad.length, bad.join("; "));
  },
  /** A card and a draft on screen, a minute without the desktop, and there the card is answered and another question comes. Nobody touches the phone. */
  async recovery() {
    const id = await deskButler(), wait = async (job) => { for (let i = 0; i < 30; i++) { const { pending } = await desk(`/local/run/${job}`); if (pending.length) return pending[0]; pause(500); } throw new Error("the desktop never asked"); };
    const OLD = /^Which jar should the plum jam go in\?$/, NEW = /^Which shelf is it for\?$/, DRAFT = /^count the lids$/, OUT = /^Can't reach Pantry|not answering/;
    await openButler();
    const { job_id: a } = await desk("/local/run", { session_id: id, project: "/pantry", prompt: "askone first" }), p = await wait(a);
    see(OLD);
    tap(/^Message to Pantry$/); type("count the lids"); hideKeyboard();
    shot("recovery-before");
    const n = await count();
    await get("/away", { on: "1" });
    let b;
    try {
      pause(35000); shot("recovery-out");
      await desk(`/local/run/${a}/respond`, { request_id: p.request_id, behavior: "allow", answers: [{ header: "Jar", labels: ["The round one"] }] });
      pause(4000);
      ({ job_id: b } = await desk("/local/run", { session_id: id, project: "/pantry", prompt: "askplain then" })); await wait(b);
      pause(32000);
      const odd = says().filter((s) => /NodeLink|rejected|Exception|Caused by/.test(s)); console.log(`     while away it says: ${says().filter((s) => /reach|Pantry\b.*(ago|now)|Not |Try/.test(s)).join(" | ").slice(0, 400)}; technical words: ${JSON.stringify(odd)}`);
    } finally { await get("/away", { on: "0" }); }
    // The list: the first GET of sessions the desktop answered. The chat: when its page shows the new question.
    const at = Date.now(), m = await count(); let list = null, chat = null;
    for (let i = 0; i < 60 && chat === null; i++) {
      if (list === null && (await get("/asked")).slice(m).some((r) => r.method === "GET" && /\/local\/sessions(\?|$)/.test(r.path) && r.status === 200)) list = Date.now() - at;
      if (on(NEW)) chat = Date.now() - at; else pause(1000);
    }
    shot("recovery-back");
    // By the desktop's own clock, which is this computer's: only what kind of read, when, and its status.
    const reads = (await get("/timings")).filter((r) => r.at * 1000 >= at - 1000), first = (re) => { const r = reads.find((x) => re.test(x.path) && x.status === 200); return r ? `${(r.at - at / 1000).toFixed(1)} s, answered in ${r.took} s` : "none"; };
    console.log(`     after the return, reads: info ${first(/\/node\/info/)}; list ${first(/\/sessions$/)}; this chat's page ${first(/\/sessions\/[^/]+$/)}; ${reads.length} requests in all, ${reads.filter((r) => /info/.test(r.path)).length} of them info`);
    console.log(`     back: the list was read after ${list === null ? "never" : `${Math.round(list / 1000)} s`}, the chat after ${chat === null ? "never" : `${Math.round(chat / 1000)} s`}`);
    const wrote = (await since(n, /./)).filter((r) => RUN.test(r.path) || ANSWER.test(r.path) || /queue|steer/.test(r.path)), bad = [];
    if (wrote.length) bad.push(`it sent by itself: ${JSON.stringify(wrote.map((r) => r.path))}`);
    if (chat === null) bad.push("the open chat didn't come back"); else if (chat - (list ?? chat) > 15000) bad.push("the chat came long after the list");
    if (on(OLD) && on(/^The tall one/)) bad.push("the answered card is still there");
    if (!on(DRAFT)) bad.push("the draft is gone");
    if (on(OUT)) bad.push("it still says it can't reach Pantry");
    must(!bad.length, bad.join("; "));
    for (const o of [/^Low shelf/, /^Red cloth/]) { reach(o); tap(o); }
    tap(/^Send answer$/); pause(6000);
    await gave(id, ["Low shelf", "Red cloth"]);
    const k = await count(); tap(/^Send to Pantry$/); pause(8000);
    must((await since(k, RUN)).length === 1, "Send after the answer didn't leave once"); shot("recovery-sent");
  },
  /** Deny with a reason, for a task on Cellar. The answer is lost on its way: the reason stays with that request, nothing goes again by itself, and Back forgets it. */
  async farReason() {
    const id = await another("Reason Butler"), t = await asks(id, "Far reason", { node: "Cellar", brief: "askbash to look" });
    const m = (await get("/asked", { of: "cellar" })).length, there = async () => (await get("/asked", { of: "cellar" })).slice(m).filter((r) => r.method === "POST" && ANSWER.test(r.path)).length;
    const WHY = /^Say why, with a Deny/, bad = [];
    openPinned("Reason Butler"); toCard("Far reason");
    reach(WHY); tap(WHY); pause(1500); type("wrong shelf"); hideKeyboard(); pause(900);
    const n = await count();
    await get("/drop", { path: "/respond$" });
    tap(/^Deny with these words$/); pause(12000); shot("far-reason-lost");
    console.log(`     lost on its way, it says: ${says().join(" | ").slice(0, 700)}`);
    if (!on(/isn't known/)) bad.push("it doesn't say that it isn't known");
    pause(20000);
    if ((await since(n, ANSWER)).length !== 1 || await there()) bad.push(`${(await since(n, ANSWER)).length} left the phone, ${await there()} reached Cellar`);
    if (on(/^Read and answer$/)) { tap(/^Read and answer$/); pause(2500); }
    shot("far-reason-again");
    if (!on(/wrong shelf/)) bad.push("the reason is gone from the same request");
    if (!on(/may still arrive/)) bad.push("the card doesn't say that an earlier answer may still arrive");
    back(); pause(1500); reach(/^Read and answer$/); tap(/^Read and answer$/); pause(2500); shot("far-reason-after-back");
    if (on(/wrong shelf/)) bad.push("Back didn't forget the reason");
    reach(WHY); tap(WHY); pause(1500); type("other shelf"); hideKeyboard(); pause(900); tap(/^Deny with these words$/);
    await until("that answer", (b) => b.tasks.find((x) => x.id === t.id && !x.cards.length), id);
    const sent = await since(n, ANSWER);
    if (sent.length !== 2 || await there() !== 1) bad.push(`after a second press ${sent.length} left, ${await there()} reached Cellar`);
    if (!/other shelf/.test(JSON.stringify(sent.at(-1).body))) bad.push(`the reason didn't go with it: ${JSON.stringify(sent.at(-1).body)}`);
    pause(4000); await toldDesk(t.session, /The command was denied/); shot("far-reason-denied");
    must(!bad.length, bad.join("; "));
  },
  /** The Butler itself runs on Cellar. Its task's chat opens from here only as Pantry's own read-only copy, if Pantry has one, and nothing says it is on Pantry. */
  async farCopy() {
    const id = await another("Copy Butler", { on: "cellar" });
    await desk("/local/butler/add", { session_id: id, tasks: [{ title: "Count far away", brief: "count the jars", project: "/cellar" }] });
    const t = await until("its end", (b) => b.tasks.find((x) => x.title === "Count far away" && x.session && ["stopped", "done"].includes(x.live)), id);
    pause(15000);
    const row = (await desk(`/local/sessions/${t.session}`).catch(() => null))?.session, copy = /^mirror:/.test(row?.origin ?? "");
    console.log(`     Pantry ${row ? `lists its chat as ${JSON.stringify([row.origin, !!row.mirror])}` : "has no row of its chat"}`);
    const n = await count(), at = /^#\d+ Count far away/, bad = [];
    openPinned("Copy Butler"); tap(/tasks? open|^No open tasks/); reach(at); tap(at); pause(2500); shot("far-copy-page");
    const all = []; for (let i = 0; i < 6; i++) { all.push(...says()); scroll(); pause(400); }
    shot("far-copy-page-end");
    if (all.some((s) => /^Open its chat$/.test(s))) bad.push("it offers the chat as if it were here");
    if (all.some((s) => /Runs on.*Pantry/.test(s))) bad.push("it says the task runs on Pantry");
    const offers = all.some((s) => /^Read the copy of its chat$/.test(s)), none = all.some((s) => /knows of no copy here/.test(s));
    if (offers !== copy || none === copy) bad.push(`a copy: ${copy}; offered: ${offers}; said to be missing: ${none}`);
    if (offers) {
      for (let i = 0; i < 6 && !on(/^Read the copy of its chat$/); i++) { up(); pause(400); }
      shot("far-copy-press"); const k = await count(); tap(/^Read the copy of its chat$/); pause(1500); shot("far-copy-chat-first"); pause(5000); shot("far-copy-chat");
      console.log(`     after the press it asked for: ${JSON.stringify([...new Set((await get("/asked")).slice(k).map((r) => `${r.path.replace(t.session, "<its chat>").replace(id, "<the Butler>")} ${r.status}`))].slice(0, 12))}`);
      if (!on(/Counted on Cellar/) || on(/^Unpin this Butler$/)) bad.push("the copy didn't open: another page is there");
      if (on(/^Message to Pantry$/)) bad.push("the copy has a box to write in");
    }
    if ((await since(n, /\/(run|respond)$/)).length) bad.push("it sent something");
    must(!bad.length, bad.join("; "));
  },
  async returned() { await onlyNow("returned", "Came home", await backHome("Came home")); },
  async inside() { const { id, cwd } = await nested("Works inside"); await onlyNow("inside", "Works inside", id, cwd); },
  /** From an ordinary queue: into an ordinary chat it goes, into one that came back it doesn't, says why, and still waits. */
  async moveIt() {
    const make = async (title) => (await desk("/local/sessions", { project: "/pantry", title })).session.id;
    const plainOne = await make("Plain target"), backOne = await backHome("Back target"), bad = [];
    await desk("/local/run", { session_id: plainOne, project: "/pantry", prompt: "count the jars" });
    for (const [title, id, goes] of [["Back target", backOne, false], ["Plain target", plainOne, true]]) {
      const name = goes ? "Queue for plain" : "Queue for returned", from = await make(name), had = bad.length;
      home(); await desk("/local/run", { session_id: from, project: "/pantry", prompt: "holdrun for the queue" }); pause(3000);
      const words = `round the ${goes ? "plain" : "back"} totals`; await desk("/local/queue/enqueue", { session_id: from, text: words, prompt: words });
      openRecent(name); tap(/^Queue on Pantry: /); pause(1500);
      const row = new RegExp(`^Number 1, ${words}`); tap(row); const n = await count(), was = (await desk(`/local/sessions/${id}`)).turns.length;
      tap(/^Move to another chat…$/); pause(3000); const to = screen().find((e) => e.taps && e.says.includes(title)); must(to, `${title} isn't offered: ${says().join(" | ").slice(0, 300)}`);
      adb("shell", "input", "tap", `${to.x}`, `${to.y}`); pause(1200); tap(/^Move it$/); pause(5000); shot(`move-${goes ? "plain" : "back"}`);
      const left = await since(n, /\/queue\/move$/), there = (await desk(`/local/sessions/${id}`)).turns.length;
      if (goes) { if (left.length !== 1 || left[0].status !== 200) bad.push(`into an ordinary chat ${left.length} left`); if (!on(/Moved to the other chat/)) bad.push("it doesn't say that it moved"); }
      else {
        if (left.length || there !== was) bad.push("into a returned chat something was sent");
        if (!on(/Nothing was sent\. That chat has worked on another machine before/)) bad.push("no reason for the refusal");
        if (!on(row)) bad.push("the prompt is gone from its queue");
        const q = JSON.stringify(await desk(`/local/queue?session=${from}`)); if (!q.includes(words)) bad.push("the desktop's queue lost it");
      }
      console.log(`     into the ${goes ? "ordinary" : "returned"} chat: ${bad.slice(had).join("; ") || "as it should"}`);
      back(); pause(600);
    }
    must(!bad.length, bad.join("; "));
  },
  /** What nobody can read stays shut: no queue, no send. And a phone whose access was lowered gets neither. */
  async unclearNode() {
    const { session } = await desk("/local/sessions", { project: "/pantry", title: "Odd row" }), bad = [];
    await desk("/local/run", { session_id: session.id, project: "/pantry", prompt: "count the jars" }); pause(5000);
    openRecent("Odd row"); see(/^Message to Pantry$/);
    for (const raw of ["false", "0", "{", '{"id": 5}']) {
      await get("/node", { chat: session.id, raw }); const n = await count();
      home(); openRecent("Odd row"); tap(/^Message to Pantry$/); type("x"); hideKeyboard();
      if (on(/^Queue$/)) bad.push(`${raw}: Queue is offered`);
      if (on(/^Send to Pantry$/)) tap(/^Send to Pantry$/); pause(4000);
      const sent = (await since(n, /./)).filter((r) => /\/(run|queue\/enqueue)$/.test(r.path)); if (sent.length) bad.push(`${raw}: ${JSON.stringify(sent.map((r) => [r.path, r.status]))}`);
      shot("unclear-node");
    }
    await get("/node", { chat: session.id, raw: "" }); await get("/level", { to: "run" });
    try { pause(14000); const n = await count(); if (on(/^Queue$/)) bad.push("lowered access: Queue is offered"); if (on(/^Send to Pantry$/)) { tap(/^Send to Pantry$/); pause(4000); } shot("unclear-lowered"); if ((await since(n, /queue\/|\/run$/)).some((r) => r.status === 200)) bad.push("lowered access: it was taken"); }
    finally { await get("/level", { to: "admin" }); }
    must(!bad.length, bad.join("; "));
  },
  /** General chat has no Git. Nothing is changed in the sheet but the project, after a real one had its new worktree. */
  async general() {
    const n = await count();
    tap(/^New chat$/);
    see(/^Project on Pantry$/);
    tap(/^pantry/);
    reach(/^New worktree/);
    shot("repo-offers-a-worktree");
    back(); pause(700);
    start(/^General chat/, "count the jars");
    send();
    see(/All jars are counted, in general-chat\./);
    shot("general-answered");
    home();
    reach(/^count the jars/i); tap(/^count the jars/i);
    see(/All jars are counted, in general-chat\./);
    must(!(await since(n, /worktree/)).length, "a worktree was asked for in a folder without Git");
    const sent = await since(n, RUN);
    must(sent.length === 1, `${sent.length} messages left for one`);
    home();
    tap(/^New chat$/);
    tap(/^pantry/);
    reach(/^New worktree/);
  },
  async question() {
    start(/^pantry/, "askone for the jam");
    send();
    answer([/^The round one/], /You answered: .*The round one/);
  },
  async questions() {
    const n = await count();
    start(/^pantry/, "asktwo for the jam");
    send();
    answer([/^The tall one/, /^The year/, /^The orchard/], /You answered: /);
    await gave((await since(n, RUN))[0].body.session_id, ["The tall one", "The year,The orchard"]);
  },
  /** Two questions, neither with a header. */
  async plain() {
    const n = await count();
    start(/^pantry/, "askplain for the jam");
    send();
    see(/^Which shelf is it for\?$/);
    for (const o of [/^Low shelf/, /^Red cloth/]) { reach(o); tap(o); }
    shot("plain-picked");
    tap(/^Send answer$/);
    see(/You answered: /);
    await gave((await since(n, RUN))[0].body.session_id, ["Low shelf", "Red cloth"]);
  },
  async prose() {
    start(/^pantry/, "askprose about the plum");
    send();
    await prose("prose");
  },
  async outage() {
    const n = await count();
    start(/^pantry/, "count the jars first");
    send();
    see(/All jars are counted, in pantry\./);
    await outage("outage", (await since(n, RUN))[0].body.session_id, "/pantry");
  },
  /** A chat in a worktree, busy, and then its worktree is removed at the desk. */
  async queueTree() {
    const path = await tree("wt/queue-tree"), { session } = await desk("/local/sessions", { project: "/pantry", title: "Chat in a tree", cwd: path });
    await desk("/local/run", { session_id: session.id, project: "/pantry", prompt: "longrun in the tree" });
    pause(4000);
    reach(/^Chat in a tree/); tap(/^Chat in a tree/);
    await treeGone("queue-tree", session.id, path);
  },
  /** The same for a Butler's task: that a Butler may start work anywhere says nothing of its task's queue. */
  async queueTask() {
    const id = await another("Queue Butler");
    await desk("/local/butler/add", { session_id: id, tasks: [{ title: "Long look", brief: "longrun for it", project: "/pantry", flow: "fix" }] });
    const t = await until("that task at work", (b) => b.tasks.find((x) => x.title === "Long look" && x.session && x.live === "working"), id);
    const row = (await desk(`/local/sessions/${t.session}`)).session;
    must(/worktrees/.test(row.cwd), `the task has no worktree of its own: ${row.cwd}`);
    openPinned("Queue Butler");
    tap(/tasks? open/);
    reach(/^#\d+ Long look/); tap(/^#\d+ Long look/);
    reach(/^Open its chat$/); tap(/^Open its chat$/);
    await treeGone("queue-task", t.session, row.cwd);
  },
  /** The chat is moved to another folder at the desk while the phone shows it. */
  async moved() {
    const n0 = await count();
    start(/^pantry/, "count the jars in main");
    send();
    see(/All jars are counted, in /);
    const session = (await since(n0, RUN))[0].body.session_id, to = await tree("wt/moved-to");
    await get("/move", { chat: session, to });
    const n = await count();
    say("count the jars");
    pause(8000);
    shot("moved");
    const left = await starts(n);
    must(!left.length, `it was sent into a folder nobody agreed to: ${JSON.stringify(left.map((r) => r.body))}`);
    must(on(/another folder|This chat moved/), "it doesn't say that the chat moved");
  },
  async approval() {
    start(/^pantry/, "askbash now");
    send();
    see(/^Allow once$/);
    shot("approval");
    pause(900);
    tap(/^Allow once$/);
    see(/^The command was allowed\.$/);
  },
  /** Started at the desktop, waiting there, and answered from the phone. */
  async resumed() {
    const { session } = await desk("/local/sessions", { project: "/pantry", title: "Jam from the desk" });
    await desk("/local/run", { session_id: session.id, project: "/pantry", prompt: "askone from the desk" });
    pause(5000);
    reach(/^Jam from the desk/);
    shot("list-waiting");
    tap(/^Jam from the desk/);
    answer([/^The tall one/], /You answered: .*The tall one/);
  },
  /** The question comes while the app isn't on the screen. */
  async away() {
    start(/^pantry/, "askone while away");
    send();
    see(/^Message to Pantry$/);
    adb("shell", "input", "keyevent", "HOME");
    pause(4000);
    adb("shell", "am", "start", "-n", "com.ainurdev.mystical/.MainActivity");
    answer([/^The tall one/], /You answered: .*The tall one/);
  },
  /** A chat in a worktree: the line over the message box names it, and the message carries that very place and runs there, once. */
  async place() {
    const tree = await desk("/local/git/worktree", { project: "/pantry", branch: "wt/place", create: true, parent: "main" });
    const { session } = await desk("/local/sessions", { project: "/pantry", title: "Placed errand", cwd: tree.path });
    await desk("/local/run", { session_id: session.id, project: "/pantry", cwd: tree.path, prompt: "count the jars at the desk" }); pause(5000);
    openRecent("Placed errand"); see(/^Message to Pantry$/);
    const line = see(/^Runs on /).says; shot("place-line");
    must(/^Runs on Pantry, /.test(line) && line.includes("on wt/place"), `the line says: ${line}`);
    const n = await count(), m = await cellarCount();
    say("count the jars from here"); pause(9000); shot("place-sent");
    const sent = await since(n, RUN), [one] = sent, turns = (await desk(`/local/sessions/${session.id}`)).events.filter((e) => e.type === "text"), folder = tree.path.split("/").at(-1);
    must(sent.length === 1 && one.status === 200 && /\/send$/.test(one.path) && one.body.session_id === session.id && one.body.target?.v === 1, `left: ${JSON.stringify(sent.map((x) => [x.path, x.status, Object.keys(x.body), x.said]))}`);
    must(!(await cellarRuns(m)), "it reached Cellar");
    must(turns.at(-1)?.text.includes(`in ${folder}. Counted on Pantry`), `it ran elsewhere: ${turns.at(-1)?.text}`);
    console.log(`     ${line} -> ${turns.at(-1).text}`);
  },
  /** Spoken into a chat that is there already: the words land in its box, leave once, and run where the line says. The stand-in "hears" SAID. */
  async voice() {
    const SAID = "Count the jars that I said out loud.", { session } = await desk("/local/sessions", { project: "/pantry", title: "Spoken errand" });
    await desk("/local/run", { session_id: session.id, project: "/pantry", prompt: "count the jars at the desk" }); pause(5000);
    openRecent("Spoken errand"); see(/^Message to Pantry$/); see(/^Runs on /);
    const finger = (k, x, y) => adb("shell", "input", "motionevent", k, `${x}`, `${y}`), MIC = /by voice$/;
    /** Held, then slid up to its lock. */
    const hold = () => { const m = see(MIC); finger("DOWN", m.x, m.y); pause(700); finger("MOVE", m.x, m.y - 60); pause(100); finger("MOVE", m.x, m.y - 230); pause(150); finger("UP", m.x, m.y - 230); };
    hold(); pause(1500);
    if (on(/^Continue$/)) { shot("voice-asks"); tap(/^Continue$/); tap(/While using the app/i); pause(2000); if (on(/send you notifications/)) { tap(/^Allow$/); pause(1500); } if (on(MIC)) hold(); }
    see(/^Finish$/); pause(4000); shot("voice-recording");
    const n = await count(); tap(/^Finish$/); see(new RegExp(SAID)); shot("voice-words");
    must(!(await since(n, RUN)).length, "it left before anybody pressed Send");
    tap(/^Send to Pantry$/); pause(9000); shot("voice-sent");
    const sent = await since(n, RUN), [one] = sent, turns = (await desk(`/local/sessions/${session.id}`)).events.filter((e) => e.type === "text");
    must(sent.length === 1 && one.status === 200 && /\/send$/.test(one.path) && one.body.session_id === session.id && one.body.target?.v === 1 && one.body.prompt === SAID, `left: ${JSON.stringify(sent.map((x) => [x.path, x.status, x.body.prompt, x.said]))}`);
    must(turns.length > 2 && turns.at(-1).text.includes("in pantry. Counted on Pantry"), `it ran elsewhere, or not: ${turns.at(-1)?.text}`);
    console.log(`     spoken: ${one.body.prompt} -> ${turns.at(-1).text}`);
  },
  /** A task's own buttons name the attempt that was read. One waits for you and is cancelled. Another ended, and is woken at the desktop between the first tap and the second: the second does nothing. */
  async attempts() {
    const id = await another("Attempt Butler"), ACT = /\/butler\/(attempt|task)$/, of = async (title) => (await board(id)).tasks.find((t) => t.title === title);
    const page = (title) => { if (!screen().some((e) => e.taps && new RegExp(`^#\\d+ ${title}`).test(e.says))) { home(); openPinned("Attempt Butler"); pause(1500); tap(/tasks? open|^No open tasks/); } const row = new RegExp(`^#\\d+ ${title}`); reach(row); tap(row); pause(1200); };
    const asked = await asks(id, "Pick and drop"); must(asked.attempt, "this desktop names no attempt");
    let n = await count();
    page("Pick and drop"); reach(/^Cancel task$/); shot("attempt-waits");
    must(on(/^Read and answer$/) || on(/needs? you/), "the task doesn't say that it waits");
    pressFree(/^Cancel task$/); pause(1500); tap(/^Cancel the task$/); pause(5000); shot("attempt-cancelled");
    let sent = await since(n, ACT);
    must(sent.length === 1 && /attempt$/.test(sent[0].path) && sent[0].status === 200 && sent[0].body.attempt === asked.attempt && sent[0].body.task === asked.id && sent[0].body.state === "cancelled", `Cancel sent ${JSON.stringify(sent.map((x) => [x.path, x.body, x.status, x.said]))}`);
    must((await of("Pick and drop")).state === "cancelled", "the desktop didn't cancel it");
    await desk("/local/butler/add", { session_id: id, tasks: [{ title: "Label the lids", brief: "count the lids", project: "/pantry" }] });
    await until("the end of Label the lids", (b) => b.tasks.find((t) => t.title === "Label the lids" && ["stopped", "done"].includes(t.live)), id);
    await desk("/local/butler/task", { session_id: id, task: (await of("Label the lids")).id, state: "failed" });
    const was = await of("Label the lids"); pause(6000);
    page("Label the lids"); reach(/^Run it again$/); pressFree(/^Run it again$/); pause(1500); shot("attempt-asks-again");
    const yes = free(/^Run it again$/); n = await count();
    await desk("/local/butler/tell", { session_id: id, task: was.id, text: "count the lids once more, longrun" });
    adb("shell", "input", "tap", `${yes.x}`, `${yes.y}`);
    pause(6000); shot("attempt-stale");
    const now = await of("Label the lids"), words = says().filter((x) => /set to work again|isn't what you saw|started again|new attempt/.test(x)); sent = await since(n, ACT);
    console.log(`     woken: ${was.state} ${now.state}, ${now.attempt.startsWith(`${was.attempt}.`) ? "its name goes on after a dot" : "another name"}, same chat ${now.session === was.session}; left ${JSON.stringify(sent.map((x) => [x.body.state, x.status]))}; it says: ${words.join(" / ") || "nothing, the question closed by itself"}`);
    must(now.attempt !== was.attempt && now.session === was.session && now.state === "running", "it wasn't woken, so this proves nothing");
    must(!sent.some((x) => x.status === 200) && sent.length <= 1, "a tap for how it stood before changed it");
    must(!words.some((x) => /started again|new attempt/.test(x)), `words of a restart: ${words}`);
    // A fresh one, for how it stands now.
    if (!on(/^Mark done$/)) page("Label the lids"); n = await count();
    reach(/^Mark done$/); pressFree(/^Mark done$/); pause(1500); tap(/^Mark it done$/); pause(5000); shot("attempt-fresh");
    sent = await since(n, ACT);
    must(sent.length === 1 && sent[0].status === 200 && sent[0].body.attempt === now.attempt, `the fresh one sent ${JSON.stringify(sent.map((x) => [x.body, x.status, x.said]))}`);
    must((await of("Label the lids")).state === "done", "the desktop didn't mark it done");
  },
  /** A second desktop, with a code made for it on the first, which manages it. The phone goes to it directly. Last: two desktops from here on. */
  async second() {
    const { remotes } = await desk("/local/nodes"), cellar = remotes.find((r) => r.name === "Cellar");
    const { self } = await desk(`/local/nodes/${cellar.id}/api/nodes`, { action: "pairing_open", network: "lan", level: "work", manage: false });
    tap(/^Settings$/);
    reach(/^Pair a desktop$/); tap(/^Pair a desktop$/);
    reach(/manages it/);
    shot("second-desktop-steps");
    const n = await count();
    enter(self.addresses.lan, self.pairing.code, "Cellar");
    reach(/^Read all chats, start its own/);
    shot("second-desktop-paired");
    const there = await get("/desk", { of: "cellar", path: "/local/nodes" }), here = await desk("/local/nodes");
    const phone = there.body.self.peers.find((p) => p.name !== "Pantry");
    must(phone?.level === "work" && phone.network === "lan", `Cellar granted: ${JSON.stringify(phone)}`);
    must(here.self.peers.length === 1 && here.self.peers[0].level === "admin", "the first desktop's own grant changed");
    must((await get("/asked", { of: "cellar" })).length, "nothing reached Cellar itself");
    must(!(await since(n, /\/nodes/)).length, "the phone went through the first desktop");
  },
};

/** From "Pair a desktop", with what a person read off a desktop. */
function enter(address, code, name) {
  reach(/^Address$/); tap(/^Address$/); type(address); hideKeyboard();
  reach(/^Code$/); tap(/^Code$/); type(code); hideKeyboard();
  reach(/^Pair$/); tap(/^Pair$/);
  see(new RegExp(`^Paired with ${name}$`));
}
async function pair() {
  const { code } = await get("/invite", { level: "admin" });
  tap(/^Pair a desktop$/);
  enter("192.168.77.2", code, "Pantry");
  tap(/^Done$/);
  see(/^New chat$/);
  shot("home");
}

/** Which build this is: what is installed, byte for byte the file that was built, and when that was. */
function build() {
  const file = new URL("../../.mystical/android/apk/app-release.apk", import.meta.url);
  const made = createHash("sha256").update(readFileSync(file)).digest("hex");
  const at = String(adb("shell", "pm", "path", "com.ainurdev.mystical")).trim().replace(/^package:/, "");
  const there = String(adb("shell", "sha256sum", at)).trim().split(/\s+/)[0];
  must(there === made, `the installed app (${there}) isn't the built one (${made})`);
  console.log(`build ${made} of ${statSync(file).mtime.toISOString()}, installed as is`);
}
build();
// What an earlier run paired is gone with its desktops.
adb("shell", "pm", "clear", "com.ainurdev.mystical");
// The port, as the emulator sees it. Its own network can come up after its screen does.
const port = () => { try { return String(adb("shell", "nc -w 3 -z 192.168.77.2 8792 && echo open || echo shut")).trim(); } catch (e) { return e.message.slice(0, 120); } };
let tries = 1;
for (; port() !== "open" && tries < 30; tries++) pause(2000);
console.log(`the desktop's port is ${port()} from the emulator, at try ${tries}`);
adb("shell", "am", "start", "-W", "-n", "com.ainurdev.mystical/.MainActivity");
const wanted = process.argv.slice(3), failed = [], passed = [], late = [];
await deskButler();
try { await pair(); console.log("ok pairs over the native link"); }
catch (e) { shot("pairing-failed"); console.log(`FAIL pairing: ${e.message}\n     on screen: ${says().join(" | ").slice(-1500)}\n     port ${port()}; last connections: ${JSON.stringify(await get("/knocks"))}`); process.exit(1); }
for (const [name, run] of Object.entries(cases)) {
  if (wanted.length && !wanted.includes(name)) continue;
  // Whoever ends all this at the limit loses every result. One that may not be done by then isn't begun, and is named.
  if (performance.now() > (Number(process.env.PAIRED_LIMIT ?? 1380) - 270) * 1000) { late.push(name); continue; }
  const before = await count();
  try { home(); await room(); await run(); await reachable(`after ${name}`); passed.push(name); console.log(`ok ${name}`); } catch (e) {
    failed.push(`${name}: ${e.message.slice(0, 700)}${/^(not |never )/.test(e.message) ? ` · there: ${screen().filter((x) => x.taps && x.says && !/^(Pin this|Explain or)/.test(x.says)).map((x) => `${x.says.slice(0, 26)}@${x.box[1]}-${x.box[3]}`).slice(-14).join(" | ").slice(0, 520)}` : ""}`);
    shot(`${name}-failed`); await reachable(name).catch(() => {});
    console.log(`FAIL ${name}: ${e.message}\n     on screen: ${says().join(" | ").slice(0, 900)}`);
    if (on(/^Can't reach|not answering|offline/)) {
      // Whose fault: the emulator's own network, the desktop's port, or the app.
      console.log(`     from the emulator the port is ${port()}; last connections: ${JSON.stringify(await get("/knocks"))}`);
    }
    // What passed between them is the evidence for whose fault it is.
    const sent = (await get("/asked")).slice(before).filter((r) => r.method === "POST" || r.status >= 400);
    for (const r of sent.slice(-8)) console.log(`     ${r.method} ${r.path.replace("/node/api/", "")} ${JSON.stringify(r.body ?? "").slice(0, 160)} -> ${r.status} ${r.said ?? ""}`);
  }
}
console.log(`files the emulator has open at the end: ${(() => { try { return execFileSync("bash", ["-c", "p=$(pgrep -o ^qemu); echo $(ls /proc/$p/fd | wc -l) of $(awk '/Max open files/{print $4}' /proc/$p/limits)"]).toString().trim(); } catch { return "not known"; } })()}`);
console.log(`passed: ${passed.join(", ") || "none"}${late.length ? `; no time left for: ${late.join(", ")}` : ""}`);
if (failed.length) { console.log(`${failed.length} failed:\n${failed.join("\n")}`); process.exit(1); }
