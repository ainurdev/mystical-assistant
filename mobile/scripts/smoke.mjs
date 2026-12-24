// Taps through the sample chats on the running emulator, finding things by testID or visible
// text. Needs `android.sh install debug` with Metro serving the fixture. Screenshots go to
// the folder given as the first argument, if any.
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

/** Every node on screen: its testID, text and middle point. */
function screen() {
  const xml = adb("exec-out", "uiautomator", "dump", "/dev/tty").toString();
  return [...xml.matchAll(/<node ([^>]*)/g)].map(([, a]) => {
    const get = (k) => a.match(new RegExp(`(?:^| )${k}="([^"]*)"`))?.[1] ?? "";
    const [x1, y1, x2, y2] = get("bounds").match(/\d+/g)?.map(Number) ?? [0, 0, 0, 0];
    return { id: get("resource-id"), text: get("text"), x: (x1 + x2) >> 1, y: (y1 + y2) >> 1 };
  });
}
function find(what, ok) {
  for (const end = Date.now() + 20_000; Date.now() < end;) {
    const hit = screen().find(ok);
    if (hit) return hit;
  }
  throw new Error(`not on screen after 20 s: ${what}`);
}
const byId = (id) => find(id, (e) => e.id === id);
const tap = ({ x, y }) => adb("shell", "input", "tap", `${x}`, `${y}`);
const titled = (text) => find(`chat titled "${text}"`, (e) => e.id === "chat-title" && e.text === text);
const step = (name) => console.log(`ok ${name}`);

byId("fixture-banner");
byId("chat-list");
shot("list");
step("the list is up and says it is sample data");

tap(byId("chat-n1-c1"));
titled("Fix the flaky checkout test");
shot("chat");
step("a tap opens the chat");

tap(byId("chat-back"));
byId("chat-list");
step("its Back button returns to the list");

tap(byId("chat-n2-c1"));
titled("Speed up the image build");
step("the same chat id on another desktop opens that desktop's chat");

adb("shell", "input", "keyevent", "BACK");
byId("chat-list");
step("the system back returns to the list");

adb("shell", "input", "swipe", "540", "1900", "540", "500", "600");
let last = -1; // wait until the list has stopped: the row is at the same height twice
const before = find("a scrolled list at rest", (e) => {
  if (e.id !== "chat-n2-old-9") return false;
  const still = e.y === last;
  last = e.y;
  return still;
});
shot("scrolled");
tap(before);
titled("Tidy the release notes (9)");
adb("shell", "input", "keyevent", "BACK");
const after = byId("chat-n2-old-9");
if (Math.abs(after.y - before.y) > 2) throw new Error(`the list moved from ${before.y} to ${after.y} while a chat was open`);
step("the list keeps its scroll place under an open chat");
