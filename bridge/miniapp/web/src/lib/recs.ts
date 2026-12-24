// Why found work is offered and where it came from, as both cards say it (bridge/provenance.py), and a
// Butler's recommendations (bridge/butler_recs.py; components/RecsCard). Pure, for its check, and the
// dashboard's and the Mini App's copies are the same file.

/** Where a row came from. `known` is false for one offered before this was recorded: only its chat and
 *  time are left then. `finding` is a public message or report, quoted. */
export interface Origin {
  known: boolean; chat: string; chat_title: string; at: number | null;
  task: { seq: number; title: string; session: string } | null;
  finding: { kind: string; quote: string; at: number } | null;
}
export interface Rec {
  id: string; title: string; brief: string; why: string; flow: "" | "fix" | "build" | "design"; project: string;
  node_name: string; after: string; state: "open" | "started" | "dismissed";
  sources: { kind: string; ref: string; url: string }[]; origin: Origin;
  /** Yours, for the agent that gets the task, and how often it was saved (lib/recnotes). */
  note: string; note_rev: number;
  /** The one task it became, once a person started it. `session` is "" until that task's session opens. */
  task: { seq: number; title: string; state: string; session: string; note: string } | null;
}
export interface RecCards { cards: { id: string; rows: Rec[] }[]; can_start: boolean }

/** The recommendation cards a turn left, once each. */
export const recCardsOf = (events: readonly { type: string; card?: string }[]): string[] =>
  [...new Set(events.flatMap((e) => (e.type === "recommendations" && e.card ? [e.card] : [])))];

export const openRecs = (rows: readonly Rec[]): Rec[] => rows.filter((r) => r.state === "open");

/** Its task is filed and its session isn't open yet: the card reads again soon, for the link. */
export const opening = (r: Rec): boolean =>
  !!r.task && !r.task.session && ["waiting", "queued", "running"].includes(r.task.state);

/** What to say for the reason, and whether that is a fallback. */
export const whyOf = (why: string | undefined): { text: string; missing: boolean } =>
  why ? { text: why, missing: false } : { text: "No reason was recorded", missing: true };

const KIND: Record<string, string> = { result: "result", text: "message", report: "report", figure: "picture", data: "data", design: "design", diff: "change" };

/** Where it came from, when that isn't a task to link to. `here`: the card is in that chat. */
export function fromChat(o: Origin, here: boolean): string {
  if (!o.known) return "Source not recorded, offered in this chat";
  return here || !o.chat_title ? "Found in this chat" : `Found in “${o.chat_title}”`;
}
/** "its report" beside the task's link: which of its messages is quoted. */
export const findingWord = (o: Origin): string => (o.finding ? `its ${KIND[o.finding.kind] ?? "output"}` : "");

/** What a started one became. */
export function startedWord(t: NonNullable<Rec["task"]>): string {
  const how = t.state === "waiting" ? ", waits for the one before" : t.state === "queued" ? ", starts when a slot frees"
    : t.state === "failed" ? ", which failed" : t.state === "cancelled" ? ", which was cancelled" : t.state === "done" ? ", done" : "";
  return `Task #${t.seq}${how}`;
}
