/* Dragging an item (a file, a commit) out of a sidebar into the Main area, where
 * it lands as a pane of the tab on screen (lib/splits), on the side of the pane
 * under the pointer. The row calls itemDrag from its pointerdown; once the
 * pointer has moved a few px the drag is on: a ghost with the item's name follows
 * the pointer, and App hears where it is through ITEM_DRAG events and draws where
 * it would land (the same preview a tab dragged off the strip gets).
 *
 * Pointer events on the window, not HTML5 drag and drop: WebKitGTK (the Linux
 * window) carries none. A press that never moves stays a click; the click a drag
 * ends in is eaten, so dropping a file doesn't also open it in a tab of its own.
 * Esc puts it back.
 *
 * A chat dragged out of the left sidebar (a session row, a helper row under it)
 * goes the same way, as `{kind: "chat"}`: App decides whether it may land where
 * it is (lib/splits joinable) and, when not, has the ghost say why (dragSays). */
import type { PointerEvent as RPointerEvent } from "react";
import { itemId, type Item } from "./itemtabs";

export const ITEM_DRAG = "mystical:item-drag";
/** A session, or a helper (`parent`: the session it works for). */
export type ChatDrag = { kind: "chat"; id: string; parent?: string | null };
export type Draggable = Item | ChatDrag;
export type ItemDrag = { phase: "move" | "drop" | "end"; item: Draggable; label?: string; x: number; y: number };
/** The tab or pane id of what's dragged. */
export const dragId = (d: Draggable): string => (d.kind === "chat" ? d.id : itemId(d));

// The drag on now: its ghost, so App can have it say where the thing can't go.
let now: { ghost: HTMLDivElement; name: string } | null = null;
/** Have the ghost say `note` in place of the name (a refused drop), or the name again (null). */
export function dragSays(note: string | null): void {
  if (!now) return;
  now.ghost.textContent = note ?? now.name;
  now.ghost.toggleAttribute("data-no", !!note);
}

const DRAG_PX = 6;

/** Where the drag is, said to App. */
const tell = (d: ItemDrag) => window.dispatchEvent(new CustomEvent<ItemDrag>(ITEM_DRAG, { detail: d }));

export function itemDrag(e: RPointerEvent<HTMLElement>, item: Draggable, label?: string): void {
  if (e.button !== 0 || e.pointerType === "touch") return;
  const x0 = e.clientX, y0 = e.clientY, pid = e.pointerId;
  const row = e.currentTarget;
  const name = label || (item.kind === "file" ? item.path.split("/").pop() : item.kind === "commit" ? item.sha.slice(0, 8) : item.kind === "chat" ? "untitled session" : item.kind) || "item";
  let ghost: HTMLDivElement | null = null;

  const done = () => {
    window.removeEventListener("pointermove", move, true);
    window.removeEventListener("pointerup", up, true);
    window.removeEventListener("pointercancel", cancel, true);
    window.removeEventListener("keydown", key, true);
    ghost?.remove();
    now = null;
    row.removeAttribute("data-dragging");
    delete document.documentElement.dataset.itemdrag;
  };
  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== pid) return;
    if (!ghost) {
      if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < DRAG_PX) return;
      ghost = document.createElement("div");
      ghost.className = "sp-ghost sp-ghost-free";
      ghost.textContent = name;
      document.body.appendChild(ghost);
      now = { ghost, name };
      row.setAttribute("data-dragging", "");   // the row you took looks lifted
      document.documentElement.dataset.itemdrag = "";
      window.getSelection()?.removeAllRanges();
    }
    ghost.style.transform = `translate(${ev.clientX + 12}px, ${ev.clientY + 10}px)`;
    tell({ phase: "move", item, label, x: ev.clientX, y: ev.clientY });
  };
  const up = (ev: PointerEvent) => {
    if (ev.pointerId !== pid) return;
    const was = !!ghost;
    done();
    if (!was) return;
    // The click this press ends in isn't one.
    const eat = (c: MouseEvent) => { c.stopPropagation(); c.preventDefault(); };
    window.addEventListener("click", eat, { capture: true, once: true });
    setTimeout(() => window.removeEventListener("click", eat, true), 0);
    tell({ phase: "drop", item, label, x: ev.clientX, y: ev.clientY });
  };
  const cancel = () => { const was = !!ghost; done(); if (was) tell({ phase: "end", item, label, x: 0, y: 0 }); };
  const key = (k: KeyboardEvent) => { if (k.key === "Escape" && ghost) { k.preventDefault(); k.stopPropagation(); cancel(); } };
  window.addEventListener("pointermove", move, true);
  window.addEventListener("pointerup", up, true);
  window.addEventListener("pointercancel", cancel, true);
  window.addEventListener("keydown", key, true);
}
