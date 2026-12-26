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
  for (let i = 0; i < 24; i++) {
    const there = screen(), hit = there.find((e) => what.test(e.says) || what.test(e.id));
    if (hit) return hit;
    if (there.some((e) => /^Show: /.test(e.says))) { tap(/^Show: /); continue; } // a long lane starts folded
    adb("shell", "input", "swipe", "540", "1900", "540", "900", "300");
    pause(400);
  }
  throw new Error(`not found by scrolling: ${what}`);
}
const back = () => adb("shell", "input", "keyevent", "BACK");
/** Puts the keyboard away, when it is up: otherwise Back would leave the page. */
const hideKeyboard = () => { pause(600); if (/mInputShown=true/.test(adb("shell", "dumpsys", "input_method").toString())) back(); };
/**
 * Word by word. React Native's debug builds, and so the mock, reload at two R keys within 200 ms when a Modal has the field: they ask the
 * screen under it what has focus (ReactDelegate.shouldShowDevMenuOrReload). adb types that fast. A release build has no such keys.
 */
const type = (text) => { for (const word of text.split(/(?<= )/)) { adb("shell", "input", "text", word.replaceAll(" ", "%s")); pause(300); } pause(200); };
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
/** The tabs beside a chat are a strip wider than the screen: it goes to the end, then back. */
const TABS = /^(Session|Files|Terminals|Git|Project|Work|Rivendell|Docs|Lessons|Agents|Board|Dev servers|Computer|Usage|Automations|Designs|Views|Map|Browser)$/;
function tab(name) {
  for (let i = 0; i < 12; i++) {
    const there = screen().filter((e) => e.taps && TABS.test(e.says)), it = there.find((e) => e.says === name);
    if (it && it.x > 60 && it.x < 1020) return tap(new RegExp(`^${name}$`));
    if (there.length) adb("shell", "input", "swipe", i % 6 < 3 ? "850" : "250", `${there[0].y}`, i % 6 < 3 ? "250" : "850", `${there[0].y}`, "300");
    pause(800);
  }
  throw new Error(`no tab: ${name}`);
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
tab("Files");
see(/^Worktree, on fix\/rounding$/);
tab("Git");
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
tab("Terminals");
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
hideKeyboard();
tap(/^End .*, asks first$/);
tap(/^End terminal$/);
tap(/^OK$/);
see(/^Terminals on Studio$/);
must(!covered().includes(true), "the cover stays after the terminal was left");
step("a terminal opens in the chat's worktree, a protected line is covered and leaves nothing behind, and End ends it");

tab("Dev servers");
see(/^What runs now isn't known here$/);
shot("dev-servers");
tab("Computer");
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
reach(/^Check weather$/);
must(!screen().some((e) => /Mocktown/.test(e.says)), "the weather is shown before a person asked for it");
tap(/^Check weather$/);
reach(/Mocktown, Made-up Region/);
shot("weather");
back();
tap(/^Check the app/);
see(/^Opening this page sends nothing\./);
see(/^Studio, Works$/);
shot("checks");
reach(/^Look at the summary$/);
tap(/^Look at the summary$/);
see(/^Check before you share$/); see(/^Desktop 1, status: /);
must(!screen().some((e) => /^Desktop \d, .*(Studio|Laptop)/.test(e.says)), "a desktop's name is in the text to share");
shot("support-summary");
back();
see(/^Check the app$/);
back();
see(/^Check the app/);
back();
step("dev servers and computer use say what they know, a load and the weather are read on a tap, the app checks itself, and its summary is read before it is shared");

tap(/^All desktops$/);
tap(/^Notifications/);
see(/^Mark 6 as read…$/);
shot("bell");
reach(/^Quiet hours$/);
tap(/^Quiet hours$/);
tap(/^Quiet hours, Off/);
see(/^Change Quiet hours\?$/); see(/Studio \(5d10aa\)$/);
shot("quiet-hours-review");
tap(/^Change it on Studio$/);
see(/^Changed on Studio$/);
tap(/^Done$/);
see(/^Quiet hours, On/);
back();
see(/^Preferences$/); // one page at a time: a press during a slide is lost
back();
see(/^Paired desktops$/);
pause(600);
back();
see(/^New chat$/);
step("the bell marks nothing by being read, and leads to the one place that changes a desktop's quiet hours, once, after a review");

find("early apples", /^Press the early apples, /);
tap(/^Usage limit: the desktop asks what to do\. /);
tap(/^Review waiting for the reset$/);
see(/^Wait for the reset$/); see(/It was there just now\./);
shot("limit-review");
tap(/^Cancel$/);
see(/^Review keeping it stopped$/);
back();
tap(/^About this chat$/);
tap(/^May agents commit and push\?/);
see(/^Agents and Git in this chat$/); see(/^What holds now: Ask each time/);
back();
tap(/^When does this chat compact\?/);
see(/^When this chat compacts$/); see(/^Set now: Not set/);
shot("compact");
back();
tab("Automations");
see(/^New automation$/); see(/an automation doesn't: it runs in its project's main checkout/i);
reach(/^Morning look/);
shot("automations");
for (let i = 0; i < 4 && !screen().some((e) => /^What it sends$/.test(e.says)); i++) { adb("shell", "input", "swipe", "540", "900", "540", "1900", "300"); pause(400); }
tap(/^What it sends$/);
see(/^Quiet hours: on, 22:30 to 07:30/);
tab("Usage");
see(/^This chat at a usage limit/); see(/^Read limits from Studio$/);
shot("usage");
back();
see(/^Message to Studio$|^Reply$/);
home();
tap(/^Clear search$/);
step("a limit's review sends nothing by itself, and the Git level, the compact point, the automations and the usage of a chat are its own desktop's");

find("early apples", /^Press the early apples, /);
tap(/^Usage limit: the desktop asks what to do\. /);
reach(/^Providers and accounts, /);
tap(/^Providers and accounts, /);
see(/^Read its accounts\?$/); see(/^Read the accounts of Studio$/);
must(!screen().some((e) => /\(login \d\)/.test(e.says)), "accounts are shown before a person asked for them");
shot("providers-ask");
tap(/^Read the accounts of Studio$/);
see(/^work \(login 2\), Used for reviews, Signed in$/);
tap(/^work \(login 2\), /);
tap(/^Review turning it off$/);
see(/^Turn off work \(login 2\)\?$/); see(/^Waiting prompts can go to another account\./);
shot("providers-review");
back();
see(/^Review turning it off$/);
back();
see(/^work \(login 2\), /);
back();
see(/^About this chat$/);
pause(600); // a press during a slide is lost
home();
tap(/^Clear search$/);
step("a limit leads to its desktop's logins, which are read only when asked for, and a review of turning one off sends nothing");

find("basket rules", /^Split the basket rules, /);
tap(/^About this chat$/);
tab("Work");
see(/^Build, step 3 of 8: Split into parts, waits$/); see(/^Go to another step$/);
shot("work");
reach(/^Ask for a command$/);
tap(/^Ask for a command$/);
tap(/^What do you want to do, in a few words\?$/);
type("Add a filter for authors");
hideKeyboard();
tap(/^Look before you ask$/);
see(/^Send these words\?$/);
tap(/^Ask Studio$/);
see(/^A command that may fit$/); see(/grill-with-docs/);
shot("command");
back();
back();
see(/^Build, step 3 of 8: Split into parts, waits$/);
tab("Rivendell");
see(/^See which project this is about$/); see(/^Nothing has been asked yet\./);
tab("Agents");
see(/^Docs waits for your answer, /); see(/^Tests, .*Helper, writes in its own copy$/);
reach(/^Find every use of applyDiscount, Working\./);
shot("agents");
back();
see(/^Message to Studio$|^Reply$/);
home();
tap(/^Clear search$/);
step("a chat's flow and its agents are shown, a command is suggested for words that were reviewed, and of Rivendell nothing is asked by opening its tab");

find("basket rules", /^Split the basket rules, /);
tap(/^About this chat$/);
tab("Designs");
tap(/^Checkout ideas, /);
see(/^Your basket$/); see(/^Send feedback$/);
shot("board");
reach(/^Critique\b/);
tap(/^Critique\b/);
tap(/^Review before asking$/);
see(/^Ask, may start a paid run$/);
shot("critique-review");
tap(/^Cancel$/);
see(/^Review before asking$/);
back();
see(/^Send feedback$/);
back();
see(/^Odd pages, /);
tab("Map");
tap(/^Open the map$/);
see(/^Close the map$/); see(/^Tax/);
shot("map");
back();
tab("Browser");
see(/^Look at the tabs$/);
must(!screen().some((e) => /Pretend shop/.test(e.says)), "the browser's tabs are shown before a person asked for them");
tap(/^Look at the tabs$/); see(/^Look again$/);
back();
tap(/^Actions and models$/);
see(/^Next steps\. /); see(/^Files of this project\. /);
shot("palette");
back();
see(/^Message to Studio$/);
home();
tap(/^Clear search$/);
step("a design board and the code map of a chat's own checkout open, its browser's tabs are only asked for on a press, and the actions name where they lead");

find("Close the month", /^Close the month, /);
reach(/^How the total is rounded\. Code change, /);
shot("view");
home();
tap(/^Clear search$/);
step("an answer's charts, boards and code changes are drawn in the chat");

adb("shell", "am", "start", "-W", "-a", "android.intent.action.VIEW", "-d", "'mystical://session/ccccccccccccccccccccccccccccccc2'", "com.ainurdev.mystical");
see(/^Open a chat from a link\?$/);
tap(/^Studio$/);
see(/^This phone's list of Studio has that chat\.$/); see(/^Open on Studio$/);
shot("link");
tap(/^Don't open$/);
see(/^New chat$/);
pause(1200); // links are refused for a moment, and a press during a slide is lost
step("a link to a chat asks which desktop and whether to open it, and opens nothing by itself");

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
const providers = reach(/^mock-provider-reads$/).text;
if (!/: 0$/.test(providers)) throw new Error(`a look at usage made Studio ask a provider: ${providers}`);
const browsers = reach(/^mock-browser-reads$/).text;
if (!/^Studio state of …ccc1$/.test(browsers)) throw new Error(`expected one read of one chat's shared browser, from its one press; got: ${browsers}`);
const writes = reach(/^mock-writes$/).text;
if (!/^Studio terminals\nStudio terminals\/[^/\n]+\/close\nStudio notices\nStudio route\nStudio git\/worktree\nStudio sessions\nStudio run$/.test(writes)) throw new Error(`expected one terminal and its end, one change of quiet hours, one worktree, one chat and one message, for Studio; got: ${writes}`);
shot("writes");
back();
step("one terminal, one change of a setting, one question for a command, one worktree, one chat and one message left the phone, for the right desktop, and each opened file was read once");
