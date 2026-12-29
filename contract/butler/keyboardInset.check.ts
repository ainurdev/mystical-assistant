/**
 * node --test contract/butler/keyboardInset.check.ts: what the Butler tab leaves for the keyboard while it is up and a notice comes or goes,
 * in the app's own screens. A notice keeps the phone's own bar clear under the whole tab, so the tab changes height with it. The phone is
 * pretend: a window, what stands above the tab, the keyboard's events, and a size and `onLayout` for the tab alone, from the space the app
 * itself leaves under it. Its places are whole pixels, rounded as Yoga rounds them (yoga/algorithm/PixelGrid.cpp): each part's place in the
 * part around it by itself, so what ends a tab whose top is between two pixels can end one pixel after the tab. What a real phone sends, and
 * where it draws, is for an emulator.
 */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { openBoard } from "./screens.ts";

type Harness = Awaited<ReturnType<typeof openBoard>>;
type Node = ReturnType<Harness["nodes"]>[number];
type Props = Record<string, unknown>;
type Took = (x: number, y: number, w: number, h: number) => void;
interface ReactLike { createElement(t: string, p: object): unknown; useImperativeHandle(r: unknown, f: () => object, on: unknown[]): void }
const TALL = 800, TOP = 170, KEYS = 500, NOTE = /^Your note for: /;
/** One pixel of the usual pretend phone. */
const PX = 1 / 2;
const flat = (style: unknown) => Object.assign({}, ...[style].flat(9).filter(Boolean) as object[]) as { paddingBottom?: number; borderTopWidth?: number; height?: number };
/** To a whole pixel, as Yoga does. */
const whole = (px: number) => Math.floor(px + 0.5 + 1e-4);

async function setup(t: TestContext, bar: number, os: "android" | "ios" = "android", scale = 1 / PX, tall = TALL) {
  const phone = { window: tall, asked: 0, late: null as (() => void)[] | null, laid: null as string | null }, ears: Record<string, Set<(e: object) => void>> = {};
  const x: Harness = await openBoard(t, false, (h) => {
    const React = h.React as unknown as ReactLike;
    Object.assign(h.reactNative, {
      useWindowDimensions: () => ({ width: 400, height: tall, scale, fontScale: 1 }),
      Platform: { OS: os, select: (o: Props) => o[os] ?? o["default"] },
      Keyboard: { addListener: (k: string, f: (e: object) => void) => { (ears[k] ??= new Set()).add(f); return { remove: () => { ears[k]!.delete(f); } }; }, dismiss() {} },
      View: ({ ref, ...p }: Props) => {
        React.useImperativeHandle(ref, () => ({ focus() {}, blur() {}, measureInWindow(f: Took) {
          if (p["testID"] !== "butler-panel") return;
          phone.asked++;
          const { y, h } = place(), tell = () => f(0, y, 400, h);
          if (phone.late) phone.late.push(tell); else tell();
        } }), []);
        return React.createElement("View", p);
      },
    });
    Object.assign(h.modules["react-native-safe-area-context"] as object, { useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: bar, left: 0 }) });
  });
  const all = (k: Node): Node[] => [k, ...k.kids.flatMap(all)], at = (id: string) => x.nodes().find((k) => k.props["testID"] === id), panel = () => at("butler-panel") ?? assert.fail("no panel");
  /** Where the tab is: from under the header to the window's end, less what the app keeps free under it. */
  function place() {
    const mine = panel(), under = x.nodes().filter((k) => k !== mine && all(k).includes(mine)).reduce((n, k) => n + (flat(k.props["style"]).paddingBottom ?? 0), 0);
    const y = whole(TOP * scale);
    return { y: y / scale, h: (whole((phone.window - under) * scale) - y) / scale, under };
  }
  /** Where a notice of one line and its button end, in pixels, for a tab that starts `top` pixels down the window. The button makes it as high as it is. */
  function button(top: number) {
    const x_ = at("butler-notice") ?? assert.fail("no notice"), line = flat(x_.props["style"]).borderTopWidth! * scale, own = all(x_).find((k) => k.props["accessibilityLabel"] === "Dismiss this note")!, tall_ = flat(typeof own.props["style"] === "function" ? (own.props["style"] as (s: object) => unknown)({ pressed: false }) : own.props["style"]).height! * scale;
    const to = (phone.window - place().under - (flat(panel().props["style"]).paddingBottom ?? 0)) * scale, from = to - line - tall_, y = whole(top) + whole(from - top);
    return { notice: y + whole(to) - whole(from), high: whole(from + line + tall_) - whole(from + line), end: y + whole(line) + whole(from + line + tall_) - whole(from + line), need: tall_ };
  }
  /** The phone lays it out, and tells the tab when its place changed, until nothing does. */
  async function lay() {
    for (let i = 0; i < 6; i++) {
      const { y, h } = place(), now = `${y}/${h}`;
      if (now === phone.laid) return;
      phone.laid = now;
      (panel().props["onLayout"] as ((e: object) => void) | undefined)?.({ nativeEvent: { layout: { x: 0, y: 0, width: 400, height: h } } });
      await x.settle();
    }
    assert.fail("its height never settles");
  }
  const wait = async (ok: () => boolean, what: string) => { for (let i = 0; i < 40 && !ok(); i++) await x.calm(200); assert.ok(ok(), `${what}: ${x.texts().slice(-40).join(" | ")}`); await lay(); };
  const send = async (what: "Show" | "Hide", top: number) => { for (const f of [...ears[`keyboard${os === "ios" ? "Will" : "Did"}${what}`] ?? []]) f({ endCoordinates: { screenY: top } }); await x.settle(); await lay(); };
  await wait(() => x.has(/^Retro/), "the board");
  return { ...x, phone, button, at, panel, lay, wait, ears, all,
    up: (top = KEYS) => send("Show", top), down: () => send("Hide", tall),
    async window(h: number) { phone.window = h; await lay(); },
    notice: () => !!at("butler-notice"),
    pad: () => flat(panel().props["style"]).paddingBottom ?? 0,
    /** Where what is in the tab ends, on the window. */
    ends: () => { const { y, h } = place(); return y + h - (flat(panel().props["style"]).paddingBottom ?? 0); },
    /** Where the last control of the list ends once it is scrolled to its end. */
    last: () => { const { y, h } = place(), list = at("butler-list")!; return y + h - (flat(panel().props["style"]).paddingBottom ?? 0) - (flat(list.props["contentContainerStyle"]).paddingBottom ?? 0); } };
}
type X = Awaited<ReturnType<typeof setup>>;
const fields = (x: X) => x.nodes().filter((n) => n.type === "TextInput" && NOTE.test(String(n.props["accessibilityLabel"])));
/** Recommended has fields, and buttons that bring a notice. The keyboard is up for a note there. */
async function recs(x: X) { await x.tap(/^Recommended/); await x.wait(() => fields(x).length > 0, "a note to type in"); }
async function dismissOne(x: X) { await x.wait(() => !!x.grab("Dismiss"), "Dismiss"); await x.tap("Dismiss"); await x.wait(() => x.sees(/^Dismissed\./), "its notice"); }

