/**
 * node --test contract/projectAppearance/appearance.check.ts
 *
 * answers.json is the independent side: real_answers.py got it from the real handlers. The mock is
 * held to it, and the book and the editor run over the mock. Everything in it is invented.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { LinkBytes, LinkRequest, NodeLink } from "../../shared/node/index.ts";
import * as a from "../../shared/projectAppearance/index.ts";
import { sha256, sizeOf } from "../../shared/projectAppearance/picture.ts";
import { createDemoWorld, IDS } from "../mock/index.ts";
import { addAppearance, demoLooks } from "./mock.ts";
import { PICTURES } from "./samples.ts";

interface Said { name: string; level: "run" | "work" | "admin"; method: "GET" | "POST"; path: string; sent?: any; status: number; body?: any; contentType?: string; base64?: string }
const kept = JSON.parse(readFileSync(new URL("./answers.json", import.meta.url), "utf8")) as { stored: Record<string, unknown>; name_only: Record<"before" | "after", Record<string, unknown>>; answers: Said[] };
const said = (name: string): Said => { const x = kept.answers.find((y) => y.name === name); assert.ok(x, name); return x; };
const val = <T>(r: a.EditResult<T>): T => { assert.ok(r.ok, r.ok ? "" : `${r.problem.kind}: ${r.problem.message}`); return r.value; };
const why = (r: a.EditResult<unknown>): string => (r.ok ? "ok" : r.problem.kind);
const isReview = (r: a.Review | string | null): a.Review => { assert.ok(r && typeof r === "object", String(r)); return r; };
const YES = { confirmed: true } as const, S = IDS.studio, L = IDS.laptop;
const tick = async (n = 40) => { for (let i = 0; i < n; i++) await new Promise((ok) => setImmediate(ok)); };

function demo(wrap: (l: NodeLink) => NodeLink = (l) => l) {
  const world = createDemoWorld({ latencyMs: 0, paired: ["studio", "laptop", "attic", "tower"] }), looks = addAppearance(world);
  const book = a.createAppearanceBook(wrap(world.link)), editor = a.createAppearanceEditor(book);
  const get = (nodeId: string, path: string) => book.link.request({ nodeId, method: "GET", path });
  const hello = async (id: string) => { await get(id, "/node/info"); await get(id, "/node/api/projects"); };
  const posts = () => world.traffic.filter((r) => r.method === "POST");
  const logos = () => world.traffic.filter((r) => r.path.includes("project-mark/logo/")).length;
  return { world, book, editor, get, hello, posts, logos, studio: looks.get(S)!, laptop: looks.get(L)! };
}
const rename = (d: ReturnType<typeof demo>, s: a.Sheet, name: string | null) => isReview(d.editor.review(s, { what: "name", name }));

test("A01 the mock answers what the real handlers did, field for field", async () => {
  const world = createDemoWorld({ latencyMs: 0, paired: ["studio"] }), d = world.desktop(S);
  d.spec.projects = ["/labs/shop", "/notes", "/shop"]; d.spec.names = {};
  addAppearance(world, { [S]: { tracked: demoLooks()[S]!.tracked!, remotes: { "/shop": "you/shop" }, stored: [PICTURES.dropped.logo] } });
  const skip = ["other settings", "a dropped logo", "a colour on the dropped logo", "an icon over the dropped logo", "the dropped logo", "the dropped logo after", "a git level", "a name beside a mark and a git level", "git level after the name", "list after the name"];
  for (const x of kept.answers.filter((y) => !skip.includes(y.name))) {
    d.setLevel(x.level);
    const got = d.handle({ deviceId: d.device!.id, route: "lan" }, x.method, x.path, x.sent);
    assert.equal(got.status, x.status, x.name);
    if (x.base64) assert.deepEqual(got.bytes, { contentType: x.contentType, base64: x.base64 }, x.name);
    else if (x.path.endsWith("/projects")) {
      const b = got.body as any, m = x.name === "list at the end" ? null : x.body.marks;
      assert.deepEqual([b.base, b.names, b.remotes], [x.body.base, x.body.names, x.body.remotes], x.name);
      if (m) assert.deepEqual(b.marks, m, x.name);
    } else assert.deepEqual(got.body, x.body, x.name);
  }
  for (const r of a.APPEARANCE_ROUTES.filter((y) => y.level === "admin")) for (const lv of ["run", "work"]) {
    const x = kept.answers.find((y) => y.level === lv && y.method === r.method && y.path.includes(r.path.replace("/*", "")));
    assert.equal(x?.status, 403, `${r.path} at ${lv}`);
  }
});

test("A02 what the real desktop does behind a yes: other settings stay, a dropped logo goes, both in one is half done", () => {
  assert.deepEqual(kept.stored, { run_cmd: "npm run invented", prod_url: "https://shop.example.com", hidden: "1", name: "Corner shop", mark: { kind: "icon", icon: "anchor" } });
  assert.equal(said("the dropped logo").status, 200);
  assert.equal(said("the dropped logo after").status, 404);
  assert.equal(said("a good name with a bad mark").status, 400);
  assert.equal(said("list at the end").body.names["/shop"], "Half done");
  assert.equal(said("a long name").body.name.length, 60);
});

test("A03 a mark is read field by field, and what isn't known is never taken for known", () => {
  assert.equal(a.readMark(null), null);
  assert.deepEqual(a.readMark({ kind: "icon", icon: "rocket", color: "var(--acc)", source: "pick" }), { kind: "icon", icon: "rocket", color: "var(--acc)", machine: true });
  for (const bad of [7, [], { kind: "video" }, { kind: "icon" }, { kind: "logo" }, { kind: "logo", logo: "https://example.com/x.png" }, { kind: "logo", repo: "../x.png" }, { kind: "letters", color: "red;}" }, { kind: "letters", glow: 1 }]) assert.equal(a.readMark(bad)?.odd, true, JSON.stringify(bad));
  const l = a.readListing({ projects: ["/constructor", 5, "nope", "/shop"], names: JSON.parse('{"/shop":"X","/gone":"Y"}'), marks: {} })!;
  assert.deepEqual([...l.entries.keys()], ["/constructor", "/shop"]);
  assert.equal(l.entries.get("/constructor")!.given, null);
  assert.equal(a.readListing({ projects: "all" }), null);
  for (const [name, is] of [["top-cbr-mux", "TC"], ["shop", "SH"], ["", "?"], ["🇳🇱 Shop", "🇳🇱"], ["👩🏽‍💻 lab", "👩🏽‍💻"], ["é", "É"], ["---", "?"], ["3 bikes", "3B"], ["x".repeat(5000), "XX"]] as const) assert.equal(a.letters(name), is, name.slice(0, 20));
});

test("A04 a picture counts only when its bytes are the ones named, and small enough", async () => {
  for (const n of [0, 1, 55, 56, 63, 64, 65, 119, 200_001]) { const b = new Uint8Array(n).map((_, i) => i * 7); assert.equal(await sha256(b), createHash("sha256").update(b).digest("hex"), String(n)); }
  const { icon, art } = PICTURES;
  assert.equal((await a.proveLogo(icon.logo, icon.base64)).ok, true);
  const no = async (logo: string, b64: string) => { const r = await a.proveLogo(logo, b64); return r.ok ? "ok" : r.why; };
  const named = (b: Buffer, ext: string) => `${createHash("sha256").update(b).digest("hex")}.${ext}`;
  assert.equal(await no(icon.logo, art.base64), "damaged");
  assert.equal(await no(icon.logo.replace("png", "jpg"), icon.base64), "damaged");
  assert.equal(await no(icon.logo, "<svg onload=x>"), "damaged");
  const bomb = Buffer.from(icon.base64, "base64"); bomb.writeUInt32BE(30_000, 16); bomb.writeUInt32BE(30_000, 20);
  assert.equal(await no(named(bomb, "png"), bomb.toString("base64")), "too_big");
  assert.equal(await no(icon.logo, "A".repeat(a.LOGO_BYTES * 2)), "too_big");
  const moving = Buffer.alloc(40); moving.write("RIFF"); moving.write("WEBPVP8X", 8); moving[20] = 2;
  assert.equal(sizeOf(moving), null);
});

test("A05 the book asks for no list, tells desktops apart, and loads a picture once however often it is drawn", async () => {
  const d = demo();
  await d.hello(S); d.world.desktop(L).setLevel("admin"); await d.hello(L);
  const asked = d.world.traffic.length;
  assert.equal(d.book.mark(S, "/shop")?.repo, "icon.png");
  assert.equal(d.book.mark(L, "/shop")?.logo, PICTURES.dropped.logo);
  for (let i = 0; i < 30; i++) d.book.want(S, PICTURES.icon.logo)();
  const drop = d.book.want(S, PICTURES.icon.logo);
  await tick(); drop();
  assert.equal(d.book.picture(S, PICTURES.icon.logo).state, "ready");
  for (let i = 0; i < 30; i++) d.book.want(S, PICTURES.icon.logo)();
  await tick();
  assert.equal(d.world.traffic.length, asked + 1);
  assert.equal(d.book.picture(L, PICTURES.icon.logo).state, "waiting", "one desktop's picture isn't the other's");
  assert.deepEqual(d.book.picture(S, PICTURES.line.logo), { state: "none", why: "svg" });
  d.book.want(S, PICTURES.line.logo); await tick();
  assert.equal(d.logos(), 1);
  const same = d.book.mark(S, "/shop"); await d.get(S, "/node/api/projects");
  assert.equal(d.book.mark(S, "/shop"), same, "an unchanged list draws nothing anew");
});

test("A06 no access, no native bytes, a missing or silent picture: letters, and no storm of asking", async () => {
  const d = demo();
  await d.hello(L); // at work
  d.book.want(L, PICTURES.dropped.logo); await tick();
  assert.deepEqual([d.book.picture(L, PICTURES.dropped.logo), d.logos()], [{ state: "none", why: "level" }, 0]);
  const plain = demo((l) => ({ request: l.request }));
  await plain.hello(S);
  assert.deepEqual(plain.book.picture(S, PICTURES.icon.logo), { state: "none", why: "app" });
  await d.hello(S);
  const gone = `${"0".repeat(64)}.png`;
  d.book.want(S, gone); await tick(); d.book.want(S, gone); await tick();
  assert.deepEqual([d.book.picture(S, gone), d.logos()], [{ state: "none", why: "gone" }, 1]);
  let tries = 0;
  const deaf = demo((l) => ({ request: l.request, bytes: async () => { tries++; throw Object.assign(new Error("x"), { code: "no_reply" }); } }));
  await deaf.hello(S);
  for (let i = 0; i < 8; i++) { deaf.book.want(S, PICTURES.icon.logo); await tick(8); await deaf.get(S, "/node/api/projects"); }
  assert.deepEqual([tries, deaf.book.picture(S, PICTURES.icon.logo)], [3, { state: "none", why: "offline" }]);
  deaf.book.retry(S); deaf.book.want(S, PICTURES.icon.logo); await tick(8);
  assert.equal(tries, 4);
});

test("A07 a late picture or list of an ended pairing or access is dropped", async () => {
  const held: ((v: LinkBytes) => void)[] = [];
  const d = demo((l) => ({ request: l.request, bytes: () => new Promise((ok) => { held.push(ok); }) }));
  const answer: LinkBytes = { status: 200, contentType: "image/png", base64: PICTURES.icon.base64 };
  await d.hello(S); d.book.want(S, PICTURES.icon.logo); d.book.forget(S); held[0]!(answer); await tick();
  assert.deepEqual([d.book.mark(S, "/shop"), d.book.picture(S, PICTURES.icon.logo).state], [null, "waiting"]);
  await d.hello(S); d.book.want(S, PICTURES.icon.logo); d.world.desktop(S).setLevel("run"); await d.get(S, "/node/info"); held[1]!(answer); await tick();
  assert.deepEqual(d.book.picture(S, PICTURES.icon.logo), { state: "none", why: "level" });
  d.world.desktop(S).removeDevice(); await d.get(S, "/node/api/projects");
  assert.equal(d.book.mark(S, "/shop"), null, "its own word that this phone is off its list empties it");
  // Two lists that overtake each other.
  const waits: ((l: () => void) => void)[] = [], later = demo((l) => ({ ...l, request: async (r: LinkRequest) => { const got = await l.request(r); if (r.path.endsWith("/projects")) await new Promise<void>((ok) => { waits.push((f) => { f(); ok(); }); }); return got; } }));
  const first = later.get(S, "/node/api/projects"); await tick();
  later.studio.marks["/shop"] = { kind: "icon", icon: "rocket" };
  const second = later.get(S, "/node/api/projects"); await tick();
  waits[1]!(() => {}); await second; waits[0]!(() => {}); await first;
  assert.equal(later.book.mark(S, "/shop")?.icon, "rocket");
});

test("A08 a name: one field to one project on one desktop, read back, the rest untouched", async () => {
  const d = demo(); d.world.desktop(L).setLevel("admin");
  const s = val(await d.editor.read(S, "/shop")), twin = JSON.stringify([d.laptop.names, d.laptop.marks]), other = JSON.stringify(d.studio.other);
  const r = rename(d, s, "  Corner shop  ");
  assert.deepEqual([r.from, r.to, r.body], ["Shop", "Corner shop", { project: "/shop", name: "Corner shop" }]);
  const end = val(await d.editor.confirm(r, YES));
  assert.deepEqual([end.seen, end.sheet?.given, end.sheet?.key], [true, "Corner shop", "/shop"]);
  assert.deepEqual(d.posts().map((p) => [p.nodeId, p.path, p.body]), [[S, "/node/api/project/settings", r.body]]);
  assert.deepEqual([JSON.stringify([d.laptop.names, d.laptop.marks]), JSON.stringify(d.studio.other)], [twin, other]);
  assert.equal(why(await d.editor.confirm(r, YES)), "invalid", "a review is spent");
  assert.equal(val(await d.editor.confirm(rename(d, end.sheet!, null), YES)).sheet?.given, null);
  assert.equal(d.studio.names["/shop"], undefined);
  assert.equal(d.editor.review(s, { what: "name", name: "Shop" }), null);
  for (const bad of ["", "x".repeat(61), "a\nb", "abc‮gnp", "\ud83d"]) assert.equal(typeof d.editor.review(s, { what: "name", name: bad }), "string", bad);
  assert.equal(rename(d, s, "🧵".repeat(60)).to.length, 120);
  assert.equal(rename(d, s, "notes").twin, true);
});

test("A09 a mark: colour alone keeps the picture, and the review says what is lost", async () => {
  const d = demo(); d.world.desktop(L).setLevel("admin");
  const s = val(await d.editor.read(S, "/shop"));
  const tint = isReview(d.editor.review(s, { what: "mark", mark: { kind: "logo", color: "#FF7AD9" } }));
  assert.deepEqual([tint.body, tint.endsAuto, tint.dropsLogo], [{ project: "/shop", mark: { kind: "logo", repo: "icon.png", color: "#ff7ad9" } }, true, false]);
  const now = val(await d.editor.confirm(tint, YES));
  assert.equal(now.seen, true);
  const back = isReview(d.editor.review(now.sheet!, { what: "mark", mark: { kind: "letters" } }));
  assert.equal(back.body.mark, null);
  assert.equal(val(await d.editor.confirm(back, YES)).seen, true);
  assert.deepEqual(d.studio.marks["/shop"], { kind: "letters" });
  const mine = val(await d.editor.read(L, "/shop"));
  const swap = isReview(d.editor.review(mine, { what: "mark", mark: { kind: "icon", icon: "rocket" } }));
  assert.equal(swap.dropsLogo, true);
  assert.match(a.effects(swap, "Laptop").join(" "), /deletes its copy/);
  assert.equal(isReview(d.editor.review(mine, { what: "mark", mark: { kind: "logo", color: "var(--ok)" } })).dropsLogo, false);
  const styled = isReview(d.editor.review(val(await d.editor.read(S, "/notes")), { what: "mark", mark: { kind: "letters" } }));
  assert.equal(styled.takesOver, true);
  assert.deepEqual(val(await d.editor.pictures(val(await d.editor.read(S, "/shop")))).map((p) => p.path), ["icon.png", "art/logo-line.svg", "art/logo.png"]);
  assert.equal(d.logos(), 0, "listing pictures loads none");
  assert.equal(typeof d.editor.review(s, { what: "mark", mark: { kind: "logo", repo: "/etc/x.png" } }), "string");
  d.studio.marks["/shop"] = { kind: "icon", icon: "rocket", glow: true };
  assert.match(String(d.editor.review(val(await d.editor.read(S, "/shop")), { what: "mark", mark: { kind: "letters" } })), /doesn't know/);
});

test("A10 anything that moved since the review stops it, with nothing sent", async () => {
  type D = ReturnType<typeof demo>;
  const moves: [string, (d: D) => unknown, string][] = [
    ["renamed there", (d) => { d.studio.names["/shop"] = "Else"; }, "changed"],
    ["another picture there", (d) => { d.studio.look.tracked!["/shop"]![0]!.logo = PICTURES.art.logo; }, "changed"],
    ["another repository in that folder", (d) => { d.studio.look.remotes!["/shop"] = "you/other"; }, "changed"],
    ["the project left the list", (d) => { d.world.desktop(S).spec.projects = ["/notes"]; }, "changed"],
    ["access taken", (d) => d.world.desktop(S).setLevel("work"), "access"],
    ["phone removed", (d) => d.world.desktop(S).removeDevice(), "refused"],
    ["unpaired here", (d) => d.book.forget(S), "changed"],
    ["offline", (d) => d.world.down.add("lan"), "unreachable"],
    ["another machine there", (d) => d.world.impostors.add(S), "wrong_machine"],
  ];
  for (const [name, move, is] of moves) {
    const d = demo(); await d.hello(S);
    const r = rename(d, val(await d.editor.read(S, "/shop")), "Corner shop");
    move(d);
    assert.equal(why(await d.editor.confirm(r, YES)), is, name);
    assert.equal(d.posts().length, 0, name);
  }
});

test("A11 no answer is not known, never sent again; a refusal or an old desktop changed nothing", async () => {
  for (const what of ["reply", "request"] as const) {
    const d = demo(), r = rename(d, val(await d.editor.read(S, "/shop")), "Corner shop");
    d.world.lose(what);
    assert.equal(why(await d.editor.confirm(r, YES)), "uncertain", what);
    assert.equal(why(await d.editor.confirm(r, YES)), "invalid", what);
    assert.equal(d.posts().length, 1, what);
    assert.equal(val(await d.editor.read(S, "/shop")).given, what === "reply" ? "Corner shop" : "Shop");
  }
  const ends: [string, { status: number; body: unknown }, string][] = [
    ["502 after it went on", { status: 502, body: { error: "not answering" } }, "uncertain"], ["200 without sense", { status: 200, body: { hm: 1 } }, "uncertain"], ["200 and no JSON", { status: 200, body: null }, "uncertain"],
    ["403", { status: 403, body: { error: "no" } }, "access"], ["400", { status: 400, body: { error: "invalid project" } }, "invalid"], ["field ignored", { status: 200, body: { ok: true } }, "unavailable"],
  ];
  for (const [name, reply, is] of ends) {
    const d = demo(), r = rename(d, val(await d.editor.read(S, "/shop")), "Corner shop");
    d.studio.instead = { fits: (m) => m === "POST", reply };
    assert.equal(why(await d.editor.confirm(r, YES)), is, name);
    assert.equal(d.posts().length, 1, name);
  }
  const old = val(await demo().editor.read(IDS.tower, "/archive"));
  assert.equal(old.can.mark, false);
});

test("A12 it said yes and its list says otherwise: that isn't called saved; two taps are one write", async () => {
  const d = demo(), s = val(await d.editor.read(S, "/shop")), r = rename(d, s, "Corner shop"), r2 = rename(d, s, "Other");
  d.studio.instead = { fits: (m) => m === "POST", reply: { status: 200, body: { ok: true, name: "Corner shop" } } };
  const both = await Promise.all([d.editor.confirm(r, YES), d.editor.confirm(r2, YES)]);
  assert.deepEqual([both[0].ok && both[0].value.seen, why(both[1])], [false, "conflict"]);
  assert.equal(d.posts().length, 1);
  assert.equal(why(await d.editor.confirm({ ...r2 }, YES)), "invalid", "a copy was never reviewed");
});

test("A13 what a person reads names the desktop and never holds a raw error with an address", () => {
  const kinds: a.EditProblem[] = [{ kind: "unreachable", message: "10.0.0.7:8792" }, { kind: "uncertain", message: "10.0.0.7" }, { kind: "wrong_machine", message: "10.0.0.7" }, { kind: "address", message: "10.0.0.7" }, { kind: "not_paired", message: "10.0.0.7" }, { kind: "desktop", message: "10.0.0.7" }, { kind: "access", message: "10.0.0.7" }];
  for (const p of kinds) { const t = a.sayEditProblem(p, "Studio"); assert.match(t, /Studio/); assert.doesNotMatch(t, /10\.0/); }
  assert.match(a.SCOPE("Studio"), /The folder, its files/);
});

test("A14 before a yes the review says that an uploaded logo's last copy goes, or that the automatic icon does, and nothing was sent", async () => {
  const d = demo(); d.world.desktop(L).setLevel("admin");
  const upload = val(await d.editor.read(L, "/shop")), auto = val(await d.editor.read(S, "/shop"));
  const LAST = "Laptop then deletes its copy of the logo that is there now, unless another project uses it. This phone can't bring it back.";
  const AUTO = "Until now the desktop showed the repository's own icon by itself. After this it no longer picks one, and there is no way back to that. You can still choose the picture from the repository.";
  for (const mark of [{ kind: "letters" }, { kind: "icon", icon: "rocket" }, { kind: "logo", repo: "art/logo.png" }] as a.MarkWish[]) {
    assert.deepEqual(a.effects(isReview(d.editor.review(upload, { what: "mark", mark })), "Laptop"), [LAST], mark.kind);
    assert.deepEqual(a.effects(isReview(d.editor.review(auto, { what: "mark", mark })), "Studio"), [AUTO], mark.kind);
  }
  assert.deepEqual([d.posts().length, d.laptop.stored.has(PICTURES.dropped.logo)], [0, true]);
});

test("A15 a name alone leaves the mark, the other settings and the Git level", async () => {
  const { before, after } = kept.name_only;
  assert.deepEqual(after, { ...before, name: "Name alone" });
  assert.deepEqual([before.mark, before.run_cmd, before.hidden], [{ kind: "icon", icon: "anchor" }, "npm run invented", "1"]);
  assert.deepEqual([said("git level after the name").body.project, said("git level after the name").body.source], ["commit", "project"]);
  assert.deepEqual(said("list after the name").body.marks, said("list at the end").body.marks);
  const d = demo(); d.world.desktop(L).setLevel("admin");
  const marks = JSON.stringify(d.laptop.marks), other = JSON.stringify(d.laptop.other);
  assert.equal(val(await d.editor.confirm(rename(d, val(await d.editor.read(L, "/shop")), "Name alone"), YES)).seen, true);
  assert.deepEqual([JSON.stringify(d.laptop.marks), JSON.stringify(d.laptop.other), d.laptop.stored.size], [marks, other, 1]);
  assert.deepEqual(Object.keys(d.posts()[0]!.body as object), ["project", "name"]);
});

test("A16 a delayed picture shows on no other desktop, and not after a refusal of anything else", async () => {
  const held: { nodeId: string; path: string; ok: (v: LinkBytes) => void }[] = [];
  const d = demo((l) => ({ request: l.request, bytes: (r) => new Promise((ok) => { held.push({ ...r, ok }); }) }));
  const good: LinkBytes = { status: 200, contentType: "image/png", base64: PICTURES.icon.base64 }, logo = PICTURES.icon.logo;
  // The same name, key and logo on both: only the desktop differs.
  d.world.desktop(L).setLevel("admin"); d.laptop.marks["/shop"] = { kind: "logo", logo }; d.laptop.stored.add(logo);
  await d.hello(S); await d.hello(L);
  assert.deepEqual([d.studio.names["/shop"], d.book.mark(S, "/shop")?.logo], [d.laptop.names["/shop"], d.book.mark(L, "/shop")?.logo]);
  d.book.want(S, logo)(); d.book.want(L, logo); // left Studio's for Laptop's while Studio's was on its way
  held.find((h) => h.nodeId === S)!.ok(good); await tick();
  assert.deepEqual([d.book.picture(S, logo).state, d.book.picture(L, logo).state], ["ready", "waiting"]);
  // Laptop refuses another picture, a list of pictures or a save before it answers this one.
  const other = PICTURES.art.logo;
  d.book.want(L, other); held.find((h) => h.nodeId === L && h.path.endsWith(other))!.ok({ status: 403, body: { error: "no" } }); await tick();
  held.find((h) => h.nodeId === L && h.path.endsWith(logo))!.ok(good); await tick();
  assert.deepEqual([d.book.picture(L, logo).state, d.book.picture(S, logo).state], ["waiting", "ready"]);
  const n = held.length; d.book.want(L, logo); assert.equal(held.length, n, "nothing is asked until it says who this phone is");
  for (const act of ["pictures", "save"] as const) {
    const s = val(await d.editor.read(S, "/shop"));
    assert.equal(d.book.picture(S, logo).state, "ready");
    const r = rename(d, s, `By ${act}`);
    d.studio.instead = { fits: (m, sub) => sub === (act === "save" ? "project/settings" : "project-mark/repo"), reply: { status: 403, body: { error: "no" } } };
    assert.equal(why(act === "save" ? await d.editor.confirm(r, YES) : await d.editor.pictures(s)), "access");
    assert.equal(d.book.picture(S, logo).state, "waiting", act);
    await d.get(S, "/node/info"); d.book.want(S, logo); held.at(-1)!.ok(good); await tick();
  }
});
