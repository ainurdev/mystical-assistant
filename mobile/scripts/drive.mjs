// What a script needs to drive the app on the running emulator, finding things by what a screen
// reader is told. The first argument of the script is the folder for its screenshots, if any.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("android.sh", import.meta.url));
export const adb = (...args) => execFileSync(script, ["adb", ...args], { maxBuffer: 1 << 26 });
const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });
let n = 0;
export const shot = (name) => shots && writeFileSync(join(shots, `${String(++n).padStart(2, "0")}-${name}.png`), adb("exec-out", "screencap", "-p"));
export const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Everything a screen reader could reach. --compressed leaves out layers the app hides from it. */
export function screen() {
  const xml = adb("exec-out", "uiautomator", "dump", "--compressed", "/dev/tty").toString();
  return [...xml.matchAll(/<node ([^>]*)/g)].map(([, a]) => {
    // Words with a double quote in them come between single ones.
    const get = (k) => { const m = a.match(new RegExp(`(?:^| )${k}=(?:"([^"]*)"|'([^']*)')`)); return (m?.[1] ?? m?.[2] ?? "").replaceAll("&#10;", "\n").replaceAll("&quot;", '"'); };
    const [x1, y1, x2, y2] = get("bounds").match(/-?\d+/g)?.map(Number) ?? [0, 0, 0, 0];
    return { id: get("resource-id"), says: get("content-desc") || get("text"), text: get("text"), x: (x1 + x2) >> 1, y: (y1 + y2) >> 1, box: [x1, y1, x2, y2], taps: get("clickable") === "true" };
  });
}
export function see(what, taps = false) {
  let end = Date.now() + 20_000, waited = false;
  while (Date.now() < end) {
    const there = screen(), hit = there.find((e) => (!taps || e.taps) && (what.test(e.says) || what.test(e.text)));
    if (hit) return hit;
    // The emulator's own network goes away for up to 40 s at times. Said, so that a case never passes for one that had none of it.
    if (!waited && there.some((e) => /Can't reach/.test(e.says))) { waited = true; end = Date.now() + 90_000; console.log(`     waited for the desktop to be reachable, before ${what}`); }
  }
  throw new Error(`not on screen after 20 s: ${what}`);
}
/** Taps it once it lies still: a sheet slides in. */
export function tap(what) {
  let at = see(what, true);
  for (let next; (next = see(what, true)).y !== at.y || next.x !== at.x;) at = next;
  adb("shell", "input", "tap", `${at.x}`, `${at.y}`);
}
/** A row that stands still at the bottom. At the largest text it is a quarter of the screen, and a finger that starts on it moves nothing. */
const STILL = /^Stop being a Butler(?!\?)/;
/** A finger up the screen, whatever its size: the same share of it as on the phone's. */
export function scroll(there = screen()) {
  const [w, h] = adb("shell", "wm", "size").toString().match(/\d+x\d+/g).at(-1).split("x").map(Number);
  const from = Math.min(Math.round(h * 0.79), (there.find((e) => e.taps && STILL.test(e.says))?.box[1] ?? h) - 40);
  adb("shell", "input", "swipe", `${w >> 1}`, `${from}`, `${w >> 1}`, `${Math.round(h * 0.375)}`, "300");
}
/** Scrolls down until it is there: a list, or at large text a sheet, is longer than the screen. */
export function reach(what) {
  for (let i = 0; i < 24; i++) {
    const there = screen(), hit = there.find((e) => what.test(e.says) || what.test(e.id));
    if (hit) return hit;
    if (there.some((e) => /^Show: /.test(e.says))) { tap(/^Show: /); continue; } // a long lane starts folded
    scroll(there);
    pause(400);
  }
  throw new Error(`not found by scrolling: ${what}`);
}
/** The tabs beside a chat are a strip wider than the screen: it goes to the end, then back. */
const TABS = /^(Butler|Session|Files|Terminals|Git|Project|Work|Rivendell|Docs|Lessons|Agents|Board|Dev servers|Computer|Usage|Automations|Designs|Views|Map|Browser)$/;
export function tab(name) {
  for (let i = 0; i < 12; i++) {
    const there = screen().filter((e) => e.taps && TABS.test(e.says)), it = there.find((e) => e.says === name);
    if (it && it.x > 60 && it.x < 1020) return tap(new RegExp(`^${name}$`));
    if (there.length) adb("shell", "input", "swipe", i % 6 < 3 ? "850" : "250", `${there[0].y}`, i % 6 < 3 ? "250" : "850", `${there[0].y}`, "300");
    pause(800);
  }
  throw new Error(`no tab: ${name}`);
}
export const back = () => adb("shell", "input", "keyevent", "BACK");
/** Puts the keyboard away, when it is up: otherwise Back would leave the page. */
export const hideKeyboard = () => { pause(600); if (/mInputShown=true/.test(adb("shell", "dumpsys", "input_method").toString())) back(); };
/**
 * Word by word. React Native's debug builds, and so the mock, reload at two R keys within 200 ms when a Modal has the field: they ask the
 * screen under it what has focus (ReactDelegate.shouldShowDevMenuOrReload). adb types that fast. A release build has no such keys.
 */
export const type = (text) => { for (const word of text.split(/(?<= )/)) { adb("shell", "input", "text", word.replaceAll(" ", "%s")); pause(300); } pause(200); };
/** Whether each window of the app is kept out of screenshots. A Modal has one of its own. */
export function covered() {
  const is = [];
  let ours = false;
  for (const line of adb("shell", "dumpsys", "window", "windows").toString().split("\n")) {
    if (/Window #/.test(line)) ours = line.includes("com.ainurdev.mystical/");
    else if (ours && /^ *fl=/.test(line)) is.push(/ SECURE/.test(line));
  }
  return is;
}
export const must = (yes, what) => { if (!yes) throw new Error(what); };
export const step = (name) => console.log(`ok ${name}`);