for (const [os, bar] of [["android", 0], ["android", 24], ["android", 48], ["ios", 34]] as const) {
  test(`${os}, a bar of ${bar}: while the keyboard is up, all of the list can be reached as a notice goes and comes`, async (t) => {
    const x = await setup(t, bar, os);
    await recs(x); await dismissOne(x);
    const edge = bar ? PX : 0;
    assert.deepEqual([x.pad(), x.ends()], [edge, TALL - bar - edge], "the notice is clear of the bar");
    await x.up();
    assert.ok(x.notice()); assert.equal(x.ends(), KEYS - PX, "all of it over the keyboard, and no gap");
    await x.tap("Dismiss this note"); await x.lay();
    assert.ok(!x.notice());
    assert.ok(x.last() <= KEYS, `its last control ends at ${x.last()}, under the keyboard that starts at ${KEYS}`);
    assert.equal(x.ends(), KEYS, "without the notice too");
    // The other way round: it comes while the keyboard is up.
    await x.tap("Put it back"); await x.wait(() => x.sees(/^Put back\./), "another notice");
    assert.ok(x.notice()); assert.equal(x.ends(), KEYS - PX, "the bar isn't counted twice");
    const asked = x.phone.asked; await x.calm(300); await x.lay(); assert.equal(x.phone.asked, asked, "it comes to rest");
    await x.down();
    assert.deepEqual([x.pad(), x.ends()], [edge, TALL - bar - edge]);
    await x.tap("Dismiss this note"); await x.lay();
    assert.deepEqual([x.pad(), x.ends(), x.last()], [0, TALL, TALL - bar - 28], "as it was before the keyboard");
  });
}

