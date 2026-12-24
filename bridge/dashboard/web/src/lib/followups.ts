/** Follow-ups (bridge/butler_followups.py): what is still owed on a Butler's board. The words and the
 *  grouping, without React. The dashboard and the Mini App each keep a copy, as they do of lib/butler. */
export interface FollowPassage { session: string | null; turn: string | null; seq: number | null; quote: string; at: number }
export interface FollowAsk extends FollowPassage { task: number | null; by: "you" | "agent" | "retro" }
export interface FollowChange {
  task: number; state: string; moved: boolean; updates: number; last: FollowPassage | null;
}
export interface FollowUp {
  id: string; kind: "commitment" | "deferred" | "promise" | "retro" | "handoff" | "saved"; owes: "you" | "agent";
  state: "open" | "later" | "resolved"; title: string; why: string; until: number | null; at: number; raised: number;
  result: string | null; by: string; again: boolean; back: boolean; in_retro: boolean;
  task: { seq: number; title: string; session: string | null; archived: boolean } | null;
  asks: FollowAsk[]; changed: FollowChange[]; log: { at: number; act: string; text: string | null; until: number | null }[];
}
export interface FollowUps { items: FollowUp[]; resolved: number; skip: number; more?: number }
export interface FollowCounts { yours: number; agents: number; later: number; first?: string }
export interface FollowSave { source: string; title?: string; why?: string; owes?: "you" | "agent"; follow_up?: string }

export const byOwner = (items: FollowUp[]) => ({
  you: items.filter((i) => i.state === "open" && i.owes === "you"),
  agent: items.filter((i) => i.state === "open" && i.owes === "agent"),
  later: items.filter((i) => i.state === "later"),
  resolved: items.filter((i) => i.state === "resolved"),
});

export const day = (at: number) => new Date(at * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric" });

/** Where it came from, in the words of who said it. */
export function originOf(f: FollowUp): string {
  const task = f.task ? `#${f.task.seq}` : "the Butler";
  const Task = f.task ? `#${f.task.seq}` : "The Butler";
  const when = day(f.raised);
  switch (f.kind) {
    case "commitment": return `You said you would, ${when}`;
    case "deferred": return `You put this off, ${when}`;
    case "retro": return `You set this aside in Retro, ${when}`;
    case "promise": return `${Task} promised this, ${when}`;
    case "handoff": return `${Task} left this to you, ${when}`;
    case "saved": return `You saved this from ${task}, ${when}`;
  }
}

/** What one task did since its ask: "#13 finished, 2 later updates". Its state only when it moved since. */
export function changeOf(c: FollowChange): string {
  const word = { done: "finished", failed: "failed", cancelled: "was cancelled" }[c.state];
  const n = c.updates >= 100 ? "100+" : String(c.updates);
  const said = c.updates ? `${n} later update${c.updates === 1 ? "" : "s"}` : "";
  return `#${c.task} ${[c.moved && word ? word : "", said].filter(Boolean).join(", ") || "changed"}`;
}

/** The row's one line on what is new. Nothing for a follow-up of no task: there is nowhere to look. */
export function newsOf(f: FollowUp): string {
  if (f.again) return "Asked again since you resolved it";
  if (f.changed.length) return f.changed.slice(0, 2).map(changeOf).join(" · ") + (f.changed.length > 2 ? ` · ${f.changed.length - 2} more` : "");
  if (f.back) return "Back from Later";
  return f.asks.some((a) => a.task) ? "Nothing new since" : "";
}

export const laterWord = (f: FollowUp) => (f.until ? `Back ${day(f.until)}` : "No date");

/** The next 9:00 at least `days` days on, as epoch seconds, in the viewer's own time. */
export function morning(days: number, now = new Date()): number {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 9).getTime() / 1000;
}

/** A saved message's key, as the bridge names it. A prompt has no event. */
export const sourceKey = (turn: string, seq: number | null) => (seq == null ? `prompt:${turn}` : `${turn}:${seq}`);
