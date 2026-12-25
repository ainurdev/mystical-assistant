/** What a pretend desktop finds in its chats: bridge/chat_search.py, its blind spot included. */
import type { StoredEvent } from "../../shared/node/wire.ts";
import type { MockChat } from "./desktop.ts";

function snippet(text: string, q: string, width = 160): string {
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  const flat = (s: string) => s.split(/\s+/).filter(Boolean).join(" ");
  const a = Math.max(0, i - width / 2), b = Math.min(text.length, i + q.length + width / 2);
  return (a ? "…" : "") + flat(text.slice(a, b)) + (b < text.length ? "…" : "");
}
const wordsOf = (e: StoredEvent): string => String((e as { text?: unknown }).text || (e as { result?: unknown }).result || "");

/**
 * The words of an event, when the real search would find `q` in them. It looks in the stored
 * JSON first, where ö is ö, " is \" and a new line is \n. So letters past ASCII are found
 * in prompts and never in answers.
 */
function said(e: StoredEvent, q: string): string | null {
  if (e.type !== "text" && e.type !== "result" && e.type !== "steer") return null;
  const text = wordsOf(e);
  const stored = JSON.stringify(text).replace(/[^\x00-\x7f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
  return stored.toLowerCase().includes(q.toLowerCase()) && text.toLowerCase().includes(q.toLowerCase()) ? text : null;
}

export function acrossChats(chats: Iterable<MockChat>, words: string, limit: number): object[] {
  const q = words.trim();
  if (q.length < 3) return [];
  const rows: { chat: MockChat; at: number; text: string; turn: string; kind: string; seq: number | null }[] = [];
  const later: typeof rows = [];
  for (const chat of chats) {
    for (const t of chat.turns) if (t.prompt.toLowerCase().includes(q.toLowerCase())) rows.push({ chat, at: t.started, text: t.prompt, turn: t.id, kind: "prompt", seq: null });
    for (const e of [...chat.events].reverse()) {
      const text = said(e, q);
      if (text !== null) later.push({ chat, at: e.at, text, turn: e.turn_id, kind: e.type, seq: e.seq });
    }
  }
  const seen = new Set<string>();
  return [...rows, ...later].sort((a, b) => b.at - a.at).filter((r) => !seen.has(r.chat.chat.id) && seen.add(r.chat.chat.id)).slice(0, limit)
    .map((r) => ({ session_id: r.chat.chat.id, title: r.chat.chat.title || "untitled", project: r.chat.chat.project, at: r.at, snippet: snippet(r.text, q), turn: r.turn, kind: r.kind, seq: r.seq }));
}

export function inChat(chat: MockChat, words: string): object[] {
  const q = words.trim();
  if (q.length < 2) return [];
  return [
    ...chat.turns.filter((t) => t.prompt.toLowerCase().includes(q.toLowerCase())).map((t) => ({ turn: t.id, kind: "prompt", seq: null, snippet: snippet(t.prompt, q), at: t.started })),
    ...chat.events.flatMap((e) => {
      const text = said(e, q);
      return text === null ? [] : [{ turn: e.turn_id, kind: e.type, seq: e.seq, snippet: snippet(text, q) }];
    }),
  ].slice(0, 100);
}
