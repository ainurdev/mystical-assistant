/**
 * node --test contract/butler/rolePlace.check.ts: where a Butler is made an ordinary chat again, in the app's own screens. It is rare, so it
 * isn't on the board: it is in the chat's Session tab, last of its settings, where "Make this chat a Butler" is too. Nothing has a size here.
 */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { IDS } from "../mock/index.ts";
import { BUTLER_IDS } from "./index.ts";
import { openBoard } from "./screens.ts";

const ROLE = /^Stop being a Butler, /, SHEET = "Stop being a Butler?", YES = /^Make it an ordinary chat$/;
type Node = ReturnType<Awaited<ReturnType<typeof openBoard>>["nodes"]>[number];
async function setup(t: TestContext) {
  const x = await openBoard(t), all = (k: Node): Node[] => [k, ...k.kids.flatMap(all)];
  await x.until(() => x.has(/^Retro/), "the board");
  const count = (label: RegExp) => x.nodes().filter((k) => typeof k.props["onPress"] === "function" && label.test(String(k.props["accessibilityLabel"]))).length;
  const wait = async (ok: () => boolean, what: string) => { for (let i = 0; i < 40 && !ok(); i++) await x.calm(300); assert.ok(ok(), `${what}: ${x.texts().slice(-40).join(" | ")}`); };
  return { ...x, all, count, wait,
    session: async () => { await x.tap("Session"); await wait(() => x.has(ROLE), "the way back to an ordinary chat"); },
    sheet: async () => { await x.tap(ROLE); await wait(() => x.sees(SHEET), "what it means"); await x.calm(200); } };
}

