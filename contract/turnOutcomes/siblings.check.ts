/** The ends together with #89, #102 and #107, over the mock desktops. As the app has them: over the connection that withholds what other people's runs say (shared/node/received.ts). */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { createMockWorld, demoDesktops, IDS } from "../mock/index.ts";
import { createMystical, withholdReceived, type RunEvent, type SearchHit, type StoredEvent } from "../../shared/node/index.ts";
import { CUT_SNIPPET, safeHit, UNKNOWN_SNIPPET, UNKNOWN_TITLE } from "../../shared/deviceRuns/index.ts";
import * as named from "../../shared/fileReferences/index.ts";
import * as sessionsModule from "../../shared/sessions/index.ts";
import { createSessions, type ChatSession } from "../../shared/sessions/index.ts";
import { MockNamedFiles, treeAt } from "../fileReferences/mock.ts";
import { endingOf, provenHit, UNPROVEN, WITHHELD } from "../../shared/turnOutcomes/index.ts";
import { createTranscriptSearch, readMessage } from "../../mobile/src/controls/search.ts";
import { buildList, DEFAULT_PREFS } from "../../mobile/src/sidebar/model.ts";
import type { SidebarData } from "../../mobile/src/sidebar/types.ts";
import { ENDING_CHATS, PRIVATE, withEndings } from "./mock.ts";

const ODD_ERROR = "Kiln door PRIVATE, nothing here tells what it is", REPORT = "The device run you sent finished. PRIVATE-REPORT", ANSWER = "The basket rounds down, see `src/basket.ts`.";
type Ended = { prompt: string; sent_by?: string; status: string; outcome?: unknown; events: object[] };
const text = (t: string) => ({ type: "text", text: t }), result = (t: string, is_error?: boolean) => ({ type: "result", result: t, cost: 0, elapsed: 1, ...(is_error === undefined ? {} : { is_error }) });
const failed = (code: string) => ({ status: "error", outcome: { code, label: "PRIVATE", detail: "PRIVATE" } });
/** One chat with these turns in place of its own, a phone's session on it, and the sidebar's search. */
function setup(turns: Ended[], row: object = {}) {
  const specs = withEndings(demoDesktops()), chat = specs.find((d) => d.id === IDS.studio)!.chats.find((c) => c.chat.id === ENDING_CHATS.signIn)!, was = chat.turns[0]!;
  Object.assign(chat.chat, row);
  chat.events = [];
  chat.turns = turns.map(({ events, ...t }, i) => {
    const id = was.id.slice(0, 24) + (i + 1).toString(16).padStart(8, "0");
    for (const e of events) chat.events.push({ ...e, seq: chat.events.length, turn_id: id, at: was.started } as StoredEvent);
    return { ...was, outcome: undefined, id, seq: i, ...t } as typeof was;
  });
  const world = createMockWorld(specs, { clock: { now: () => Date.UTC(2026, 11, 25, 9), sleep: () => new Promise<void>(() => {}) }, latencyMs: 0 });
  world.pairNow(IDS.studio, { kind: "mine", level: "admin", network: "both" } as never);
  const placed = withholdReceived(world.link), app = createMystical({ link: placed, pairing: world.pairing }), data = new Map<string, string>(), client = app.desktop(IDS.studio);
  const storage = { getItem: async (k: string) => data.get(k) ?? null, setItem: async (k: string, v: string) => { data.set(k, v); }, removeItem: async (k: string) => { data.delete(k); }, getAllKeys: async () => [...data.keys()] };
  const sessions = createSessions({ app, storage, clock: { now: () => Date.UTC(2026, 11, 25, 9), sleep: () => new Promise<void>(() => {}) }, newKey: () => "draft-0001" });
  const found = createTranscriptSearch({ client: (id) => app.desktop(id), level: async () => "admin", lists: placed.rows, seen: sessions.seen });
  const list: Pick<SidebarData, "machines" | "chats" | "projects"> = { machines: [{ id: IDS.studio, name: "Studio", state: "online", workspaces: [{ id: "default", name: "Default" }] }], chats: [], projects: [] };
  const search = async (words: string) => { await found.search(words, { machine: null, workspace: null }, list); return found.get()!; };
  const open = async () => { const s = await sessions.session(IDS.studio, ENDING_CHATS.signIn); for (let i = 0; i < 100 && !s.getSnapshot().rows.length; i++) await new Promise((r) => setImmediate(r)); return s.getSnapshot().rows; };
  const read = (seq: number, turnId = chat.events[seq]!.turn_id) => readMessage(client, { nodeId: IDS.studio, project: "/shop", chatId: ENDING_CHATS.signIn, turnId, seq });
  const stored = (n = 0) => world.desktop(IDS.studio)["chats"].get(ENDING_CHATS.signIn)!.turns[n] as unknown as { status: string; outcome?: unknown };
  sessions.watch(() => found.check());
  return { world, sessions, search, open, read, list, chat, data, found, stored, placed };
}
const hits = (t: { hits: { id: string; snippet: string; turn?: string }[] }) => t.hits.filter((h) => h.id === ENDING_CHATS.signIn);
const asked = (k: ReturnType<typeof setup>) => k.world.traffic.filter((r) => /sessions\/[0-9a-f]{32}/.test(r.path)).length;

