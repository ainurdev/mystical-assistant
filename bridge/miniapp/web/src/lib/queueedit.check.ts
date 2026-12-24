// Run: node src/lib/queueedit.check.ts. Same file in both apps.
const kept = new Map<string, string>([["queue-edit:old", JSON.stringify({ item: "o", was: "a", text: "a, then b" })],
  ["queue-edit:bad", "{"], ["other", "x"]]);
Object.assign(globalThis, { localStorage: {
  get length() { return kept.size; }, key: (i: number) => [...kept.keys()][i] ?? null, getItem: (k: string) => kept.get(k) ?? null,
  setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) } });
const { allEdits, beginEdit, dropEdit, editNote, editOf, phaseOf, saveEdit, settle, typeEdit } = await import("./queueedit.ts");
import type { EditApi } from "./queueedit.ts";
import type { QueueRow } from "./queuerow.ts";

const eq = (got: unknown, want: unknown, what: string) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`FAIL: ${what}: ${JSON.stringify(got)}`);
};
const row = (text: string, id = "q"): QueueRow => ({ id, text, automatic: false, can: ["rewrite"] });
const no = (status: number, why?: string) => Object.assign(new Error(`no: ${why}`), { status, data: why ? { why } : {} });
/** A bridge with one row. `reply` decides what becomes of the answer. */
function world(first: string, reply: (save: () => void) => Promise<unknown> = async (save) => save()) {
  const w = { row: row(first) as QueueRow | null, calls: [] as string[][], down: false };
  const api: EditApi = {
    edit: (s, i, text, was) => { w.calls.push([s, i, text, was]); return reply(() => { if (w.row) w.row = { ...w.row, text }; }).then((r) => (r ?? { saved: i }) as { saved?: string }); },
    rows: async () => { if (w.down) throw new Error("down"); return w.row ? [w.row] : []; },
  };
  return { w, api };
}
const open = (text: string, was = "one") => { dropEdit("s"); beginEdit("s", row(was)); typeEdit("s", text); };

eq(allEdits().map(([s, e]) => [s, e.text]), [["old", "a, then b"]], "a reload brings your words back, and skips what it can't read");
eq(phaseOf(editOf("old")!, undefined, false), "unread", "not gone before the queue is read");
eq(phaseOf(editOf("old")!, undefined, true), "gone", "gone once it is");

{ const { w, api } = world("one");
  open("one\n\nand two ");
  eq(beginEdit("s", row("x", "other")), false, "changes aren't dropped for another row");
  eq([editOf("s")!.item, kept.has("queue-edit:s")], ["q", true], "and they're kept");
  eq([await saveEdit(api, "s", w.row ?? row("one"), true), w.calls, editOf("s"), kept.has("queue-edit:s")],
    [true, [["s", "q", "one\n\nand two", "one"]], null, false], "saved once, naming what it was made from, and put away"); }

{ const { w, api } = world("one");
  open(" one ");
  eq([await saveEdit(api, "s", w.row ?? row("one"), true), w.calls.length, editOf("s")], [true, 0, null], "the same words ask nothing of the bridge");
  open("   ");
  eq([await saveEdit(api, "s", w.row ?? row("one"), true), w.calls.length, editOf("s")?.text], [false, 0, "   "], "no words: not a save"); }

for (const why of ["gone", "changed", "automatic", "unsaved"]) {
  const { w, api } = world("one", async () => { throw no(why === "unsaved" ? 500 : 409, why); });
  open("mine");
  eq([await saveEdit(api, "s", w.row ?? row("one"), true), w.calls.length], [false, 1], `${why}: not saved, and not tried again`);
  eq([editOf("s")!.text, editOf("s")!.was, editOf("s")!.sent, editOf("s")!.busy, editOf("s")!.error],
    ["mine", "one", undefined, undefined, `no: ${why}`], `${why}: your words stay, with the reason`);
}

{ const { w, api } = world("one", async (save) => { save(); throw new Error("Failed to fetch"); });
  open("mine");
  eq([await saveEdit(api, "s", w.row ?? row("one"), true), w.calls.length, editOf("s")], [true, 1, null], "a lost reply to a save that landed: saved"); }

