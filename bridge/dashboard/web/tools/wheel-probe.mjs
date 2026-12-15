// Wheel-step probe: does one wheel tick move a long chat by exactly its deltaY?
//
// Drives a headless chrome-headless-shell over raw CDP (no puppeteer/playwright
// modules in this env), opens one chat, and turns the wheel a fixed deltaY at a
// time through the whole transcript: from the bottom up to the top (rows mount
// ABOVE the viewport there, the hard way), then back down. Each step records how
// far scrollTop moved and how far the words near the middle of the view moved on
// screen. A step is a jump when the words moved other than deltaY, by more than
// 1px, and no edge was reached. The words, not scrollTop: scrollTop also moves when
// the list makes up for rows that grew or arrived above you (older turns paging in),
// which is the compensation working; and a picture growing above you with nothing
// to make up for it leaves scrollTop honest while the words slide.
//
// What it found (2026-12-15, a 150-turn chat): scrolling up, 51 of 1411 steps
// jumped, each by a picture's height (an image with no size until it loaded), and
// with the CPU throttled 4x every page of older turns flashed by 1-3k px (the
// scroll corrected before React moved the rows). Both fixed; it reads 0 now.
//
// Never point it at the live bridge: it is GET-only, but a long run keeps the
// chat open. Use a throwaway seeded with tools/wheel-probe-seed.py (its docstring).
//
//   node tools/wheel-probe.mjs <dashboard origin> <session id> [deltaY=100] [settleMs=150]
//   → one JSON line: steps, jumps, the worst ones; exit 1 when any step jumped.
//
//   WIDTH/HEIGHT   window (default 1440x900)
//   PASSES         "up,down" (default), or "up" / "down"
//   IMG_DELAY      hold every image request this many ms (a chat on a paired machine)
//   THROTTLE=4     slow the CPU 4x (a busy machine, a slow laptop)
//   MAX            steps per pass (default 5000: the whole chat)
//   DEBUG=1        name what grew above the anchor on each jump (slow)
//   LATE=<ms>      read each step again this much later too (did a jump settle back?)
//   DUMP=<file>    every step as JSON
const [BASE, SID, DY = "100", SETTLE = "150"] = process.argv.slice(2);
if (!BASE || !SID) { console.error("usage: node tools/wheel-probe.mjs <origin> <session id> [deltaY] [settleMs]"); process.exit(2); }
const deltaY = +DY, settle = +SETTLE;
const W = +(process.env.WIDTH || 1440), H = +(process.env.HEIGHT || 900);
const { spawn } = await import("node:child_process");
const fs = await import("node:fs/promises");
const os = await import("node:os");

const PW = `${os.homedir()}/.cache/ms-playwright`;
const shell = (await fs.readdir(PW)).filter((d) => d.startsWith("chromium_headless_shell-"))
  .sort((a, b) => +b.split("-")[1] - +a.split("-")[1])[0];