test("an error of no known form, said by the agent too: in no list, no opened message and no row, and it names no file", async () => {
  const words = `${ODD_ERROR} \`src/basket.ts\``, k = setup([{ prompt: "Fix it", ...failed("delivered"), events: [text("I looked."), text(words), result(words, true)] }]);
  await k.sessions.chats(IDS.studio);
  for (const open of [false, true]) {
    const rows = open ? await k.open() : [], before = asked(k), [h, ...more] = hits(await k.search("Kiln door"));
    assert.ok(h && !more.length && h.turn);
    assert.equal(h.snippet, UNPROVEN);
    assert.equal(asked(k), before, "the search read no chat to find out");
    assert.doesNotMatch(JSON.stringify([rows, h, [...k.data]]), /PRIVATE|Kiln/);
    if (!open) continue;
    assert.ok(rows.some((r) => r.k === "text" && r.text === "I looked.") && rows.every((r) => !("answer" in r)));
    const end = rows.at(-1)!;
    assert.ok(end.k === "end" && end.ending.cause === "delivered" && !end.ending.answer);
  }
  for (const seq of [1, 2]) { const got = await k.read(seq); assert.ok(got.ok && got.value.parts.find((p) => p.hit)?.text === WITHHELD); assert.doesNotMatch(JSON.stringify(got), /PRIVATE|Kiln/); }
});

test("a real answer: a fixed line while its chat is closed, its words once it is open, and only the message itself names files", async () => {
  const k = setup([{ prompt: "How does it round?", status: "done", events: [text(ANSWER), result(ANSWER, false)] }, { prompt: "And then?", ...failed("restarted"), events: [text("Then `src/b.ts`."), result("Also `src/c.ts`.", false)] }]);
  await k.sessions.chats(IDS.studio);
  assert.deepEqual(hits(await k.search("rounds down")).map((h) => [h.snippet, !!h.turn]), [[UNPROVEN, true]]);
  const rows = await k.open();
  assert.equal(hits(await k.search("rounds down"))[0]?.snippet, ANSWER);
  assert.deepEqual(rows.flatMap((r) => (r.k === "text" ? [[r.text, r.answer]] : [])), [[ANSWER, true], ["Then `src/b.ts`.", undefined], ["Also `src/c.ts`.", undefined]], "a failed turn's good result is drawn, and proves nothing");
  assert.equal(hits(await k.search("Also `src/c.ts`"))[0]?.snippet, UNPROVEN, "nor is it shown in a hit");
  for (const seq of [0, 1]) { const got = await k.read(seq); assert.ok(got.ok && got.value.parts.find((p) => p.hit)?.text === ANSWER); }
  assert.equal(hits(await k.search("How does it"))[0]?.snippet, "How does it round?");
  await k.sessions.forget(IDS.studio);
  k.placed.forget(IDS.studio);
  assert.deepEqual([k.placed.rows(IDS.studio) ?? [], k.sessions.seen(IDS.studio, ENDING_CHATS.signIn)], [[], null]);
});

test("a stop, an old record and one that contradicts itself name no file either", async () => {
  const events = [text(ANSWER), result(ANSWER)];
  for (const t of [{ status: "done", events }, { status: "done", events: [...events.slice(0, 1), { type: "stopped" }, result(ANSWER, false)] }, { status: "done", events: [text(ANSWER)] }]) {
    const rows = await setup([{ prompt: "Go", ...t }]).open();
    assert.ok(rows.some((r) => r.k === "text" && r.text === ANSWER) && rows.every((r) => !("answer" in r)), JSON.stringify(t));
  }
});

