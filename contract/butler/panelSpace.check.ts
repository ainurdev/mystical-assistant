/**
 * node --test contract/butler/panelSpace.check.ts: what of the Butler tab gives way when there is no room for all of it, in the app's own
 * screens. Only how it is built: nothing here has a size, so what is really in sight at the largest text is for an emulator.
 */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { IDS } from "../mock/index.ts";
import { openBoard } from "./screens.ts";

/** As long as a reason is shown: 400 characters at most (retro.ts, plainLine). */
const LONG = `Not sent: ${"the invented harbor folder is on another branch now, and nobody has said why. ".repeat(4)}That is all.`;
const WAYS = ["lan", "tailscale", "cloudflare"] as const, ROLE = /^Stop being a Butler/;
type Harness = Awaited<ReturnType<typeof openBoard>>;
type Node = ReturnType<Harness["nodes"]>[number];
const styleOf = (n: Node, of = "style"): Record<string, unknown> => Object.assign({}, ...[n.props[of]].flat(9).filter(Boolean) as object[]);

async function setup(t: TestContext) {
  const x = await openBoard(t), React = x.React as unknown as { useState(f: () => number): [number]; createElement(k: unknown, p: object): unknown }, plain = x.reactNative["ScrollView"];
  // Each scroller gets a number when it is mounted: with another one, its place is lost.
  let n = 0;
  x.reactNative["ScrollView"] = (p: object) => React.createElement(plain, { ...p, mount: React.useState(() => ++n)[0] });
  const all = (k: Node): Node[] => [k, ...k.kids.flatMap(all)], at = (id: string) => x.nodes().find((k) => k.props["testID"] === id), need = (id: string) => at(id) ?? assert.fail(`no ${id}`);
  const inside = (k: Node, what: Node) => all(k).includes(what), labelled = (label: string | RegExp) => x.nodes().filter((k) => typeof k.props["onPress"] === "function" && (typeof label === "string" ? k.props["accessibilityLabel"] === label : label.test(String(k.props["accessibilityLabel"]))));
  const wait = async (ok: () => boolean, what: string) => { for (let i = 0; i < 40 && !ok(); i++) await x.calm(300); assert.ok(ok(), what); };
  await x.until(() => x.has(/^Retro/), "the board");
  return { ...x, all, at, need, inside, labelled, wait,
    /** A strip shows its text whole, in a scroller of its own that shrinks before the list does. */
    strip(id: string, text: string | RegExp) {
      const k = need(id), scroller = all(k).find((s) => s.type === "ScrollView") ?? assert.fail(`${id} can't scroll`);
      assert.ok(Number(styleOf(k)["flexShrink"]) > 0, `${id} gives way`); assert.equal(styleOf(k)["overflow"], "hidden"); assert.equal(scroller.props["persistentScrollbar"], true);
      const words = all(scroller).filter((s) => s.type === "RCTText"), hit = words.find((s) => (typeof text === "string" ? x.words(s).includes(text) : text.test(x.words(s)))) ?? assert.fail(`${id}: ${words.map(x.words).join(" | ")}`);
      assert.equal(hit.props["numberOfLines"], undefined); assert.notEqual(hit.props["allowFontScaling"], false);
      return { node: k, scroller, mount: scroller.props["mount"] };
    },
    list() { const k = need("butler-list"); assert.equal(k.type, "ScrollView"); assert.deepEqual([styleOf(k)["flex"], styleOf(k)["minHeight"]], [1, "40%"], "the list keeps its part"); return k; } };
}
/** A long notice, by the desktop's own reason for not sending a Retro. */
async function longNotice(x: Awaited<ReturnType<typeof setup>>) {
  Object.assign(x.studio.seed.retro.items[0]!, { state: "answered", picks: [0] });
  x.studio.delivery = { state: "failed", why: LONG };
  await x.tap(/^Retro/); await x.until(() => x.has("Send to the Butler"), "the Retro");
  await x.tap("Send to the Butler"); await x.calm(1200); await x.tap("Send it"); await x.until(() => !!x.at("butler-notice"), "the notice"); await x.calm(200);
}

