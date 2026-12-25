// Drives the app on the running emulator over the sample desktops, finding things by what a
// screen reader is told. Needs `android.sh install mock`, freshly started: it counts what has
// left the phone. Screenshots go to the folder given as the first
// argument, if any.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("android.sh", import.meta.url));
const adb = (...args) => execFileSync(script, ["adb", ...args], { maxBuffer: 1 << 26 });
const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });
let n = 0;
const shot = (name) => shots && writeFileSync(join(shots, `${String(++n).padStart(2, "0")}-${name}.png`), adb("exec-out", "screencap", "-p"));
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Everything a screen reader could reach. --compressed leaves out layers the app hides from it. */
function screen() {
  const xml = adb("exec-out", "uiautomator", "dump", "--compressed", "/dev/tty").toString();
  return [...xml.matchAll(/<node ([^>]*)/g)].map(([, a]) => {
    const get = (k) => (a.match(new RegExp(`(?:^| )${k}="([^"]*)"`))?.[1] ?? "").replaceAll("&#10;", "\n");
    const [x1, y1, x2, y2] = get("bounds").match(/-?\d+/g)?.map(Number) ?? [0, 0, 0, 0];
    return { id: get("resource-id"), says: get("content-desc") || get("text"), text: get("text"), x: (x1 + x2) >> 1, y: (y1 + y2) >> 1, taps: get("clickable") === "true" };
  });
}
function see(what, taps = false) {
  for (const end = Date.now() + 20_000; Date.now() < end;) {
    const hit = screen().find((e) => (!taps || e.taps) && (what.test(e.says) || what.test(e.text)));
    if (hit) return hit;
  }
  throw new Error(`not on screen after 20 s: ${what}`);
}
/** Taps it once it lies still: a sheet slides in. */
function tap(what) {
  let at = see(what, true);
  for (let next; (next = see(what, true)).y !== at.y || next.x !== at.x;) at = next;
  adb("shell", "input", "tap", `${at.x}`, `${at.y}`);
}
/** Scrolls down until it is there: a list, or at large text a sheet, is longer than the screen. */
function reach(what) {
  for (let i = 0; i < 12; i++) {
    const there = screen(), hit = there.find((e) => what.test(e.says) || what.test(e.id));
    if (hit) return hit;
    if (there.some((e) => /^Show: /.test(e.says))) { tap(/^Show: /); continue; } // a long lane starts folded
    adb("shell", "input", "swipe", "540", "1900", "540", "900", "300");
    pause(400);
  }
  throw new Error(`not found by scrolling: ${what}`);
}
const back = () => adb("shell", "input", "keyevent", "BACK");
const type = (text) => { adb("shell", "input", "text", text.replaceAll(" ", "%s")); pause(500); };
/** Whether each window of the app is kept out of screenshots. A Modal has one of its own. */
function covered() {
  const is = [];
  let ours = false;
  for (const line of adb("shell", "dumpsys", "window", "windows").toString().split("\n")) {
    if (/Window #/.test(line)) ours = line.includes("com.ainurdev.mystical/");
    else if (ours && /^ *fl=/.test(line)) is.push(/ SECURE/.test(line));
  }
  return is;
}
const must = (yes, what) => { if (!yes) throw new Error(what); };
const step = (name) => console.log(`ok ${name}`);

tap(/^All desktops$/);
see(/^Studio$/); see(/^Laptop$/);
shot("home");
step("home lists the paired desktops");

for (const [desktop, chat] of [["Studio", /^Split the basket rules, /], ["Laptop", /^Try the new checkout, /]]) {
  tap(new RegExp(`^${desktop}$`));
  tap(/^Workspace: /);
  tap(desktop === "Studio" ? /^Client work, on Studio/ : /^Default, on Laptop/); // whichever it was left in
  reach(chat); // the sample desktops have more chats than one screen shows
  tap(chat);
  see(/^Back to the sidebar(, |$)/); see(desktop === "Studio" ? /^Message to Studio$/ : /^Read only\. /);
  shot(`chat-${desktop.toLowerCase()}`);
  if (desktop === "Studio") back(); else tap(/^Back to the sidebar(, |$)/);
  see(/^New chat$/);
}
step("a chat opens on each of two desktops, and both ways back work");

/** From home, through the search over every desktop. */
function find(words, chat) {
  tap(/^All desktops$/);
  if (screen().some((e) => /^Clear search$/.test(e.says))) tap(/^Clear search$/);
  tap(/^Search chats/);
  type(words);
  back(); // the keyboard
  tap(chat);
  see(/^About this chat$/);
}
const home = () => { back(); see(/^New chat$/); };

find("One file", /^One file it named, /);
tap(/^File named here: src\/basket\.ts:12$/);
see(/^Checkout: Main checkout, on main$/); see(/^Nothing of the file has been read yet/);
shot("named-file");
tap(/^Open in Files$/);
see(/^Studio \/ Shop \/ main checkout, on main$/); see(/return round\(sum\);/);
back();
see(/^Message to Studio$/);
home();
step("a file that a finished answer names opens after its checkout was shown, and Back leads to the chat");

find("every way", /^Turns that ended every way, /);
see(/^Usage limit reached\. /);
if (screen().some((e) => /PRIVATE/.test(e.says))) throw new Error("an error's own words are on the screen");
shot("turn-ends");
home();
step("a turn that failed says why, without the error's own words");

find("basket on a real", /^Check the basket on a real screen, /);
see(/^Device runs of this chat: /);
tap(/^About this chat$/);
tap(/^Files$/);
see(/^Worktree, on fix\/rounding$/);
tap(/^Git$/);
see(/^A worktree of Shop, on Studio$/);
tap(/^src\/basket\.ts, changed/);
reach(/^Open file$/);
tap(/^Open file$/);
see(/^Studio \/ Shop \/ fix\/rounding$/); see(/^read at|read at /);
shot("git-file");
back();
see(/^A worktree of Shop, on Studio$/);
back();
see(/^Message to Studio$/);
home();
tap(/^Clear search$/);
step("Files and Git stay in the chat's own worktree, and a file Git names leads back to Git");

find("basket on a real", /^Check the basket on a real screen, /);
tap(/^About this chat$/);
tap(/^Terminals$/);
see(/^\/home\/you\/work\/\.worktrees\/shop\/fix-rounding$/);
tap(/^New terminal in this worktree$/);
tap(/^Line for zsh/);
type("ask");
tap(/^Send$/);
see(/make one up/);
must(covered().length === 2 && !covered().includes(true), "a terminal is covered before a protected line was asked for");
tap(/^Line: write it here, then send it\. Change$/);
tap(/^Protected: one line as dots/);
see(/^Goes to sudo on Studio, in /);
must(covered().length === 2 && !covered().includes(false), `the protected line can be pictured: ${covered()}`);
tap(/^Protected line/);
type("madeupwords");
must(!screen().some((e) => /madeup/.test(e.says + e.text)), "the protected line can be read");
tap(/^Send$/);
see(/^Taken, and not shown\.$/);
must(!screen().some((e) => /madeup/.test(e.says + e.text)), "the protected line is still there");
back(); // the keyboard
tap(/^End .*, asks first$/);
tap(/^End terminal$/);
tap(/^OK$/);
see(/^Terminals on Studio$/);
must(!covered().includes(true), "the cover stays after the terminal was left");
step("a terminal opens in the chat's worktree, a protected line is covered and leaves nothing behind, and End ends it");

tap(/^Dev servers$/);
see(/^What runs now isn't known here$/);
shot("dev-servers");
tap(/^Computer$/);
see(/^Another chat is driving Studio$/);
shot("computer");
back();
see(/^Message to Studio$/);
home();
tap(/^Clear search$/);
tap(/^Settings$/);
tap(/^Studio\. /);
see(/^Not checked yet\./);
tap(/^Check load$/);
see(/^Processor\. 42% in use/);
shot("load");
back();
tap(/^Check the app/);
see(/^Opening this page sends nothing\./);
see(/^Studio, Works$/);
shot("checks");
back();
see(/^This phone$/);
back();
step("dev servers and computer use say what they know, a load is read on a tap, and the app checks itself");

tap(/^New chat$/);
tap(/^Studio, /);
reach(/^Message$/);
tap(/^Message$/);
type("Say hello");
back(); // the keyboard
tap(/^Start on Studio$/);
see(/^Send this to Studio\?$/); see(/Permissions: /);
shot("before-sending");
tap(/^don't send$/i);
see(/Your message isn't sent yet\./); see(/^Say hello$/);
step("the first message waits for a yes to the desktop and its mode, and a no opens the chat with the draft");

tap(/^Send to Studio$/);
see(/^You said: Say hello$/);
back();
tap(/^Settings$/);
const reads = reach(/^Contents of files asked for: /).says;
if (!/: 2$/.test(reads)) throw new Error(`expected two files to be read, once each; got: ${reads}`);
const looks = reach(/^mock-looks$/).text;
if (!/^Loads 1, .*terminals attached 1, dev servers 0$/.test(looks)) throw new Error(`expected one load, one terminal and nothing of dev servers; got: ${looks}`);
const writes = reach(/^mock-writes$/).text;
if (!/^Studio terminals\nStudio terminals\/[^/\n]+\/close\nStudio git\/worktree\nStudio sessions\nStudio run$/.test(writes)) throw new Error(`expected one terminal and its end, one worktree, one chat and one message, for Studio; got: ${writes}`);
shot("writes");
back();
step("one terminal, one worktree, one chat and one message left the phone, for the right desktop, and each opened file was read once");
