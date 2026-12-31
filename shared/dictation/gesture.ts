/* The microphone's one gesture, as Telegram's voice button has it: hold to record, let go to
   finish; drag up while holding and it records on by itself; drag left and it's thrown away.
   The push-to-talk keys are the same hold with no direction to drag in, so Arrow up locks and
   Escape throws away.

   Pure: `step` takes what happened and says what to do about it. Nothing is spent on a tap: the
   microphone opens at the press (`arm`), so no word is lost, but a recording only begins, and asks
   the bridge for time, once the hold has lasted HOLD_MS. mic.ts feeds it. */

export const HOLD_MS = 250;
export const LOCK_PX = 56;
export const CANCEL_PX = 90;

export type Hold =
  | { at: "idle" }
  | { at: "pressed" | "holding"; by: "pointer" | "key"; x: number; y: number; dx: number; dy: number }
  | { at: "locked" };
export type HoldEvent =
  | { t: "press"; by: "pointer" | "key"; x?: number; y?: number }
  | { t: "held" }                       // HOLD_MS went by
  | { t: "move"; x: number; y: number }
  | { t: "release" }
  | { t: "lost"; stop?: boolean }       // the release can't be seen any more: another window has the focus
  | { t: "lock" }                       // Arrow up while the keys are held
  | { t: "activate" }                   // Enter, Space or a screen reader on the focused button
  | { t: "finish" } | { t: "cancel" }   // the locked recording's own buttons, Escape
  | { t: "ended" };                     // the recording ended by itself: a limit, a lost line
/** interrupt: stop, and nothing comes of it by itself. drop: nothing was begun. hint: say "hold to record". */
export type HoldAct = "arm" | "begin" | "lock" | "finish" | "interrupt" | "cancel" | "drop" | "hint";

export const IDLE: Hold = { at: "idle" };

export function step(h: Hold, e: HoldEvent): [Hold, HoldAct[]] {
  if (e.t === "ended") return [IDLE, []];
  if (h.at === "idle") {
    if (e.t === "press") return [{ at: "pressed", by: e.by, x: e.x ?? 0, y: e.y ?? 0, dx: 0, dy: 0 }, ["arm"]];
    if (e.t === "activate") return [{ at: "locked" }, ["arm", "begin", "lock"]];
    return [h, []];
  }
  if (h.at === "locked") {
    // Losing sight changes nothing here: nothing has to be let go of. The keys, or the button, end it.
    if (e.t === "finish" || e.t === "activate" || (e.t === "press" && e.by === "key")) return [IDLE, ["finish"]];
    if (e.t === "cancel") return [IDLE, ["cancel"]];
    return [h, []];
  }
  const early = h.at === "pressed";
  switch (e.t) {
    case "held": return early ? [{ ...h, at: "holding" }, ["begin"]] : [h, []];
    case "release": case "finish": return [IDLE, early ? ["drop", "hint"] : ["finish"]];
    // You went to another window mid-hold: it carries on as if you had dragged up, since your
    // letting go there is never seen here. `stop` is a card's: what you can't see you can't answer.
    case "lost": return early ? [IDLE, ["drop"]] : e.stop ? [IDLE, ["interrupt"]] : [{ at: "locked" }, ["lock"]];
    case "cancel": return [IDLE, [early ? "drop" : "cancel"]];
    case "lock": return [{ at: "locked" }, early ? ["begin", "lock"] : ["lock"]];
    case "move": {
      if (h.by !== "pointer") return [h, []];
      const dx = e.x - h.x, dy = e.y - h.y;
      // One direction wins, so a hand drifting left on its way up doesn't throw the words away.
      if (-dy >= LOCK_PX && -dy >= Math.abs(dx)) return [{ at: "locked" }, early ? ["begin", "lock"] : ["lock"]];
      if (-dx >= CANCEL_PX && -dx > Math.abs(dy)) return [IDLE, [early ? "drop" : "cancel"]];
      return [{ ...h, dx, dy }, []];
    }
    default: return [h, []];
  }
}

/** How far along each way the hand is, 0 to 1, for what is drawn. */
export function pull(h: Hold): { lock: number; cancel: number } {
  if (h.at !== "holding" && h.at !== "pressed") return { lock: 0, cancel: 0 };
  const part = (n: number, of: number) => Math.min(1, Math.max(0, n / of));
  return -h.dy >= Math.abs(h.dx) ? { lock: part(-h.dy, LOCK_PX), cancel: 0 } : { lock: 0, cancel: part(-h.dx, CANCEL_PX) };
}
