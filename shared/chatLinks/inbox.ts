/**
 * The one link that waits for a person. One for the app, made outside every screen: on Android the
 * screen can go and come back while this code runs on.
 *
 * A link is taken and shown, and does nothing else: no request, no navigation, no change of what is
 * open. The first one stays until it is closed. One that comes meanwhile is left out, so a page
 * can't put another chat under a finger that is already moving; the same one again changes nothing.
 *
 * One that can't be shown now is refused and not kept for later. What stays is a `note`, a word
 * without the link: the person presses the link again. That goes for a link that comes while
 * something is open over the app or the app isn't drawn (holds.ts), for one whose page failed, and
 * for the one the app was started with.
 *
 * The start link is Android's stored intent. The system hands the same one over again when it makes
 * the app anew from its recent apps, long after the person was done with it, and nothing here can
 * tell that from a press. Until the native side takes used links out (README.md), `startIsFresh`
 * stays false and a start link opens no page.
 *
 * In memory only, as an id. It goes when it is closed, used, or the app leaves the screen.
 */
import type { Holds } from "./holds.ts";
import { readLink, type ChatLink } from "./link.ts";
import { lookIn, sameMatch, type Found, type Lists, type Match, type Place } from "./look.ts";

export interface Waiting {
  readonly link: ChatLink;
  /** The desktop a person picked for it. */
  readonly picked: string | null;
  /** Another link came and was left out. */
  readonly more: boolean;
}
/** Why a link wasn't shown. held: something was open. start: it came with the app's start. down: the app, or the link's page, couldn't be drawn. */
export type Refused = "held" | "start" | "down";

/** React Native's `Linking` and `AppState`, as far as this needs them. */
export interface LinkSource {
  initial(): Promise<string | null | undefined>;
  onLink(f: (url: string) => void): void;
  /** The app went to the background. */
  onLeave(f: () => void): void;
  /** Whether `initial` can only be a press just now. */
  startIsFresh: boolean;
}

export interface LinkInbox {
  subscribe(f: () => void): () => void;
  get(): Waiting | null;
  note(): Refused | null;
  dismissNote(): void;
  /** Once for the process, never for a screen. There is no way to stop: it ends with the code it runs in. */
  listen(source: LinkSource): void;
  take(raw: unknown): void;
  /** Null: back to the question which desktop. */
  pick(machine: string | null): void;
  /** The waiting link's chat at the picked desktop. Null: no such question is up. */
  look(lists: Lists): Found | null;
  /** The press. The chat to open, once, if it still is what the person saw. Null: open nothing. */
  open(seen: Match, lists: Lists): { machine: string; id: string; project: string } | null;
  close(): void;
  /** Its page couldn't be drawn. It is let go, so that drawing again can't bring it back. */
  failed(): void;
  /** A desktop was unpaired, paired anew or, with null, all were. */
  forget(machine: string | null): void;
}

/** A system may hand over one press twice. Nothing is kept to compare with, so for this long after closing nothing is taken. */
const QUIET_MS = 1000;
/** A start link that takes longer than this comes into work that has begun. */
const LATE_MS = 5000;

export function createLinkInbox(o: { holds: Pick<Holds, "held" | "onHeld" | "isDown">; place: Place; now?: () => number }): LinkInbox {
  const now = o.now ?? Date.now;
  let at: Waiting | null = null, note: Refused | null = null, quiet = -Infinity, heard = false, left = false, listening = false;
  const subs = new Set<() => void>();
  const set = (next: Waiting | null, why: Refused | null = null): void => { if (next !== at || why !== note) { at = next; note = why; for (const f of [...subs]) f(); } };
  const end = (): void => { if (at) { quiet = now(); set(null); } };
  const same = (a: ChatLink, b: ChatLink): boolean => a.kind === b.kind && (a.kind !== "chat" || a.chatId === (b as typeof a).chatId);
  const look = (lists: Lists): Found | null => (at?.link.kind === "chat" && at.picked !== null ? lookIn(lists, at.picked, at.link.chatId, now() / 1000, o.place) : null);
  /** A link to the app has done its work by then. */
  const refuse = (link: ChatLink, why: Refused): void => { if (link.kind !== "app") set(null, why); };
  const blocked = (): Refused => (o.holds.isDown() ? "down" : "held");
  const giveWay = (why: Refused): void => { if (at) refuse(at.link, why); if (at) set(null); };
  // Something opened over the link's page, or before it was drawn. The page goes; it doesn't wait underneath.
  o.holds.onHeld(() => { giveWay(blocked()); });

  function take(raw: unknown): void {
    const link = readLink(raw);
    if (!link) return;
    heard = true;
    if (at) { if (!at.more && !same(at.link, link)) set({ ...at, more: true }); return; }
    if (Math.abs(now() - quiet) < QUIET_MS) return;
    if (o.holds.held()) refuse(link, blocked()); else set({ link, picked: null, more: false });
  }
  return {
    subscribe(f) { subs.add(f); return () => { subs.delete(f); }; },
    get: () => at,
    note: () => note,
    dismissNote() { set(at); },
    listen(source) {
      if (listening) return;
      listening = true;
      // Whether the first drawing will work isn't known yet, and a link from before a fault mustn't come after it.
      const began = now(), fresh = source.startIsFresh && !o.holds.isDown();
      source.onLeave(() => { left = true; set(null); });
      source.onLink(take);
      // What went wrong isn't said anywhere: the error could have the link in it.
      void source.initial().then((url) => {
        const link = readLink(url);
        // A press since then counts, and after the app was left this is an old one.
        if (!link || heard || left) return;
        if (fresh && Math.abs(now() - began) <= LATE_MS) take(url); else refuse(link, "start");
      }, () => {});
    },
    take,
    pick(machine) { if (at?.link.kind === "chat" && at.picked !== machine) set({ ...at, picked: machine }); },
    look,
    open(seen, lists) {
      const got = look(lists);
      if (!got || !("match" in got) || !sameMatch(seen, got.match)) return null;
      end();
      return { machine: seen.machine, id: seen.id, project: seen.project };
    },
    close: end,
    failed() { if (at) { quiet = now(); giveWay("down"); } },
    forget(machine) { if (at?.picked && (machine === null || at.picked === machine)) set({ ...at, picked: null }); },
  };
}
