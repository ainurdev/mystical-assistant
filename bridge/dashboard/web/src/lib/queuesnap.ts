/** Which queue reading a chat shows (components/design/useSessionQueue).
 *
 *  Replies outlive the chat they were asked for: you switch from A to B while A's save is still
 *  out. What was open when it was asked says nothing, so every reading is judged by the chat open
 *  when it lands, and revisions are only compared within one chat: they count per chat. */
export interface Reading { session_id: string; seq: number }

/** Take `next` over `now`, with `open` on screen? Not another chat's, and not an older one. */
export const takes = (now: Reading, next: Reading, open: string | null): boolean =>
  !!open && next.session_id === open && (now.session_id !== open || next.seq >= now.seq);

/** What to draw: until the open chat's own queue is read, none, rather than the last chat's. */
export const shown = <T extends Reading>(now: T, open: string | null, none: T): T => (open && now.session_id === open ? now : none);
