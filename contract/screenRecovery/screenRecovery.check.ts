/* The boundaries, on React Native's own renderer: fabric.ts says what is real in here and what isn't. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { again, follow, fresh, HUSHED, placeKey, say, type Kind } from "../../shared/screenRecovery/index.ts";
import { createFabric } from "./fabric.ts";

type Boundary = typeof import("../../mobile/src/screenRecovery/index.ts");
const SECRET = "the words of a private chat";
/** Named by its value, so that no test depends on what broke. */
const setup = (dev = true) => {
  const f = createFabric(dev), lib = f.use<Boundary>("../../mobile/src/screenRecovery/index.ts"), h = f.React.createElement;
  const bad = { on: false };
  const Screen = ({ name }: { name: string }) => { if (bad.on) throw Object.assign(new TypeError(SECRET, { cause: new Error(SECRET) }), { row: SECRET }); return h("RCTText", null, name); };
  return { ...f, ...lib, h, bad, Screen };
};

test("another place or a press draws again, and nothing else does", () => {
  const at = placeKey(["studio", "c1"]), down = { ...fresh(at), down: true };
  assert.equal(follow(down, placeKey(["studio", "c1"])), down);
  assert.equal(follow(down, placeKey(["laptop", "c1"])).down, false, "the same chat id on another desktop is another chat");
  assert.notEqual(placeKey(["a", "b/c"]), placeKey(["a/b", "c"]));
  assert.deepEqual(again(again(down)), { ...down, down: false, tries: 1 }, "two taps are one try");
  assert.equal(follow(follow(down, at, false), at, false).down, true);
  assert.equal(follow(follow(down, at, false), at, true).down, false);
  for (const k of ["list", "chat", "panel", "sheet", "page", "new", "start", "row", "card", "app"] satisfies Kind[]) assert.ok(say(k).text && say(k, 1).title !== say(k).title);
});

for (const dev of [true, false]) test(`a failed screen goes alone, again and again, and its text isn't logged (${dev ? "development" : "release"})`, async () => {
  const x = setup(dev), { h, ScreenRecovery } = x;
  let left = 0, chat = "c1", desktop = "studio";
  const down: boolean[] = [];
  const show = () => x.show(h("View", null,
    h("RCTText", null, "Beside it"),
    h(ScreenRecovery, { kind: "chat", at: [desktop, chat], desktop: "Studio", back: { label: "Back to the sidebar", onPress: () => { left++; } }, onDown: (d: boolean) => { down.push(d); }, draw: () => h(x.Screen, { name: `Chat ${chat}` }) })));
  const failed = () => x.logged.filter((l) => l.how === "caught").length;
  await show();
  assert.deepEqual(x.texts(), ["Beside it", "Chat c1"]);

  x.bad.on = true; await show();
  assert.equal(x.texts()[0], "Beside it");
  assert.equal(x.texts()[1], "This chat couldn't be shown");
  assert.equal(failed(), 1); assert.deepEqual(x.focused, ["focus"]);
  for (let i = 0; i < 5; i++) await show();
  assert.equal(failed(), 1, "new props for the same place aren't a try");

  await x.press("Try again", 2);
  assert.equal(failed(), 2, "one press, one try"); assert.equal(x.texts()[1], "This chat couldn't be shown, again");
  x.bad.on = false; await x.press("Try again");
  assert.deepEqual(x.texts(), ["Beside it", "Chat c1"]);
  x.bad.on = true; await show(); x.bad.on = false; await show();
  assert.equal(x.texts()[1], "This chat couldn't be shown, again", "it stays until somebody asks");
  desktop = "laptop"; await show();
  assert.deepEqual(x.texts(), ["Beside it", "Chat c1"]);
  x.bad.on = true; await show(); await x.press("Back to the sidebar");
  assert.equal(left, 1);
  assert.deepEqual(down, [true, false, true, false, true]);

  assert.ok(x.logged.length); assert.ok(x.logged.every((l) => l.how !== "uncaught" && !l.text.includes(SECRET) && l.text.includes(HUSHED)), JSON.stringify(x.logged));
  assert.ok(!JSON.stringify(x.texts()).includes(SECRET));
});

