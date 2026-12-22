// Butler shortcuts belong to the project, even when search, row limits or a
// collapsed list hide the ordinary session row. Use the sidebar's held ranks
// so a live update can't swap the buttons under the pointer. One you dismissed is out until
// you message it again (bridge/butler.py); its pin and its row in the list stay.
import type { SessionBrief } from "../api";
import { jobGroup } from "./jobs.ts";
import { readOnly } from "./team.ts";

export const DIRECT_BUTLERS = 3;

export function projectButlers(sessions: SessionBrief[], rank: (s: SessionBrief) => number) {
  const groups = new Map<string, SessionBrief[]>();
  for (const s of sessions) {
    if (!s.butler || s.butler_dismissed || s.archived || s.lifecycle || s.parent_session || s.ticket_of || s.butler_of ||
        readOnly(s.origin) || jobGroup(s) !== s.project) continue;
    const rows = groups.get(s.project) ?? [];
    rows.push(s);
    groups.set(s.project, rows);
  }
  for (const rows of groups.values()) rows.sort((a, b) => rank(b) - rank(a) || a.id.localeCompare(b.id));
  return groups;
}

export const butlerName = (s: SessionBrief) => s.butler_name?.trim() || s.title?.trim() || "Butler";

// Repeated names get numbers in the limited space of the direct buttons.
// Keep a single non-Latin letter intact, including supplementary characters.
export function initials(rows: SessionBrief[]): string[] {
  const marks = rows.map((s) => {
    const words = butlerName(s).replace(/^butler\b[\s:·-]*/i, "").toUpperCase().match(/[\p{L}\p{N}]+/gu) ?? ["B"];
    return words.length > 1 ? [...words[0]][0] + [...words[1]][0] : [...words[0]].slice(0, 2).join("");
  });
  return new Set(marks).size === marks.length ? marks : marks.map((_, i) => String(i + 1));
}