test("a row that changes without a new event takes its answer back, in the chat, the list and an opened hit, and can give it again", async () => {
  const k = setup([{ prompt: "How does it round?", status: "done", events: [text("I looked."), text(ANSWER), result(ANSWER, false)] }]);
  await k.sessions.chats(IDS.studio);
  await k.open();
  const s = await k.sessions.session(IDS.studio, ENDING_CHATS.signIn), rows = () => s.getSnapshot().rows, was = k.chat.events.length;
  const again = async (o: { status?: string; outcome?: unknown }) => { Object.assign(k.stored(), { status: "done", outcome: undefined }, o); await s.open(); };
  const proven = () => rows().filter((r) => r.k === "text" && r.answer).length, shown = () => k.found.get()!.hits.find((h) => h.id === ENDING_CHATS.signIn)!;
  for (const change of [{ outcome: { code: 7 } }, { outcome: "crashed" }, { outcome: "" }, { outcome: false }, { outcome: {} }, { outcome: { code: "crashed" } }, { status: "error" }, { status: "error", outcome: { code: 7 } }, { status: "error", outcome: { code: "restarted" } }, { status: "paused" }]) {
    const at = JSON.stringify(change);
    await again({ outcome: null });
    await k.search("rounds down");
    assert.deepEqual([proven(), shown().snippet], [2, ANSWER], `good before ${at}`);
    await again(change);
    assert.deepEqual([proven(), shown().snippet, shown().proven, !!shown().turn], [0, UNPROVEN, undefined, true], at);
    assert.equal(rows().at(-1)?.k, "end", at);
    assert.ok(rows().some((r) => r.k === "text" && r.text === "I looked."), at);
    await k.search("rounds down");
    assert.equal(shown().snippet, UNPROVEN, at);
    // A result marked as good is still shown where the row plainly failed after it, or has a new word. It names no file.
    const plain = !("outcome" in change) || (change.outcome as { code?: unknown }).code === "restarted", got = await k.read(2);
    assert.equal(got.ok && got.value.parts.find((p) => p.hit)?.text, plain ? ANSWER : WITHHELD, at);
    assert.equal(rows().some((r) => r.k === "text" && r.text === ANSWER), plain, at);
  }
  assert.equal(k.chat.events.length, was);
  await again({ outcome: null });
  await k.search("rounds down");
  assert.equal(shown().snippet, ANSWER);
  while (k.sessions.seen(IDS.studio, ENDING_CHATS.signIn)) k.sessions.release(s);
  assert.equal(shown().snippet, UNPROVEN, "the chat is closed, so nothing on the screen proves it");
});

test("a Run's command, a device run's report and a failure: none in the open chat, a hit or a found message", async () => {
  const k = setup([{ prompt: REPORT, sent_by: "mystical:device", ...failed("delivered"), events: [{ type: "tool", id: "r", name: "mcp__verify__Run", summary: "PRIVATE-RUN", detail: "PRIVATE-RUN" }, { type: "tool_done", id: "r", stat: "PRIVATE-RUN", is_error: true },
    { type: "tool", id: "d", name: "mcp__verify__RunOnDevice", summary: "PRIVATE-ASK" }, { type: "steer", sent_by: "mystical:device", text: REPORT }, text("I looked."), text(ODD_ERROR), result(ODD_ERROR, true), { type: "error", message: PRIVATE }, { type: "tool_done", id: "x", output: "kept" }] }]);
  await k.sessions.chats(IDS.studio);
  const rows = await k.open();
  assert.ok(rows.at(-1)?.k === "end" && rows.some((r) => r.k === "text" && r.text === "I looked."));
  assert.doesNotMatch(JSON.stringify([rows, [...k.data]]), /PRIVATE/);
  for (const seq of k.chat.events.map((e) => e.seq)) assert.doesNotMatch(JSON.stringify(await k.read(seq)), /PRIVATE/);
  const prompt = await k.read(null as never, k.chat.turns[0]!.id), steer = await k.read(3);
  assert.ok(prompt.ok && prompt.value.promptHit && prompt.value.byMystical && steer.ok && steer.value.parts.find((p) => p.hit)?.who === "other");
  assert.doesNotMatch(JSON.stringify(prompt), /PRIVATE/);
  for (const words of ["PRIVATE", "device run you"]) { const got = hits(await k.search(words)); assert.equal(got.length, 1); assert.doesNotMatch(JSON.stringify(got), /PRIVATE/); }
});