const BIN = `${PW}/${shell}/chrome-headless-shell-linux64/chrome-headless-shell`;
const PORT = 9400 + (process.pid % 500);
const dir = await fs.mkdtemp(`${os.tmpdir()}/wheel-`);
const proc = spawn(BIN, ["--headless", "--no-sandbox", "--hide-scrollbars", "--force-device-scale-factor=1",
  `--window-size=${W},${H}`, `--remote-debugging-port=${PORT}`, `--user-data-dir=${dir}`, "about:blank"],
  { env: { ...process.env, LD_LIBRARY_PATH: `${PW}:${process.env.LD_LIBRARY_PATH ?? ""}` }, stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const done = async (code) => { proc.kill(); await fs.rm(dir, { recursive: true, force: true }).catch(() => {}); process.exit(code); };

let tab;
for (let i = 0; i < 40 && !tab; i++) {
  await sleep(250);
  try { tab = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === "page"); } catch {}
}
if (!tab) { console.error("chrome never opened its debug port"); await done(2); }
const ws = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0; const waiting = new Map();
const IMG_DELAY = +(process.env.IMG_DELAY || 0);
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); }
  // IMG_DELAY: every picture arrives that late, as one from a paired machine does.
  if (m.method === "Fetch.requestPaused") setTimeout(() => send("Fetch.continueRequest", { requestId: m.params.requestId }), IMG_DELAY);
};
const send = (method, params = {}) => new Promise((r) => { const n = ++id; waiting.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
const js = async (expression) => {
  const m = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (m.result?.exceptionDetails) throw new Error(JSON.stringify(m.result.exceptionDetails).slice(0, 400));
  return m.result?.result?.value;
};

await send("Page.enable");
if (+process.env.THROTTLE > 1) await send("Emulation.setCPUThrottlingRate", { rate: +process.env.THROTTLE });
if (IMG_DELAY) await send("Fetch.enable", { patterns: [{ urlPattern: "*", resourceType: "Image" }] });
await send("Page.navigate", { url: `${BASE}/?skipboot=1#/s/${SID}` });
await sleep(4000);
await js("document.body.click()");
// First-run prompts (SORT YOUR FOLDERS, …) sit over the chat and take the wheel.
await js(`[...document.querySelectorAll('button')].filter((b) => /^(no thanks|later|not now|skip)$/i.test(b.textContent.trim())).forEach((b) => b.click())`);
// The transcript scroller: the .mscroll that holds turn rows.
const ready = await js(`(async () => {
  for (let i = 0; i < 60; i++) {
    const el = [...document.querySelectorAll('.mscroll')].find((e) => e.querySelector('[data-key]'));
    if (el && el.scrollHeight > el.clientHeight * 3) { window.__sc = el; return true; }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
})()`);
if (!ready) { console.error("no long transcript on screen"); await done(2); }
if (process.env.DEBUG) await js("window.__debug = true");
await sleep(2500);   // the landing's own re-aims (App) settle first

// The point the wheel turns at: the scroller's left gutter at mid-height, so it
// lands on the transcript itself, not a table or a diff with its own scroller.
const at = await js(`(() => { const b = window.__sc.getBoundingClientRect();
  return { x: Math.round(b.left + 12), y: Math.round(b.top + b.height / 2), top: b.top, bottom: b.bottom, left: b.left, right: b.right }; })()`);

// Before a step: note scrollTop and a small element near the middle of the view
// (text, not a block that could itself be the thing resizing).
const before = `(() => {
  const sc = window.__sc, b = sc.getBoundingClientRect();
  let a = null;
  // Nearest the middle first, out to 40px from either edge.
  const dys = []; for (let d = 0; d < b.height / 2 - 40; d += 30) dys.push(d, -d);
  for (const dy of dys) {
    for (const x of [0.3, 0.5, 0.15]) {
      const e = document.elementFromPoint(b.left + b.width * x, b.top + b.height / 2 + dy);
      if (e && sc.contains(e) && e !== sc && e.getBoundingClientRect().height < b.height / 3) { a = e; break; }
    }
    if (a) break;
  }
  window.__a = a;
  // Its row too: a re-render can swap the anchor for a twin, and the row's top then
  // stands in for it (rows are keyed by turn, so they stay).
  const row = a && a.closest('[data-key]');
  window.__row = row ? [row.getAttribute('data-key'), row.getBoundingClientRect().top] : null;
  if (window.__debug) { window.__h = new Map(); for (const e of sc.querySelectorAll('*')) window.__h.set(e, e.offsetHeight); }
  return { y: sc.scrollTop, a: a ? a.getBoundingClientRect().top : null, row: window.__row && window.__row[0], max: sc.scrollHeight - sc.clientHeight };
})()`;
const after = `(() => { const sc = window.__sc, a = window.__a;
  let grew;
  if (window.__debug && a && a.isConnected) {
    const at = a.getBoundingClientRect().top; grew = [];
    for (const [e, h] of window.__h) if (e.isConnected && e.offsetHeight !== h && e.getBoundingClientRect().top < at && !e.contains(a)) {
      let p = e.parentElement, outer = true;
      while (p && p !== sc) { if (window.__h.has(p) && p.offsetHeight !== window.__h.get(p) && !p.contains(a)) { outer = false; break; } p = p.parentElement; }
      if (outer) grew.push((e.tagName + '.' + String(e.className).slice(0, 60)) + ' ' + h + '->' + e.offsetHeight + ' cv=' + getComputedStyle(e).contentVisibility + ' img=' + [...e.querySelectorAll('img')].map((i) => i.getAttribute('src').split('/').pop().slice(-24) + ':' + i.getAttribute('height') + ':' + i.complete).join(','));
    }
    const chain = []; for (let p = a; p && p !== sc; p = p.parentElement) chain.push(p.tagName + '.' + String(p.className).slice(0, 30)); 
    grew.push('anchor: ' + chain.slice(0, 8).join(' < '));
  }
  let top = a && a.isConnected ? a.getBoundingClientRect().top : null;
  if (top == null && window.__row) {
    const r = [...sc.querySelectorAll('[data-key]')].find((e) => e.getAttribute('data-key') === window.__row[0]);
    if (r) return { grew, y: sc.scrollTop, a: null, row: window.__row[1] - r.getBoundingClientRect().top, max: sc.scrollHeight - sc.clientHeight };
  }
  return { grew, y: sc.scrollTop, a: top, max: sc.scrollHeight - sc.clientHeight }; })()`;

const steps = [];
for (const pass of (process.env.PASSES || "up,down").split(",")) {
  const dir = pass === "up" ? -1 : 1;
  let still = 0;
  for (let i = 0; i < +(process.env.MAX || 5000) && still < 6; i++) {
    const b = await js(before);
    await send("Input.dispatchMouseEvent", { type: "mouseWheel", x: at.x, y: at.y, deltaX: 0, deltaY: dir * deltaY });
    await sleep(settle);
    const a = await js(after);
    if (process.env.LATE) { await sleep(+process.env.LATE); const l = await js(after); a.late = b.a != null && l.a != null ? Math.round(b.a - l.a) : null; a.lateY = Math.round(l.y - b.y); }
    const moved = a.y - b.y, slid = b.a != null && a.a != null ? b.a - a.a : a.row ?? null;
    // An edge: the step ended at (or was clamped by) the top or the bottom.
    const edge = dir < 0 ? a.y <= deltaY : a.y >= a.max - 1 || b.y + deltaY > b.max - 1;
    still = moved === 0 && slid === 0 ? still + 1 : 0;   // stopped: the end of a pass
    // What you see is the words moving, so that's the measure. scrollTop alone
    // also moves when the list makes up for rows that grew or arrived above you,
    // which is the compensation working, not a jump; it only stands in when the
    // anchor left the DOM (unmounted with its row).
    const off = slid != null ? Math.abs(Math.abs(slid) - deltaY) : Math.abs(Math.abs(moved) - deltaY);
    if (a.grew && Math.abs(Math.abs(slid ?? deltaY) - deltaY) > 1) console.error(JSON.stringify({ i, moved, slid, grew: a.grew.slice(0, 12) }));
    steps.push({ pass, i, ...(a.late !== undefined ? { late: a.late, lateY: a.lateY } : {}), ...(slid == null ? { lost: b.a == null ? 'no anchor' : 'anchor and row gone', row: b.row } : {}), from: Math.round(b.y), moved: Math.round(moved), slid: slid == null ? null : Math.round(slid), edge, jump: !edge && off > 1 });
    if (dir < 0 && a.y <= 0 && i > 2 && moved === 0) still = 99;
  }
}
const jumps = steps.filter((s) => s.jump);
const by = (p) => ({ steps: steps.filter((s) => s.pass === p).length, jumps: jumps.filter((s) => s.pass === p).length });
console.log(JSON.stringify({ deltaY, settle, up: by("up"), down: by("down"), jumps: jumps.length,
  worst: [...jumps].sort((a, b) => Math.abs(b.moved) + Math.abs(b.slid ?? 0) - Math.abs(a.moved) - Math.abs(a.slid ?? 0)).slice(0, 15) }));
if (process.env.DUMP) await fs.writeFile(process.env.DUMP, JSON.stringify(steps));
await done(jumps.length ? 1 : 0);
