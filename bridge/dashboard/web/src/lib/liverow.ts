/* Who may draw in the chat's live row (components/LiveRow): one card, ever.

   The row at the foot of a chat is the running turn's current action. A turn has
   one, and the page showed three more beside it: "Starting 0s turn 0s" cards that
   never ticked, on every chat of one window (2026-12-27). Nothing recorded for
   those chats makes a second card, so the cause is in that window's own state and
   the row stopped trusting its callers: every LiveRow asks the host for the
   floor, and the one that mounted last holds it. A card that is replaced (a new
   step, a zone that remounts) mounts after the one it follows, so the live one
   wins; a leftover from before never does. Pure, so liverow.check.ts can pin it. */

export class Claims {
  private order: object[] = [];
  private subs = new Set<() => void>();

  /** Take the floor: this key is the card to draw until another one mounts. */
  add(key: object): void { this.order.push(key); this.emit(); }

  /** Give it up; the card mounted before it, if any, draws again. */
  drop(key: object): void {
    const i = this.order.indexOf(key);
    if (i < 0) return;
    this.order.splice(i, 1);
    this.emit();
  }

  /** Whether this key's card is the one to draw. */
  owns(key: object): boolean { return this.order[this.order.length - 1] === key; }

  /** Heard on every add and drop. Returns the way out. */
  subscribe = (fn: () => void): (() => void) => {
    this.subs.add(fn);
    return () => { this.subs.delete(fn); };
  };

  private emit(): void { for (const fn of [...this.subs]) fn(); }
}