test("a chat #102 can't place: no words, no title and no way in, also where the list has it", async () => {
  const k = setup([{ prompt: "How does it round?", status: "done", events: [text(ANSWER), result(ANSWER, false)] }], { origin: "a-newer-kind" });   // no row of its desktop says whose it is
  const got = await k.search("rounds down"), [h] = hits(got) as typeof got.hits;
  assert.deepEqual([h?.title, h?.snippet, h?.opens, h?.turn], [UNKNOWN_TITLE, UNKNOWN_SNIPPET, false, undefined]);
  const data = { ...k.list, butlers: [], chats: [{ machine: IDS.studio, id: ENDING_CHATS.signIn, workspace: "default", project: "/shop", title: "PRIVATE-TITLE", at: 1 }] } as SidebarData;
  const row = buildList({ data, prefs: DEFAULT_PREFS, scope: { machine: null, workspace: null }, find: "rounds down", transcripts: got } as never).find((i) => i.t === "chat");
  assert.ok(row?.t === "chat" && row.dead && !row.target && row.chat.title === UNKNOWN_TITLE);
  // An adopted chat and Telegram's own open only if the desktop's row says that they are nobody else's.
  for (const [more, opens] of [[{ origin: "bridge", device: null, team: null }, true], [{ origin: null, device: null, team: null }, true], [{ origin: "bridge", device: undefined, team: undefined }, false], [{ origin: null, device: undefined, team: null }, false], [{ origin: null, device: null, team: null, mirror: { node: "n", origin: null } }, false], [{ origin: "dashboard", team: { id: 1 } }, false]] as const) {
    const j = setup([{ prompt: "How does it round?", status: "done", events: [text(ANSWER), result(ANSWER, false)] }], more);
    await j.sessions.chats(IDS.studio);
    const [x] = hits(await j.search("rounds down")) as typeof got.hits;
    // Of a chat whose row leaves it unsaid, and whose brief can't be read, the connection passes on no hit at all.
    if (!x) { assert.ok(!opens && "device" in more && more.device === undefined, JSON.stringify(more)); continue; }
    assert.deepEqual([x.snippet, x.opens ?? true, !!x.turn], [opens ? UNPROVEN : UNKNOWN_SNIPPET, opens, opens], JSON.stringify(more));
  }
  const hit: SearchHit = { nodeId: IDS.studio, chatId: "c", project: "/shop", title: "T", snippet: "…PRIVATE", at: 1, kind: "steer", message: { nodeId: IDS.studio, project: "/shop", chatId: "c", turnId: "t", seq: 1 } };
  const safe = safeHit(hit, () => [{ id: "c", origin: "dashboard" }])!, twice = provenHit(safe, () => [{ k: "text", turn: "t", answer: true, text: "PRIVATE" }]);
  assert.deepEqual([twice, twice.snippet], [safe, CUT_SNIPPET]);
});

