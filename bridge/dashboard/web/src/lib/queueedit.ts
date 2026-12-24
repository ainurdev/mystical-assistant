/** Editing a prompt of yours while it waits in the queue. Same file in both apps.
 *
 *  What you're typing lives here, one edit per chat, and in localStorage: the row it belongs to
 *  can start, be removed or change under you, and you can switch chats or reload, and your words
 *  are still there when you look. They leave only when they're saved or you drop them.
 *
 *  An edit is never sent as a prompt from here. The bridge takes it only for a row that still waits
 *  with the words you started from (`was`), and says so when it doesn't. A reply that never came
 *  says nothing either way: `sent` keeps what was tried, and the row's own words settle it.
 *
 *  Every save, not just the pencil, needs a row that is there now and says it takes "rewrite"; and
 *  only a reply that names the prompt as saved counts as one. A bridge from before "rewrite" passes neither. */
import { may, type QueueRow } from "./queuerow.ts";

export interface QueueEdit {
  item: string;
  was: string;            // the row's words when you began, or as you last saw them
  text: string;
  sent?: string;          // a save of these words is on its way, or got no clear answer
  busy?: boolean;
  error?: string;
  fresh?: boolean;        // just opened by hand: take the focus
}

/** open: go on · changed: the row has other words now · gone: it doesn't wait any more ·
 *  unread: the queue isn't known yet · blocked: the bridge doesn't take new words for it */
export type EditPhase = "open" | "changed" | "gone" | "unread" | "blocked";

export interface EditApi {
  edit: (session: string, item: string, text: string, was: string) => Promise<{ saved?: string }>;
  rows: (session: string) => Promise<QueueRow[]>;
}

const KEY = "queue-edit:";
const edits = new Map<string, QueueEdit>();
const subs = new Set<() => void>();
let all: [string, QueueEdit][] = [];

try {
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!k?.startsWith(KEY)) continue;
    try {
      const e = JSON.parse(localStorage.getItem(k) ?? "") as Partial<QueueEdit>;
      if (typeof e.item === "string" && typeof e.was === "string" && typeof e.text === "string")
        edits.set(k.slice(KEY.length), { item: e.item, was: e.was, text: e.text, ...(typeof e.sent === "string" ? { sent: e.sent } : {}) });
    } catch { /* not ours to read */ }
  }
} catch { /* no storage here: edits last as long as the page */ }
all = [...edits];

function put(session: string, e: QueueEdit | null): void {
  if (e) edits.set(session, e); else edits.delete(session);
  all = [...edits];
  try {
    if (e) localStorage.setItem(KEY + session, JSON.stringify({ item: e.item, was: e.was, text: e.text, sent: e.sent }));
    else localStorage.removeItem(KEY + session);
  } catch { /* full, or none: it stays in memory */ }
  subs.forEach((f) => f());
}

export const onEdits = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export const editOf = (session: string | null | undefined): QueueEdit | null => (session && edits.get(session)) || null;
/** Every open edit, by chat (the Mini App lists all chats at once). */
export const allEdits = () => all;

export const dirty = (e: QueueEdit): boolean => e.text.trim() !== e.was.trim();

/** Open the editor on a row. An edit with changes in it isn't dropped for another. */
export function beginEdit(session: string, row: QueueRow): boolean {
  const e = edits.get(session);
  if (e && (e.busy || dirty(e))) return e.item === row.id;
  if (!may(row, "rewrite")) return false;
  put(session, { item: row.id, was: row.text, text: row.text, fresh: true });
  return true;
}
export function typeEdit(session: string, text: string): void {
  const e = edits.get(session);
  if (e && !e.busy) put(session, { ...e, text, error: undefined, fresh: false });
}
export function focused(session: string): void {
  const e = edits.get(session);
  if (e?.fresh) put(session, { ...e, fresh: false });
}
export const dropEdit = (session: string): void => put(session, null);

/** `row`: the edit's row while it waits. `ready`: the queue has been read, so no row means it's gone. */
export function phaseOf(e: QueueEdit, row: QueueRow | undefined, ready: boolean): EditPhase {
  if (e.busy) return "open";
  if (!ready) return "unread";
  if (!row) return "gone";
  if (!may(row, "rewrite")) return "blocked";
  return row.text !== e.was && row.text !== e.sent && dirty(e) ? "changed" : "open";
}

/** Bring an edit in line with what the queue says now. Call it whenever either changes. */
export function settle(session: string, row: QueueRow | undefined, ready: boolean): void {
  const e = edits.get(session);
  if (!e || e.busy || !ready) return;
  if (!row) {
    if (!dirty(e)) put(session, null);          // nothing of yours in it
  } else if (e.sent !== undefined && row.text === e.sent) {
    // The save with no answer did land. Words typed since go on from there.
    put(session, e.text.trim() === e.sent ? null : { ...e, was: row.text, sent: undefined, error: undefined });
  } else if (row.text !== e.was && !dirty(e)) {
    put(session, { ...e, was: row.text, text: row.text });
  }
}

const NO_SUPPORT = "This Mystical can't change a prompt that's waiting. Your changes are still here, and the prompt is as it was.";

/** The bridge read the request and answered no: nothing was written. */
function refusal(x: unknown): string | null {
  const e = x as { status?: number; data?: { why?: unknown }; message?: string } | null;
  if (e?.status === 404) return NO_SUPPORT;
  const no = typeof e?.data?.why === "string" || (!!e?.status && e.status >= 400 && e.status < 500);
  return no ? e?.message || "Your changes weren't saved." : null;
}

/** Save to `row`, the edit's row as it is on screen. True when it's saved. `replace`: you were shown
 *  the row's newer words and chose to put yours over them; nothing else may do that. */
export async function saveEdit(api: EditApi, session: string, row: QueueRow | undefined, ready: boolean, replace = false): Promise<boolean> {
  const e = edits.get(session);
  const text = e?.text.trim();
  if (!e || e.busy || !text || !row || row.id !== e.item) return false;
  const phase = phaseOf(e, row, ready);
  if (phase !== (replace ? "changed" : "open")) return false;
  const was = replace ? row.text : e.was;
  if (text === was) { put(session, null); return true; }
  const now = { ...e, was, sent: text, error: undefined, fresh: false };
  put(session, { ...now, busy: true });
  try {
    const got = await api.edit(session, e.item, text, was);
    if (got?.saved === e.item) { put(session, null); return true; }
  } catch (x) {
    const no = refusal(x);
    if (no) { put(session, { ...now, was: e.was, sent: undefined, error: no }); return false; }
  }
  const then = (await api.rows(session).catch(() => null))?.find((q) => q.id === e.item);
  if (then?.text === text) { put(session, null); return true; }
  put(session, { ...now, was: e.was, error: then ? "That didn't save. Your changes are still here, so try again."
    : "No answer from Mystical, so this may not be saved. Your changes are still here." });
  return false;
}

/** What the editor says under the box, or null. */
export function editNote(e: QueueEdit, phase: EditPhase): string | null {
  if (phase === "gone") return e.sent !== undefined
    ? "This prompt isn't waiting any more, and your last save got no answer. Check the chat to see which words it ran with."
    : "This prompt isn't waiting any more: it started or was removed before you saved. Your changes weren't sent.";
  if (phase === "blocked") return NO_SUPPORT;
  if (phase === "changed") return "This prompt was changed somewhere else. It now says:";
  return e.error ?? null;
}