{ const { w, api } = world("one", async () => { throw no(502); });
  open("mine");
  eq([await saveEdit(api, "s", w.row ?? row("one"), true), editOf("s")!.text, /try again/.test(editOf("s")!.error ?? "")], [false, "mine", true], "one that didn't: says so");
  w.down = true;
  eq([await saveEdit(api, "s", w.row ?? row("one"), true), /may not be saved/.test(editOf("s")!.error ?? "")], [false, true], "and nothing to go by: says that");
  eq(phaseOf(editOf("s")!, row("mine"), true), "open", "it landed late: that's yours, not somebody's change");
  settle("s", row("mine"), true);
  eq(editOf("s"), null, "and the edit is done");
  open("mine"); await saveEdit(api, "s", w.row ?? row("one"), true); typeEdit("s", "mine, and more");
  settle("s", row("mine"), true);
  eq([editOf("s")!.was, editOf("s")!.text], ["mine", "mine, and more"], "typed on since: it goes on from there");
  open("mine"); await saveEdit(api, "s", w.row ?? row("one"), true);
  eq(/which words/.test(editNote(editOf("s")!, phaseOf(editOf("s")!, undefined, true)) ?? ""), true, "started after that: no claim either way"); }

{ const { w, api } = world("theirs");
  open("mine");
  eq(phaseOf(editOf("s")!, w.row!, true), "changed", "another window saved first");
  eq([await saveEdit(api, "s", w.row!, true), w.calls.length, editOf("s")!.text], [false, 0, "mine"], "Save and Ctrl+Enter don't put yours over it");
  eq([await saveEdit(api, "s", w.row!, true, true), w.calls], [true, [["s", "q", "mine", "theirs"]]], "replaced only by naming what it replaces"); }

open("one");
settle("s", row("theirs"), true);
eq([editOf("s")!.was, editOf("s")!.text], ["theirs", "theirs"], "nothing typed yet: it follows the row");
settle("s", undefined, false);
eq(!!editOf("s"), true, "an unread queue settles nothing");
settle("s", undefined, true);
eq(editOf("s"), null, "nothing of yours in it: it closes with its row");

{ let done = () => {};
  const { w, api } = world("one", (save) => new Promise((ok) => { done = () => { save(); ok(undefined); }; }));
  open("mine");
  const first = saveEdit(api, "s", row("one"), true), second = saveEdit(api, "s", row("one"), true);
  typeEdit("s", "typed while it saves");
  settle("s", undefined, true);
  eq([editOf("s")!.text, phaseOf(editOf("s")!, undefined, true)], ["mine", "open"], "while it saves, only its answer moves it");
  done();
  eq([await first, await second, w.calls.length], [true, false, 1], "a double press saves once"); }
for (const [what, r, ready] of [["the queue isn't read yet", row("one"), false], ["the row isn't known", undefined, true],
  ["the bridge doesn't say it can", { id: "q", text: "one" }, true], ["it can only do the old edit", { ...row("one"), can: ["steer", "edit"] as never }, true],
  ["it's a Butler update", { ...row("one"), automatic: true }, true], ["it's another row", row("one", "x"), true]] as [string, QueueRow | undefined, boolean][]) {
  const { w, api } = world("one");
  open("mine");
  eq([await saveEdit(api, "s", r, ready), await saveEdit(api, "s", r, ready, true), w.calls.length, editOf("s")!.text, kept.has("queue-edit:s")],
    [false, false, 0, "mine", true], `no save, and the words stay, when ${what}`);
}
eq(phaseOf(editOf("s")!, { id: "q", text: "one" }, true), "blocked", "a bridge without it is said plainly");
eq(/still here/.test(editNote(editOf("s")!, "blocked") ?? ""), true, "with the words kept");
dropEdit("s");
eq([beginEdit("s", { id: "q", text: "one" }), editOf("s")], [false, null], "and nothing opens there");

for (const [what, reply] of [["an old bridge's 404", async () => { throw no(404); }],
  ["an old bridge's 200 for something else", async () => ({ session_id: "s", items: [] })]] as [string, () => Promise<unknown>][]) {
  const { w, api } = world("one", reply);
  open("mine");
  eq([await saveEdit(api, "s", row("one"), true), w.calls.length, w.row!.text, editOf("s")!.text, !!editOf("s")!.error], [false, 1, "one", "mine", true], `${what} isn't a save`);
}
console.log("ok");
