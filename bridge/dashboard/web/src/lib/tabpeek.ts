/* What a tab's hover card says about its session (components/hud/TabStrip.tsx
 * TabPeek): the last thing you asked, then the last few things the session did
 * on it (what it said, the tools it ran), read off a tail of the transcript.
 *
 * Pure, so it is checked without a page (tabpeek.check.ts). The card reads the
 * transcript with ?tail=1 — the last turn that has events — rather than a route
 * of its own, so it goes live with a reload and needs no bridge restart; the
 * cost is a whole turn's events per poll, paid only while a card is open.
 * shortcut: a long turn ships every event of it to draw three lines; a
 * /local/sessions/:id/peek that trims on the bridge is the fix if that shows. */
import type { StoreEvent, StoreTurn } from "../api";

export type PeekLine = { kind: "said" | "tool"; text: string; done?: boolean };
export type Peek = { prompt: string | null; lines: PeekLine[]; running: boolean };

const MAX = 3;      // lines under the prompt
const CHARS = 160;  // per line

const squash = (s: string) => s.replace(/\s+/g, " ").trim();
/** The start of what was said, or while it is still being written, its end. */
export function clip(s: string, tail = false): string {
  const t = squash(s);
  if (t.length <= CHARS) return t;
  return tail ? "…" + t.slice(t.length - CHARS + 1).trimStart() : t.slice(0, CHARS - 1).trimEnd() + "…";
}

export function peekOf(t: { turns: StoreTurn[]; events: StoreEvent[] } | undefined): Peek {
  const last = t?.turns[t.turns.length - 1];
  if (!t || !last) return { prompt: null, lines: [], running: false };
  const running = last.status === "running";
  const prompt = squash(last.prompt) ? clip(last.prompt) : null;
  const lines: (PeekLine & { id?: string })[] = [];
  for (const e of t.events) {
    if (e.turn_id !== last.id) continue;
    if (e.type === "text" && squash(e.text)) {
      // One answer streams in as several text events: they make one line.
      const prev = lines[lines.length - 1];
      if (prev?.kind === "said") prev.text += " " + e.text;
      else lines.push({ kind: "said", text: e.text });
    } else if (e.type === "tool" && e.name !== "AskUserQuestion") {
      lines.push({ kind: "tool", text: squash(`${e.name} ${e.summary ?? ""}`), id: e.id, done: false });
    } else if (e.type === "tool_done" && e.id) {
      const tool = lines.find((l) => l.kind === "tool" && l.id === e.id);
      if (tool) tool.done = true;
    }
  }
  const shown = lines.slice(-MAX).map(({ id: _id, ...l }, i, all) => {
    const latest = i === all.length - 1;
    return l.kind === "said" ? { kind: l.kind, text: clip(l.text, running && latest) } : { ...l, text: clip(l.text) };
  });
  return { prompt, lines: shown, running };
}
