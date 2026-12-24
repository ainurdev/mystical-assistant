// Mirrors bridge/dashboard/web/src/lib/retro.ts (the two clients are separate apps); checked there
// (lib/retro.check.ts) and here. The types mirror bridge/retro.py's view.
import type { DataEv } from "./dataview";
import type { Question } from "./api";
import type { CommandMeta } from "./shellview";

export type RetroSection = "back" | "wait" | "dec" | "q" | "miss" | "done";
export type RetroKind = "choice" | "multi" | "text" | "permission" | "ack" | "action";
export type RetroItemState = "open" | "answered" | "done" | "later";
export interface RetroPreset { label: string; description: string; recommended: boolean }
export interface RetroEmbed {
  from: string; md?: string; views?: DataEv[]; session?: string; turn?: string;
  card?: { kind?: string; tool_name?: string; summary?: string; questions?: Question[]; input?: Record<string, unknown>; detail?: string; cmd?: CommandMeta; unclear?: boolean };
}
export interface RetroItem {
  id: string; retro: string; ord: number; section: RetroSection; kind: RetroKind; title: string; body: string; why: string;
  ref: { task?: string; seq?: number; session?: string | null; request_id?: string; improvement?: boolean; promised?: boolean; turn?: string };
  presets: RetroPreset[]; embed: RetroEmbed | null; source: "fact" | "butler" | "review"; state: RetroItemState;
  picks: number[]; none: boolean; reply: string; images: string[]; later_until: string | null; decision: string | null; updated: number;
}
export interface RetroView {
  retro: { id: string; seq: number; since: number | null; scope: string; state: "building" | "ready" | "submitted" | "dismissed";
    can_stop?: boolean; lede: string; note: string; created: number; updated: number } | null;
  items: RetroItem[]; handled?: number; total?: number;
}
export interface RetroSummary { id?: string; seq?: number; state?: "building" | "ready"; total?: number; handled?: number;
  due?: { id: string; title: string; section: RetroSection }[] }
export type RetroEdit = { item: string; state?: RetroItemState; picks?: number[]; none?: boolean; reply?: string;
  later_until?: number | "next"; add_image?: string; remove_image?: number };

export const SECTION_ORDER: RetroSection[] = ["back", "wait", "dec", "q", "miss", "done"];
/** The strip's word for a section: MID on the dashboard, SHORT where 5 boxes share a phone's width. */
export const SECTION_WORD: Record<RetroSection, string> = {
  back: "Back from later", wait: "Waiting on you", dec: "Decisions", q: "Open questions",
  miss: "You may have missed", done: "Done, you may not know",
};
export const SECTION_MID: Record<RetroSection, string> = {
  back: "Back", wait: "Waiting on you", dec: "Decisions", q: "Questions", miss: "Missed", done: "Done, unseen",
};
export const SECTION_SHORT: Record<RetroSection, string> = {
  back: "Back", wait: "You", dec: "Decide", q: "Ask", miss: "Missed", done: "Done",
};
/** Amber for what waits on you, as the board has it; a hue of its own for each of the rest. */
export const SECTION_HUE: Record<RetroSection, string> = {
  back: "var(--warn)", wait: "var(--ask, var(--warn))", dec: "var(--purple)", q: "var(--acc)", miss: "var(--info)", done: "var(--ok)",
};
export const KIND_WORD: Record<RetroKind, string> = {
  choice: "Pick one, or write your own", multi: "Pick any, or write your own", text: "Type your answer",
  permission: "Allow or deny · answered straight to the task", ack: "For your information", action: "Do it, or tell the Butler",
};

export const handled = (it: Pick<RetroItem, "state">): boolean => it.state !== "open";

export interface Group { id: RetroSection; items: RetroItem[]; open: number }
/** The strip: one box per section that has items, in the sections' order. Empty sections aren't drawn. */
export function groups(items: RetroItem[]): Group[] {
  return SECTION_ORDER.map((id) => {
    const list = items.filter((i) => i.section === id);
    return { id, items: list, open: list.filter((i) => !handled(i)).length };
  }).filter((g) => g.items.length > 0);
}

/** The recommended preset first, as the question card has it (the bridge sends them so; this holds it
 *  for a draft from an older bridge). Each keeps its index, which is what a pick names. */
export function ordered(presets: RetroPreset[]): { p: RetroPreset; k: number }[] {
  const all = presets.map((p, k) => ({ p, k }));
  const rec = all.find((x) => x.p.recommended);
  return rec ? [rec, ...all.filter((x) => x !== rec)] : all;
}

/** A pick on a choice replaces; on a multi it toggles. A pick clears "none of these". */
export function pick(it: Pick<RetroItem, "kind" | "picks">, k: number): number[] {
  if (it.kind === "multi") return it.picks.includes(k) ? it.picks.filter((x) => x !== k) : [...it.picks, k].sort((a, b) => a - b);
  return it.picks.length === 1 && it.picks[0] === k ? [] : [k];
}

/** What the item's state is once you picked, typed or chose "none": answered when there is an answer. */
export function stateAfter(it: Pick<RetroItem, "kind" | "picks" | "none" | "reply" | "state">): RetroItem["state"] {
  if (it.state === "later" || it.state === "done") return it.state;
  const said = it.picks.length > 0 || (it.none && it.reply.trim() !== "") || ((it.kind === "text" || it.kind === "action") && it.reply.trim() !== "");
  return said ? "answered" : "open";
}

/** The first item from `from` on that is still open, wrapping round; -1 when none is. */
export function nextOpen(items: RetroItem[], from: number): number {
  for (let n = 0; n < items.length; n++) {
    const k = (from + n) % items.length;
    if (!handled(items[k])) return k;
  }
  return -1;
}

export type LaterChoice = "tonight" | "tomorrow" | "monday" | "next";
export const LATER_WORD: Record<LaterChoice, string> = {
  tonight: "Tonight 20:00", tomorrow: "Tomorrow 09:00", monday: "Monday 09:00", next: "Next retro",
};
/** A Later choice as the bridge takes it: epoch seconds, or "next". Tonight after 20:00 is tomorrow's 20:00. */
export function laterUntil(choice: LaterChoice, now: Date = new Date()): number | "next" {
  if (choice === "next") return "next";
  const d = new Date(now);
  if (choice === "tonight") {
    d.setHours(20, 0, 0, 0);
    if (d <= now) d.setDate(d.getDate() + 1);
  } else if (choice === "tomorrow") {
    d.setDate(d.getDate() + 1);
    d.setHours(9, 0, 0, 0);
  } else {
    const ahead = ((1 - d.getDay() + 7) % 7) || 7;
    d.setDate(d.getDate() + ahead);
    d.setHours(9, 0, 0, 0);
  }
  return Math.floor(d.getTime() / 1000);
}
export function laterWord(until: string | null): string {
  if (!until) return "later";
  if (until === "next") return "at the next retro";
  const d = new Date(Number(until) * 1000);
  return Number.isNaN(d.getTime()) ? "later" : d.toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" });
}