test("with an offline line and a long notice the list keeps its part, both can be read whole, and every button is there once", async (t) => {
  const x = await setup(t);
  assert.ok(x.has(ROLE)); assert.deepEqual([x.at("butler-offline"), x.at("butler-notice")], [undefined, undefined]); x.list();
  await longNotice(x);
  x.strip("butler-notice", LONG.slice(0, 200)); x.strip("butler-notice", "That is all."); x.list();
  await x.tap("Back from Retro");
  const list = x.list().props["mount"], notice = x.strip("butler-notice", "That is all.").mount;
  for (const way of WAYS) x.world.down.add(way);
  await x.wait(() => !!x.at("butler-offline"), "offline");
  const off = x.strip("butler-offline", /This was read/), note = x.strip("butler-notice", "That is all."), role = x.labelled(ROLE), panel = x.need("butler-panel");
  // From top to bottom, side by side in one column: nothing lies over anything.
  assert.deepEqual(panel.kids.map((k) => k.props["testID"]), ["butler-offline", "butler-list", "butler-notice"]);
  for (const k of panel.kids) assert.notEqual(styleOf(k)["position"], "absolute");
  assert.ok(Number(styleOf(note.node)["flexShrink"]) > Number(styleOf(off.node)["flexShrink"]));
  const again = x.labelled("Try again").filter((k) => x.inside(panel, k)), close = x.labelled("Dismiss this note");
  assert.deepEqual([again.length, close.length, role.length], [1, 1, 1]);
  assert.ok(x.inside(off.scroller, again[0]!)); assert.ok(x.inside(note.node, close[0]!) && !x.inside(note.scroller, close[0]!), "always beside the text"); assert.ok(!x.inside(panel, role[0]!));
  for (const k of x.labelled(/^#\d /)) assert.ok(x.inside(x.list(), k));
  assert.deepEqual([x.list().props["mount"], note.mount], [list, notice], "neither loses its place when the connection goes");
  // Two more rounds of asking, and back.
  await x.calm(4500); assert.deepEqual([x.list().props["mount"], x.strip("butler-offline", /This was read/).mount], [list, off.mount]);
  x.world.down.clear();
  await x.wait(() => !x.at("butler-offline"), "back");
  assert.deepEqual([x.list().props["mount"], x.strip("butler-notice", "That is all.").mount], [list, notice]);
  await x.tap("Dismiss this note");
  assert.deepEqual([x.at("butler-notice"), x.list().props["mount"], x.has(ROLE)], [undefined, list, true]);
  // A question opens within the list, so it can always be scrolled to.
  await x.tap(/^(Unp|P)in this Butler$/);
  assert.ok(x.inside(x.list(), x.labelled("Not now")[0]!)); assert.equal(x.list().props["mount"], list);
});

test("an open request keeps the larger part, and lost access leaves nothing of the notice's text or the role row", async (t) => {
  const x = await setup(t);
  await x.tap(/^#1 /); await x.until(() => x.has("Read and answer"), "its task"); await x.tap("Read and answer"); await x.until(() => x.has("Back from Request"), "the request");
  const card = x.need("butler-panel").kids.find((k) => x.all(k).some((s) => s.props["testID"] === "card-text"))!;
  assert.deepEqual([styleOf(card)["flex"], styleOf(card)["minHeight"]], [1, "60%"]);
  await x.tap("Back from Request"); await x.tap("Back from Task");
  await longNotice(x); await x.tap("Back from Retro");
  x.world.desktop(IDS.studio).setLevel("run");
  await x.wait(() => !x.has(ROLE), "the role row goes");
  await x.calm(300);
  assert.ok(!x.texts().some((s) => /invented harbor folder/.test(s)), "nothing that was read stays"); assert.equal(x.labelled(/^#\d /).length, 0);
});
