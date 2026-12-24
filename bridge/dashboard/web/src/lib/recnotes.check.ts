// Run: node bridge/dashboard/web/src/lib/recnotes.check.ts
// A note's draft is never lost: not to a refetch, a stale save, a failure or a Start right after typing.
import assert from "node:assert/strict";
import { changed, clash, current, draftOf, noteKey, NOTE_MAX, onDrafts, openDraft, saveNotes, setDraft, takesNotes, tidyNote } from "./recnotes.ts";
import type { Rec, RecCards } from "./recs.ts";

const disk = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
  getItem: (k: string) => disk.get(k) ?? null, setItem: (k: string, v: string) => void disk.set(k, v), removeItem: (k: string) => void disk.delete(k) } });

const rec = (o: Partial<Rec> = {}): Rec => ({ id: "r1", title: "T", brief: "", why: "", flow: "", project: "/shop", node_name: "", after: "",
  state: "open", sources: [], task: null, note: "", note_rev: 0,
  origin: { known: true, chat: "c", chat_title: "", at: 1, task: null, finding: null }, ...o });
const cards = (...rows: Rec[]): RecCards => ({ cards: [{ id: "k", rows }], can_start: true });
const key = noteKey("s", "r1");

assert.equal(tidyNote("  a\r\n\r\n  b\n"), "a\n\n  b", "lines stay, the ends go");
assert.ok(takesNotes(rec()) && !takesNotes({ note: undefined }), "a bridge from before notes offers none");

let told = 0;
const off = onDrafts(() => { told++; });
setDraft(key, { ...openDraft(rec()), text: "typed" });
assert.equal(told, 1);
off();
assert.match(disk.get("hud-rec-note:s:r1") ?? "", /typed/, "a reload finds it");
disk.set("hud-rec-note:s:r9", JSON.stringify({ text: "from before the reload", from: "", rev: 0 }));
assert.equal(draftOf("s:r9")?.text, "from before the reload");
disk.set("hud-rec-note:s:r8", "{broken");
assert.equal(draftOf("s:r8"), null);

// A newer note elsewhere.
const typed = { text: "mine", from: "", rev: 0 };
assert.ok(changed(typed, rec()) && !clash(typed, rec()));
assert.ok(clash(typed, rec({ note: "theirs", note_rev: 1 })), "both changed: you pick");
assert.equal(clash({ ...typed, rev: 1 }, rec({ note: "theirs", note_rev: 1 })), false, "Keep mine writes over it");
assert.equal(clash(typed, rec({ note: "mine", note_rev: 1 })), false, "the same words are no clash");
assert.equal(current({ text: "", from: "", rev: 0 }, rec({ note: "theirs", note_rev: 1 })).text, "theirs", "an untouched editor follows");
assert.deepEqual(current({ text: "mine, more", from: "", rev: 0, sent: "mine" }, rec({ note: "mine", note_rev: 1 })),
  { text: "mine, more", from: "mine", rev: 1 }, "a save whose answer was lost is no clash");
assert.equal(current({ ...typed, rev: 2 }, rec({ note: "old", note_rev: 1 })).text, "mine", "an older read changes nothing");

// Saving.
const posts: [string, string, number][] = [];
const ok = async (id: string, text: string, rev: number) => { posts.push([id, text, rev]); return cards(rec({ id, note: text, note_rev: rev + 1 })); };
setDraft(key, { ...openDraft(rec()), text: "one\ntwo " });
const r2 = rec({ id: "r2", note: "kept", note_rev: 3 });
setDraft(noteKey("s", "r2"), openDraft(r2));
await saveNotes("s", [rec(), r2, rec({ id: "r3" })], ok);
assert.deepEqual(posts, [["r1", "one\ntwo", 0]], "only what changed is saved");
assert.ok(!draftOf(key) && !draftOf(noteKey("s", "r2")) && !disk.has("hud-rec-note:s:r1"), "a saved draft is over");

setDraft(key, { ...openDraft(rec()), text: "first" });
await saveNotes("s", [rec()], async (id, text, rev) => { setDraft(key, { ...draftOf(key)!, text: "first and more" }); return ok(id, text, rev); });
assert.deepEqual(draftOf(key), { text: "first and more", from: "first", rev: 1 }, "typed on while it saved");

setDraft(key, { ...openDraft(rec()), text: "keep me" });
await assert.rejects(saveNotes("s", [rec()], async () => { throw new Error("offline"); }), /offline/);
assert.equal(draftOf(key)?.text, "keep me", "a failed save keeps it");
await assert.rejects(saveNotes("s", [rec({ note: "theirs", note_rev: 1 })], ok), /Pick which/);
assert.equal(draftOf(key)?.text, "keep me");
setDraft(key, { ...openDraft(rec()), text: "x".repeat(NOTE_MAX + 1) });
await assert.rejects(saveNotes("s", [rec()], ok), /1 characters too long/);
assert.equal(draftOf(key)?.text.length, NOTE_MAX + 1, "too long is said, never cut");
