/* Chat management for the whole app: one manager per desktop, and this phone's stars. No React, so
   contract/chatManagement/chatManagement.check.ts runs it against the mock.

   Make it once, next to `createDesktops`, from the same link and the same `sessions`:

     const manage = createManagement({ app, link: pins.link, sessions, storage });

   `clear` goes with every unpairing and every new pairing (App.tsx `fresh`), before anything new is
   read there: an answer to the old pairing then counts for nothing. */
import { createChatManager, createStars, type ChatManager, type ChatStars, type LocalChat, type StarStore } from "../../../shared/chatManagement/index.ts";
import type { Mystical, NodeLink } from "../../../shared/node/index.ts";
import type { Sessions, Snapshot } from "../../../shared/sessions/index.ts";
import type { Chat } from "../sidebar/types";

export interface Management {
  /** The same one until that desktop is cleared. */
  at(nodeId: string): ChatManager;
  stars: ChatStars;
  /** The app left the screen: every review from before has to be looked at again. */
  suspend(): void;
  /** One desktop's, or all with null. False: its stars couldn't be erased from storage. */
  clear(nodeId: string | null): Promise<boolean>;
}

/** What stands in the way on this phone, from the chat as its screen has it. */
export const localOf = (s: Pick<Snapshot, "busy" | "draft" | "cards">): LocalChat => ({
  sending: s.busy !== null || s.cards.some((c) => c.state !== "open"),
  unsure: !!s.draft.unsure,
  draft: !!s.draft.text,
});

export function createManagement({ app, link, sessions, storage }: { app: Mystical; link: NodeLink; sessions: Pick<Sessions, "session" | "release">; storage: StarStore }): Management {
  const managers = new Map<string, ChatManager>(), stars = createStars(storage);
  return {
    stars,
    at(nodeId) {
      let m = managers.get(nodeId);
      if (!m) managers.set(nodeId, m = createChatManager({
        link, desktop: app.desktop(nodeId), deviceId: async () => (await app.device()).deviceId,
        async local(chatId) {
          const s = await sessions.session(nodeId, chatId);
          try { return localOf(s.getSnapshot()); } finally { sessions.release(s); }
        },
      }));
      return m;
    },
    suspend() { managers.forEach((m) => m.suspend()); },
    clear(nodeId) {
      for (const [id, m] of [...managers]) if (nodeId === null || id === nodeId) { m.close(); managers.delete(id); }
      return stars.forget(nodeId);
    },
  };
}

/** The sidebar's chats with this phone's stars. Hand it `data.chats`; the sidebar sorts and draws them. */
export const withStars = (chats: Chat[], stars: Pick<ChatStars, "has">): Chat[] =>
  chats.map((c) => (stars.has({ nodeId: c.machine, chatId: c.id }) === !!c.starred ? c : { ...c, starred: !c.starred }));