test("what fails in making the element, in an effect or in cleaning up is caught too", async () => {
  const x = setup(), { h, ScreenRecovery } = x, { useEffect } = x.React as unknown as { useEffect(f: () => void | (() => void), on: unknown[]): void };
  const Late = ({ end }: { end?: boolean }) => { useEffect(() => { if (!end) throw new Error(SECRET); return () => { throw new Error(SECRET); }; }, []); return h("RCTText", null, "Drawn"); };
  const at = (name: string, draw: () => unknown) => h(ScreenRecovery, { kind: "panel", at: [name], key: name, draw });
  const inApp = (...kids: unknown[]) => h(ScreenRecovery, { kind: "app", at: ["app"], draw: () => h("View", null, ...kids) });
  await x.show(inApp(at("a", () => { throw new Error(SECRET); }), at("b", () => h(Late)), at("c", () => h(Late, { end: true }))));
  assert.equal(x.texts().filter((t) => t === "This panel couldn't be shown").length, 2);
  assert.ok(x.texts().includes("Drawn"));
  // One that fails while it leaves has no boundary of its own any more: the next one up takes it.
  await x.show(inApp(h("RCTText", null, "Gone on")));
  assert.equal(x.texts()[0], "The app couldn't draw its screen");
  await x.press("Try again");
  assert.deepEqual(x.texts(), ["Gone on"]);
  assert.ok(x.logged.every((l) => l.how === "caught" && !l.text.includes(SECRET)), JSON.stringify(x.logged));
});

for (const dev of [true, false]) test(`whatever a boundary catches, its text isn't handed on and it isn't touched (${dev ? "development" : "release"})`, async () => {
  const kept = Object.assign(new Error(SECRET), { row: { draft: SECRET } });
  for (const thrown of [kept, Object.freeze(new Error(SECRET, { cause: SECRET })), SECRET, { message: SECRET }]) for (const once of [false, true]) {
    const x = setup(dev), { h, ScreenRecovery } = x, { useEffect } = x.React as unknown as { useEffect(f: () => () => void, on: unknown[]): void };
    let left = 0;
    const Bad = () => { if (left-- > 0) throw thrown; return h("RCTText", null, "Drawn"); };
    const Ends = () => { useEffect(() => () => { throw thrown; }, []); return null; };
    const show = () => x.show(h(ScreenRecovery, { kind: "chat", at: ["c"], draw: () => h("View", null, h(Ends), h(Bad)) }));
    await show(); left = once ? 1 : Infinity; await show();
    assert.equal(x.texts()[0], once ? "Drawn" : "This chat couldn't be shown");
    // Not the recovered way: there React hands the original over before a boundary is asked. handover.probe.mjs counts it, and is red.
    assert.ok(!x.logged.some((l) => l.how !== "recovered" && l.text.includes(SECRET)), "handed to the log");
    assert.ok(!x.nodes().some((n) => Object.values(n.props).some((v) => String(v).includes(SECRET))), "on screen or read aloud");
  }
  assert.equal(kept.message, SECRET); assert.equal(kept.row.draft, SECRET);
});

test("a fault and another place in one go: the new screen is drawn, and Start stands beside it", async () => {
  const x = setup(), { h, ScreenRecovery } = x, { useLayoutEffect, useState } = x.React as unknown as { useLayoutEffect(f: () => void, on: unknown[]): void; useState<T>(v: T): [T, (v: T) => void] };
  const down: boolean[] = [], drawn: string[] = [];
  const Bad = () => { throw new Error(SECRET); };
  const Shell = () => {
    const [at, go] = useState("a");
    useLayoutEffect(() => { go("b"); }, []);
    return h(ScreenRecovery, { kind: "new", at: [at], onDown: (d: boolean) => { down.push(d); }, draw: () => { drawn.push(at); return at === "a" ? h(Bad) : h("RCTText", null, "Screen b"); } });
  };
  await x.show(h(Shell));
  assert.deepEqual(x.texts(), ["Screen b"]);
  assert.ok(drawn.includes("a") && !down.at(-1), JSON.stringify(down));
});

test("round the whole app: a broken theme, Back, and the background", async () => {
  const x = setup(), { h, AppRecovery, lookOf, PLAIN } = x, was: string[] = [];
  let home = false;
  x.bad.on = true;
  await x.show(h(AppRecovery, {
    draw: () => h(x.Screen, { name: "App" }), look: () => lookOf({ theme: { c: { canvas: "not a colour" } as never, radius: { m: 10 } } }),
    atHome: () => home, onHome: () => { home = true; was.push("home"); }, onPlainLook: () => { was.push("look"); }, onAppState: (s: string) => { was.push(s); },
  }));
  assert.equal(x.texts()[0], "The app couldn't draw its screen");
  assert.equal(x.nodes().filter((n) => (n.props["style"] as { backgroundColor?: string }[] | undefined)?.[0]?.backgroundColor === PLAIN.c.canvas).length, 1);
  await x.appState("background"); await x.appState("inactive"); await x.appState("active");
  assert.equal(await x.back(), true);
  assert.ok(!x.find("Go to the sidebar"), "it is there already");
  assert.equal(await x.back(), false, "on the sidebar Back leaves the app, as always");
  x.bad.on = false; await x.press("Try the standard look");
  assert.deepEqual(x.texts(), ["App"]); assert.deepEqual(was, ["background", "active", "home", "look"]);
  await x.appState("background");
  assert.equal(was.length, 4, "the app listens for itself again");
});
