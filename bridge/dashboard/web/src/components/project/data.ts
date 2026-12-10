/* What the PROJECT pane reads besides the work list (WorkPanel useWork): the project's boards, its
 * saved views and the views this chat drew. One query each, keyed so the item tabs that show a
 * view (ItemPanes, ["saved-views"] / ["chat-views"]) and these rows stay one cache: a SAVE or a
 * Remove anywhere re-reads both (DataView's "mystical:saved-views"). */
import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import type { DesignBoard } from "../../lib/designframe";
import { queryClient } from "../../lib/queries";
import { chatViews, designCall, listViews } from "../../lib/readapi";

/** A board as the listing gives it: who made it (bridge/design_board.listed), when it knows. */
export type Board = DesignBoard & { session?: string; chat?: string | null; description?: string };

export const errorOf = (e: unknown) =>
  (e instanceof Error ? (e.message === "No such route." ? "The bridge runs older code. Press ⟳ to make this live." : e.message) : "That didn't work.");

export function useBoards(chat: string | null, poll = 0) {
  return useQuery({ queryKey: ["design-boards", chat], enabled: !!chat, refetchInterval: poll || false,
    queryFn: () => designCall<{ boards: Board[] }>(chat ?? "", "design-boards").then((r) => r.boards) });
}

export function useSaved(chat: string | null) {
  return useQuery({ queryKey: ["saved-views", chat], enabled: !!chat, queryFn: () => listViews(chat ?? "") });
}

export function useDrawn(chat: string | null, poll = 0) {
  return useQuery({ queryKey: ["chat-views", chat], enabled: !!chat, refetchInterval: poll || false, queryFn: () => chatViews(chat ?? "") });
}

export const rereadViews = () => {
  void queryClient.invalidateQueries({ queryKey: ["saved-views"] });
  void queryClient.invalidateQueries({ queryKey: ["chat-views"] });
};
export const rereadBoards = () => void queryClient.invalidateQueries({ queryKey: ["design-boards"] });

/** A view saved or removed anywhere in the window (DataView) re-reads the pane's lists. */
export function useViewsEvent() {
  useEffect(() => {
    window.addEventListener("mystical:saved-views", rereadViews);
    return () => window.removeEventListener("mystical:saved-views", rereadViews);
  }, []);
}

/** "today", "Dec 9": a row's date. */
export function shortDate(sec?: number | null): string {
  if (!sec) return "";
  const d = new Date(sec * 1000), now = new Date();
  if (d.toDateString() === now.toDateString()) return "today";
  return d.toLocaleDateString([], { month: "short", day: "numeric", ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) });
}

/** A saved view's id is the time it was saved (bridge/saved_views: 2026-12-09_14-03-22-slug). */
export function savedAt(id: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})/.exec(id);
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime() / 1000 : null;
}