/** Wherever between two pixels the tab starts, as it does under a header of text. */
const STARTS = Array.from({ length: 40 }, (_, i) => 440 + i / 20);
for (const [scale, bar] of [[2.625, 0], [2.625, 24], [2.625, 48], [3.375, 24]] as const) {
  test(`${scale} pixels to a point, a bar of ${bar}: a notice of one line has its whole button over the bar and the keyboard, and no more room than a pixel or two`, async (t) => {
    const tall = 2400, keys = 1323, foot = tall - bar * scale, x = await setup(t, bar, "android", scale, tall / scale), px = (n: number) => Math.round(n * scale * 1000) / 1000;
    const clear = (end: number, when: string) => {
      const all = STARTS.map((top) => x.button(top)), last = Math.max(...all.map((b) => b.end)), low = Math.max(...all.map((b) => b.notice)), high = Math.min(...all.map((b) => b.notice));
      t.diagnostic(`${when}: the button ends at ${last}, its notice at ${high} to ${low}, with ${end} free`);
      assert.ok(last <= end && low <= end, `${when}: the button ends at ${last} and its notice at ${low}, past ${end}`);
      assert.ok(high >= end - 2, `${when}: a gap, from ${high} to ${end}`); assert.ok(all.every((b) => b.high === b.need), "as high as it was");
    };
    await recs(x); await dismissOne(x);
    if (bar) clear(foot, "over the bar"); else assert.deepEqual([x.pad(), px(x.ends())], [0, tall], "nothing to keep clear of");
    await x.up(keys / scale); clear(keys, "over the keyboard");
    await x.tap("Dismiss this note"); await x.lay();
    assert.equal(px(x.ends()), keys, "without a notice the list goes on to the keyboard, to the pixel");
    await x.tap("Put it back"); await x.wait(() => x.sees(/^Put back\./), "another notice"); clear(keys, "come back");
    const asked = x.phone.asked; await x.calm(300); await x.lay(); assert.equal(x.phone.asked, asked, "it comes to rest");
    await x.window(keys / scale);
    if (bar) clear(keys - bar * scale, "in a window that ends at the keyboard"); else assert.deepEqual([x.pad(), px(x.ends())], [0, keys]);
    await x.tap("Dismiss this note"); await x.lay(); assert.deepEqual([x.pad(), px(x.ends())], [0, keys]);
    await x.window(tall / scale); assert.equal(px(x.ends()), keys);
    await x.down(); assert.deepEqual([x.pad(), px(x.ends())], [0, tall], "as it was before the keyboard");
  });
}

test("the window may shrink for the keyboard, before or after it is told: that room is counted once", async (t) => {
  const x = await setup(t, 48);
  await recs(x);
  await x.up(); assert.equal(x.ends(), KEYS);
  await x.window(KEYS); assert.deepEqual([x.pad(), x.ends()], [0, KEYS], "the window ends at the keyboard by itself");
  await x.window(TALL); assert.equal(x.ends(), KEYS);
  await x.up(420); assert.equal(x.ends(), 420, "a taller keyboard");
  await x.down(); assert.equal(x.pad(), 0);
  await x.window(KEYS); await x.up(); assert.deepEqual([x.pad(), x.ends()], [0, KEYS]);
  await x.down(); await x.window(TALL); assert.deepEqual([x.pad(), x.ends()], [0, TALL], "a change of size without a keyboard leaves no room for one");
});

test("a size that comes in late counts for nothing once the keyboard went, a newer one came, or the tab was left", async (t) => {
  const x = await setup(t, 48);
  await recs(x);
  const late = async (from: number) => { for (const f of x.phone.late!.splice(from)) f(); await x.settle(); };
  x.phone.late = [];
  await x.up(); assert.ok(x.phone.late.length > 0); await x.down(); await late(0);
  assert.equal(x.pad(), 0, "the keyboard is gone");
  await x.up(420); const first = x.phone.late.splice(0); await x.up(KEYS); await late(0); for (const f of first) f(); await x.settle();
  assert.equal(x.ends(), KEYS, "the newest one stands");
  await x.up(420);
  const left = x.phone.late.splice(0); assert.ok(left.length > 0);
  await x.tap("Session"); await x.calm(200); assert.equal(x.at("butler-panel"), undefined);
  for (const f of left) f();
  await x.settle(); assert.deepEqual(x.logged, []);
  x.phone.late = null; x.phone.laid = null;
  await x.tap("Butler"); await x.wait(() => x.has(/^Retro/), "the board again"); assert.equal(x.pad(), 0);
});

test("an open request has all its buttons over the keyboard, and no notice beside it", async (t) => {
  const x = await setup(t, 48);
  await recs(x); await dismissOne(x); await x.tap("Back from Recommended");
  await x.tap(/^#1 /); await x.wait(() => x.has("Read and answer"), "its task"); assert.ok(x.notice());
  await x.tap("Read and answer"); await x.wait(() => x.has("Back from Request"), "the request");
  assert.ok(!x.notice(), "what was said before went as it was opened");
  const under = () => flat(x.panel().kids.find((k) => x.all(k).some((s) => s.props["testID"] === "card-text"))!.props["style"]).paddingBottom;
  assert.deepEqual([x.ends(), under()], [TALL, 48]);
  await x.up(); assert.deepEqual([x.ends(), under()], [KEYS, 0]);
  await x.window(KEYS); assert.deepEqual([x.ends(), under()], [KEYS, 48]);
  await x.window(TALL); assert.deepEqual([x.ends(), under()], [KEYS, 0]);
  await x.down(); assert.deepEqual([x.ends(), under()], [TALL, 48]);
  assert.equal(x.writes().filter((r) => !/recs\/dismiss/.test(r.path)).length, 0, "nothing was answered");
});