test("the board has its tasks and no role change; that is once in Session, and opening and closing it changes nothing", async (t) => {
  const x = await setup(t);
  assert.ok(x.count(/^#\d /) > 3); assert.ok(x.has(/^Updates/));
  assert.equal(x.count(/Stop being a Butler/), 0, "not on the board");
  await x.tap(/^#1 /); await x.until(() => x.sees("Details"), "a task"); assert.ok(x.has("Cancel task")); assert.equal(x.count(/Stop being a Butler/), 0, "nor beside what stops a task"); await x.tap("Back from Task");
  await x.session();
  assert.equal(x.count(ROLE), 1); assert.equal(x.count(/^(Cancel task|Mark done)/), 0);
  for (let i = 0; i < 2; i++) {
    await x.sheet();
    assert.equal(x.writes().length, 0, "looking only reads");
    await x.tap("Close"); await x.wait(() => !x.sees(SHEET), "closed"); assert.ok(x.has(ROLE), "back where it was opened");
  }
  await x.tap("Butler"); await x.until(() => x.has(/^#1 /), "the board again");
  assert.deepEqual([x.count(/Stop being a Butler/), x.writes().length], [0, 0]);
});

test("with it open: a refresh leaves it, lost access takes it away, and nothing is sent", async (t) => {
  const x = await setup(t);
  await x.session(); await x.sheet();
  const said = x.texts().filter((s) => /open|Nothing was sent|ordinary/.test(s));
  await x.calm(4500);
  assert.ok(x.sees(SHEET)); assert.deepEqual(x.texts().filter((s) => /open|Nothing was sent|ordinary/.test(s)), said, "as it was read");
  x.world.desktop(IDS.studio).setLevel("run");
  await x.wait(() => x.count(ROLE) === 0, "the row went");
  assert.equal(x.count(YES), 0); assert.equal(x.writes().length, 0);
});

test("on another desktop's Butler it is about that one", async (t) => {
  const x = await setup(t);
  x.world.desktop(IDS.laptop).experimental = true;
  await x.session();
  listSays(x, undefined);     // what Studio says has no say in Laptop's
  await x.tap("Back to the chat"); await x.tap(/^Back to the sidebar/); await x.wait(() => x.has(/Checkout/), "Laptop's Butler"); await x.tap(/Checkout/);
  await x.wait(() => x.has("About this chat"), "its chat"); await x.calm(300); await x.tap("About this chat"); await x.wait(() => x.has("Butler"), "its tabs"); await x.tap("Butler"); await x.wait(() => x.has(/Try the payment page/), "its board");
  assert.equal(x.count(/Stop being a Butler/), 0);
  await x.session();
  const before = x.world.traffic.length;
  await x.sheet();
  const asked = x.world.traffic.slice(before).filter((r) => /butler\?session=/.test(r.path));
  assert.ok(asked.length > 0); assert.ok(x.world.traffic.slice(before).every((r) => r.method !== "POST")); assert.ok(x.sees(/Laptop/));
  assert.deepEqual([...new Set(asked.map((r) => (r as { nodeId?: string }).nodeId))], [IDS.laptop]);
});

/** What Studio's list says of its Butler from now on. Its board goes on saying that it is one. */
function listSays(x: Awaited<ReturnType<typeof setup>>, butler: boolean | undefined) {
  const d = x.world.desktop(IDS.studio), plain = d.handle.bind(d), read = { n: 0 };
  d.handle = (...a) => {
    const got = plain(...a), b = got.body as { sessions?: Record<string, unknown>[] } | null;
    if (!Array.isArray(b?.sessions)) return got;
    read.n++;
    return { ...got, body: { ...b, sessions: b.sessions.map(({ butler: _, ...row }) => (butler === undefined ? row : { ...row, butler })) } };
  };
  return read;
}

test("where the list and the board don't agree, the review refuses it, so Session doesn't offer it", async (t) => {
  for (const says of [undefined, false]) {
    const x = await setup(t);
    await x.session();
    // Changed there since the row was drawn: the page reads the list anew, and has no yes.
    const read = listSays(x, says);
    await x.sheet(); await x.wait(() => x.sees(/list and this chat's board don't agree/), "refused");
    assert.equal(x.count(YES), 0); await x.tap("Close"); await x.wait(() => !x.sees(SHEET), "closed");
    const before = read.n;
    await x.appState("background"); await x.appState("active"); await x.wait(() => read.n > before, "the list read again");
    // A list that says no takes the board's tab away as well. One that says nothing leaves it, and the board still says yes.
    await x.wait(() => x.has("Butler") === (says === undefined) && x.has(/^Manage chat/), "Session, by the new list"); await x.calm(1000);
    assert.equal(x.count(/Stop being a Butler/), 0, `the list says ${says}`); assert.equal(x.writes().length, 0);
    await x.end();
  }
});

test("a Butler with nothing left open: Session leads to its review and a yes, for that very chat, which goes with the access", async (t) => {
  const x = await setup(t), d = x.world.desktop(IDS.studio), plain = d.handle.bind(d);
  for (const k of x.studio.seed.tasks) k.state = "done";
  d.handle = (...a) => (a[1] === "GET" && a[2] === "/node/api/automations" ? { status: 200, body: { automations: [] } } : plain(...a));
  await x.session(); await x.sheet(); await x.wait(() => x.count(YES) === 1, "what it means, and the yes");
  assert.ok(x.grab(YES), "it could be pressed"); assert.ok(x.sees("Studio")); assert.ok(x.sees(new RegExp(`id …${BUTLER_IDS.butler.slice(-6)}`)));
  assert.equal(x.writes().length, 0);
  d.setLevel("run");
  await x.wait(() => x.count(YES) === 0, "no yes without the access"); assert.equal(x.writes().length, 0);
});

test("a notice at the foot of the board stays clear of the phone's own bar", async (t) => {
  const x = await setup(t);
  (x.modules["react-native-safe-area-context"] as { useSafeAreaInsets: () => object }).useSafeAreaInsets = () => ({ top: 0, right: 0, bottom: 24, left: 0 });
  await x.tap(/^(Unp|P)in this Butler$/); await x.calm(1200); await x.tap(/^(Unp|P)in it$/); await x.wait(() => x.nodes().some((k) => k.props["testID"] === "butler-notice"), "the notice");
  const pad = (k: Node) => Object.assign({}, ...[k.props["style"]].flat(9).filter(Boolean) as object[]) as { paddingBottom?: number };
  const over = x.nodes().filter((k) => k.props["testID"] !== "butler-panel" && x.all(k).some((n) => n.props["testID"] === "butler-panel"));
  assert.equal(over.reduce((n, k) => n + (pad(k).paddingBottom ?? 0), 0), 24);
  await x.tap("Dismiss this note"); await x.calm(100);
  const now = x.nodes().filter((k) => k.props["testID"] !== "butler-panel" && x.all(k).some((n) => n.props["testID"] === "butler-panel"));
  assert.equal(now.reduce((n, k) => n + (pad(k).paddingBottom ?? 0), 0), 0, "the list has room of its own at its end");
});
