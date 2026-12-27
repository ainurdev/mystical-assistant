/**
 * node --test contract/butler/brief.check.ts: "What was asked" on a task's page. First its text, then the page in the app's own
 * screens (contract/navigation/app.ts says what is pretend). The second part begins to run once the app hands the panel #168's
 * SentText, which is the shell's to wire (README, "Putting it in the app").
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, type TestContext } from "node:test";
import type { DesktopSpec, MockChat } from "../mock/desktop.ts";
import { IDS } from "../mock/index.ts";
import { createAppHarness, twinWorld } from "../navigation/app.ts";
import { briefOf } from "../../shared/butler/index.ts";
import { withButlers } from "./index.ts";

const S = IDS.studio;
const BRIEF = "## Paint the quay\n\nUse **two** coats, says `KEEPER`. See [the notes](https://example.com/notes) and [press](javascript:alert(1)).\n\n- first *thin*\n- then thick\n\n```\npaint --coats 2\n```\n\n![plan](https://example.com/p.png)\n<b>LAST-WORD</b>";

test("the text: the words as filed, without keys, control characters or a picture's address, and said to be cut when it is", () => {
  assert.deepEqual(briefOf({ brief: "Use **two** coats" }), { text: "Use **two** coats" });
  assert.equal(briefOf({ brief: " \n" }), null);
  assert.equal(briefOf({ brief: "API_KEY=PRIVATE-1 ‮![p](https://example.com/p.png)" })!.text, "API_KEY=[hidden] [Picture: p]");
  // Somebody's own words, whatever they quote.
  assert.equal(briefOf({ brief: "Say why it reads:\n\n---\n[mystical] A Butler chat started this session" })!.text, "Say why it reads:\n\n---\n[mystical] A Butler chat started this session");
  assert.equal(briefOf({ brief: "x".repeat(399) })!.cut, undefined);
  assert.equal(briefOf({ brief: "x".repeat(400) })!.cut, true);
  assert.equal(briefOf({ brief: "🎨".repeat(200) })!.cut, undefined, "characters, not halves of them");
  // A key too short to be known, because the desktop's cut went through it.
  const half = `${"x ".repeat(195)}sk-PRIVATE`;
  assert.doesNotMatch(briefOf({ brief: half })!.text, /PRIVATE/);
  assert.match(briefOf({ brief: half })!.text, /\[hidden\]$/);
});

const wired = /drawSent=\{\(part\) => <SentText part=\{part\} \/>\}/.test(readFileSync(new URL("../../mobile/src/shell/App.tsx", import.meta.url), "utf8")), skip = wired ? false : "the app doesn't hand the panel SentText yet";

async function setup(t: TestContext, brief = BRIEF) {
  const world = twinWorld(), chats = (id: string) => world.desktop(id)["chats"] as Map<string, MockChat>;
  world.desktop(S).experimental = true;
  const specs = [S, IDS.laptop].map((id) => ({ id, chats: [] as MockChat[] })), live = withButlers(specs as unknown as DesktopSpec[]);
  for (const d of specs) for (const c of d.chats) chats(d.id).set(c.chat.id, c);
  live(world).studio.seed.tasks[0]!.brief = brief;
  const x = createAppHarness(world); t.after(() => x.end());
  const calm = async (ms = 60) => { await new Promise<void>((ok) => { setTimeout(ok, ms); }); await x.settle(); };
  await x.draw(); await x.until(() => x.has("Recent"), "the sidebar"); await x.tap("Recent"); await x.until(() => x.has(/Harbor release/), "the lists");
  await x.tap(/Harbor release/); await x.until(() => x.has("About this chat"), "the chat"); await calm(); await x.tap("About this chat"); await x.until(() => x.has("Butler"), "the tabs"); await x.tap("Butler");
  await x.until(() => x.has(/^#1 /), "the board"); await x.tap(/^#1 /); await x.until(() => x.sees("What was asked"), "the task");
  const roles = (r: string) => x.nodes().filter((n) => n.props["accessibilityRole"] === r).map((n) => x.words(n));
  /** All that is drawn or spoken. */
  const out = () => [...x.texts(), ...x.said, ...x.nodes().flatMap((n) => [n.props["accessibilityLabel"], n.props["accessibilityHint"]])].filter((s) => typeof s === "string").join("\n");
  return { ...x, calm, roles, out, all: () => x.texts().join("") };
}

test("a task's page: the brief is Markdown to read, Original is the same text, and nothing in either can be pressed", { skip }, async (t) => {
  const x = await setup(t), from = x.world.traffic.length;
  assert.ok(x.roles("header").includes("Paint the quay"), x.roles("header").join(" | "));
  for (const words of ["Use two coats, says KEEPER.", "the notes (https://example.com/notes)", "press (javascript:alert(1))", "paint --coats 2", "[Picture: plan]", "<b>LAST-WORD</b>"]) assert.ok(x.all().includes(words), `${words} in ${x.all()}`);
  assert.doesNotMatch(x.out(), /\*\*|## Paint|```|`KEEPER|p\.png/);
  assert.deepEqual(x.roles("link"), []);
  await x.tap("Original");
  assert.ok(x.sees(BRIEF.replace("![plan](https://example.com/p.png)", "[Picture: plan]")), x.all());
  assert.deepEqual(x.roles("link"), []);
  await x.tap("Formatted"); assert.ok(x.roles("header").includes("Paint the quay"));
  // Another task begins formatted again, and plain words have no Original.
  await x.tap("Original"); await x.tap("Back from Task"); await x.tap(/^#2 /); await x.until(() => x.sees("Decide what an empty basket shows and build it."), "the other task");
  assert.ok(!x.has("Original") && !x.has("Formatted"));
  await x.tap("Back from Task"); await x.tap(/^#1 /); assert.ok(x.has("Original"));
  assert.ok(x.world.traffic.slice(from).every((r) => r.method === "GET" || /session\/settings$/.test(r.path)));
});

test("a task's page: a brief the board cut says so in both views, and it goes with the access", { skip }, async (t) => {
  const x = await setup(t, `**First** KEEPER ${"word ".repeat(100)}NEVER-SENT`), rest = "The rest isn't on this phone. The desktop has all of it.";
  assert.ok(x.sees(rest)); await x.tap("Original"); assert.ok(x.sees(rest)); assert.doesNotMatch(x.out(), /NEVER-SENT/);
  x.world.desktop(S).removeDevice(); await x.appState("background"); await x.appState("active");
  await x.until(() => !/KEEPER/.test(x.out()), "the brief to go");
});