// The app's own components, pressed: WithNamedFiles, RowView, FileReferencesHost and NamedFiles as they are in the
// tree. No renderer runs in Node here, so a small one stands in: function components, hooks, context, effects.
type Props = Record<string, any>;
type El = { type: any; props: Props } | string | number | boolean | null | undefined | El[];
function phone(k: ReturnType<typeof setup>, session: ChatSession) {
  const need = createRequire(new URL("../../mobile/package.json", import.meta.url)), ts = need("typescript");
  const slots = new Map<string, any[]>();
  let mine: any[] = [], n = 0, dirty = true, drawing = false, redo = false, after: (() => void)[] = [], out: { type: string; props: Props }[] = [];
  const slot = (make: () => any) => { const at = n++; return (mine[at] ??= make()); };
  const same = (a?: unknown[], b?: unknown[]) => !!a && !!b && a.length === b.length && a.every((x, i) => Object.is(x, b[i]));
  const useMemo = (f: () => unknown, deps?: unknown[]) => { const s = slot(() => ({})); if (!same(s.deps, deps)) { s.v = f(); s.deps = deps; } return s.v; };
  const react = {
    createContext: (v: unknown) => { const ctx: Props = { v }; ctx.Provider = { ctx }; return ctx; }, useContext: (ctx: Props) => ctx.v, memo: (f: unknown) => f,
    useState: (v: any) => { const s = slot(() => { const x: any = { v: typeof v === "function" ? v() : v }; x.set = (to: any) => { const next = typeof to === "function" ? to(x.v) : to; if (!Object.is(next, x.v)) { x.v = next; dirty = true; redo ||= drawing; } }; return x; }); return [s.v, s.set]; },
    useRef: (v: unknown) => slot(() => ({ current: v })), useMemo, useCallback: (f: unknown, deps?: unknown[]) => useMemo(() => f, deps),
    useEffect: (f: () => unknown, deps?: unknown[]) => { const s = slot(() => ({})); if (!same(s.deps, deps)) after.push(() => { s.deps = deps; if (typeof s.end === "function") s.end(); s.end = f(); }); },
  };
  const draw = (el: El, at: string): void => {
    if (Array.isArray(el)) return el.forEach((e, i) => draw(e, `${at}.${i}`));
    if (!el || typeof el !== "object") return;
    const { type, props } = el;
    if (type?.ctx) { const was = type.ctx.v; type.ctx.v = props.value; draw(props.children, `${at}/c`); type.ctx.v = was; return; }
    if (typeof type !== "function") { out.push({ type, props }); return draw(props.children, `${at}/${type}`); }
    const id = `${at}/${type.name}`, before = [mine, n] as const;
    if (!slots.has(id)) slots.set(id, []);
    // As React: what sets its own state while it is drawn is drawn again at once, before any effect.
    let made: El;
    const queued = after.length;
    do { mine = slots.get(id)!; n = 0; redo = false; after.length = queued; drawing = true; made = type(props); drawing = false; } while (redo);
    [mine, n] = before;
    draw(made, id);
  };
  const jsx = (type: unknown, props: Props) => ({ type, props }), any = new Proxy({}, { get: (_t, p) => String(p) });
  const sidebar = { Icon: "Icon", Tap: "Tap", Txt: "Txt", useLook: () => ({ c: any, theme: { radius: {} } }) };
  const load = (file: string, parts: Props): any => {
    const js = ts.transpileModule(readFileSync(new URL(`../../mobile/src/${file}`, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText, made = { exports: {} };
    const get = (name: string) => ({ react, "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" }, "react-native": { AppState: { addEventListener: () => ({ remove() {} }) }, Platform: { OS: "android" }, View: "View" }, "../sidebar": sidebar, ...parts } as Props)[name] ?? any;
    new Function("require", "module", "exports", js)(get, made, made.exports);
    return made.exports;
  };
  const host = load("fileReferences/FileReferencesHost.tsx", { "../../../shared/fileReferences/index.ts": named, "../../../shared/sessions/index.ts": sessionsModule, "./NamePage": { NamePage: "NamePage" } });
  const { RowView } = load("sessions/rows.tsx", { "../fileReferences": host });
  const { WithNamedFiles } = load("shell/Named.tsx", { "../fileReferences": { ...host, gateOf: named.gateOf }, "../sessions": { useChatSession: () => ({ session, now: session.getSnapshot() }) } });
  const files = new MockNamedFiles(k.world.desktop(IDS.studio)), refs = named.createFileReferences({ link: k.world.link }), opened: string[] = [], says = { lets: true, taken: 0 };
  files.trees.set("/shop", [treeAt("/shop", "main", { is_main: true })]);
  /** As the app after something happened: drawn until nothing more changes. */
  const show = async () => {
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setImmediate(r));
      if (!dirty && i > 25) break;
      dirty = false; out = []; after = [];
      draw(jsx(WithNamedFiles, { refs, at: { ref: { machine: IDS.studio, id: ENDING_CHATS.signIn }, project: { name: "shop" } }, desktop: "Studio", lets: says.lets, onTakenBack: () => { says.taken++; }, onOpen: (f: named.FileTarget) => { opened.push(f.path); }, onBrowse() {},
        children: session.getSnapshot().rows.filter((r) => r.k === "text").map((row) => jsx(RowView, { row, open: false, onOpen() {} })) }) as El, "app");
      for (const f of after) f();
    }
    return { taps: out.filter((x) => x.type === "Tap" && /^File named here/.test(x.props.label)), page: out.find((x) => x.type === "NamePage")?.props };
  };
  return { show, opened, says, again: () => { dirty = true; return show(); } };
}

