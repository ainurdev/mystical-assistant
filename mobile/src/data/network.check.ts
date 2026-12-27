import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createNetwork, type NetworkWord } from "./network";

const WIFI = { type: "WIFI", isConnected: true }, CELL = { type: "CELLULAR", isConnected: true }, NONE = { type: "NONE", isConnected: false }, ODD = { type: "UNKNOWN", isConnected: false };
/** What each word in turn says, taken right after it. */
const told = (...words: NetworkWord[]) => { const n = createNetwork(); return words.map((w) => { n.saw(w); return n.take(); }); };

test("another network is one after none, or another kind, and nothing else", () => {
  assert.deepEqual(told(WIFI), [false], "the first word");
  assert.deepEqual(told(NONE, WIFI), [false, true], "started without a network, and then there is one");
  assert.deepEqual(told(WIFI, NONE, WIFI), [false, false, true], "gone, and back");
  assert.deepEqual(told(WIFI, CELL, WIFI), [false, true, true], "from one kind to another");
  assert.deepEqual(told(WIFI, WIFI, WIFI), [false, false, false], "said again");
  assert.deepEqual(told(ODD, WIFI, ODD, WIFI), [false, false, false, false], "a kind nobody can name is no loss and no return");
  assert.deepEqual(told(WIFI, ODD, CELL), [false, false, true]);
  assert.deepEqual(told({}, WIFI, { type: "WIFI" }, { type: "WIFI", isConnected: false }, WIFI), [false, false, false, false, false], "half a word");
  assert.deepEqual(told({ type: "VPN", isConnected: true }, WIFI), [false, true]);
});

test("it is told once, and not once the network is gone again; the internet isn't asked about", () => {
  const n = createNetwork(); n.saw(WIFI); n.saw(NONE); n.saw(WIFI);
  assert.deepEqual([n.take(), n.take()], [true, false]);
  n.saw(CELL); n.saw(NONE); assert.equal(n.take(), false, "lost while the chats were being put away");
  n.saw({ ...WIFI, isInternetReachable: false } as NetworkWord); assert.equal(n.take(), true);
});

test("the app says it in one place, after its connections were cut, and never for a return to the front", () => {
  const app = readFileSync(new URL("../shell/App.tsx", import.meta.url), "utf8");
  assert.equal(app.match(/refresh\(\{/g)!.length, 1);
  assert.match(app, /async function reconnect\(\): Promise<void> \{\s+await sessions\.suspend\(\);\s+checks\.cut\(\);\s+await node\.disconnect\?\.\(\)\.catch\(\(\) => \{\}\);\s+const moved = network\.take\(\);\s+if \(AppState\.currentState !== "active"\) return;\s+sessions\.resume\(\);\s+void desktops\.refresh\(\{ moved \}\);\s+\}/);
  assert.match(app, /timer = setInterval\(\(\) => void desktops\.refresh\(\), EVERY_MS\);/);
  // What changed behind another app is forgotten, and doesn't wait for some later word.
  assert.match(app, /network\.saw\(\{ type, isConnected \}\);[\s\S]{1,200}?if \(AppState\.currentState !== "active"\) network\.take\(\);[^\n]*\n\s+else if \(moved\) void reconnect\(\);/);
  assert.equal(app.match(/network\.(saw|take)\(/g)!.length, 3);
});