test("files: a press opens one from a proven answer only, and a page opened before the turn changed opens none", async () => {
  const good = { status: "done", outcome: null };
  const bad = { "a reason that can't be read": { status: "done", outcome: { code: 7 } }, "a bare word": { status: "done", outcome: "crashed" }, "failed after a good result": { status: "error", outcome: { code: "restarted" } }, "a status that is new": { status: "paused", outcome: null }, "running after a good result": { status: "running", outcome: null } };
  for (const [name, change] of Object.entries(bad)) {
    const k = setup([{ prompt: "How does it round?", status: "done", events: [text(ANSWER), result(ANSWER, false)] }], { cwd: treeAt("/shop", "main", { is_main: true }).path });
    await k.sessions.chats(IDS.studio);
    await k.open();
    const s = await k.sessions.session(IDS.studio, ENDING_CHATS.signIn), app = phone(k, s);
    const turn = async (o: object) => { Object.assign(k.stored(), o); void s.open(); return app.show(); };
    const press = async () => { const { taps } = await app.show(); assert.equal(taps.length, 1, name); taps[0]!.props.onPress(); const { page } = await app.show(); assert.equal(page?.look?.k, "found", name); return page!; };
    // Well: two presses open the file.
    let page = await press();
    page.onTake(page.look.found.choices[0]);
    await app.show();
    assert.deepEqual(app.opened.splice(0), ["src/basket.ts"], name);
    // The page is open, and the phone reads that the turn changed. The last press comes after that was drawn, when there is no
    // page to press, or before, on the page that still stands there.
    for (const early of [false, true]) {
      app.says.taken = 0;
      page = await press();
      Object.assign(k.stored(), change);
      void s.open();
      for (let i = 0; i < 100 && s.getSnapshot().rows.some((r) => r.k === "text" && r.answer); i++) await new Promise((r) => setImmediate(r));
      if (early) page.onTake(page.look.found.choices[0]);
      const now = await app.show();
      assert.deepEqual([now.taps.length, now.page, app.opened, app.says.taken], [0, undefined, [], 1], `${name} ${early}`);
      await turn(good);
    }
    // The desktop refused this phone, or another machine answered for it: the open page goes, and no row is offered.
    page = await press();
    app.says.lets = false;
    page.onTake(page.look.found.choices[0]);
    const shut = await app.again();
    assert.deepEqual([shut.taps.length, shut.page, app.opened], [0, undefined, []], name);
    // Changed there, and nothing has read it here: the last press does, and opens nothing.
    app.says.lets = true;
    await app.again();
    page = await press();
    Object.assign(k.stored(), change);
    page.onTake(page.look.found.choices[0]);
    const late = await app.again();
    assert.deepEqual([late.taps.length, late.page, app.opened], [0, undefined, []], `${name}, unread`);
    // And from the start.
    const other = setup([{ prompt: "How does it round?", events: [text(ANSWER), result(ANSWER, false)], ...change }], { cwd: treeAt("/shop", "main", { is_main: true }).path });
    await other.sessions.chats(IDS.studio);
    await other.open();
    assert.equal((await phone(other, await other.sessions.session(IDS.studio, ENDING_CHATS.signIn)).show()).taps.length, 0, name);
  }
});

test("what wasn't carried on says so by the desktop's two sentences alone; words that only sound like them stay a failure", () => {
  const RELAYED = "The message came through another machine, and only that one knows if its device may still ask.", over = { state: "over", row: "desktop", next: null } as unknown as Parameters<typeof endingOf>[2];
  const cause = (message: string, more: object[] = []) => endingOf({ id: "t1", prompt: "x", ...failed("crashed") } as never, [{ type: "error", message }, ...more] as never, over)?.cause;
  assert.deepEqual([cause("Not carried on by itself: a paired device's message set this going. Its folder changed."), cause(RELAYED)], ["held", "held"]);
  assert.deepEqual([cause(`${RELAYED} PRIVATE`), cause(`I read: ${RELAYED}`), cause("The message came through another machine.")], ["crashed", "crashed", "crashed"]);
  assert.notEqual(cause(RELAYED, [result("The basket rounds down.", false)]), "held", "it did answer");
});
