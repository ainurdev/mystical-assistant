/* Chat management for the whole app: one manager per desktop, and this phone's stars. No React, so
   contract/chatManagement/chatManagement.check.ts runs it against the mock.

   Make it once, next to `createDesktops`, from the same link and the same `sessions`:

     const manage = createManagement({ app, link: pins.link, sessions, storage, files: (n, c) => controls.trays.of(n, c).get(), blocked: controls.blocked, rowOf: (n, c) => controls.rowOf(n, c).get() });

   `clear` goes with every unpairing and every new pairing (App.tsx `fresh`), before anything new is
   read there: an answer to the old pairing then counts for nothing. */
import { createChatManager, createStars, type ChatManager, type ChatStars, type LocalChat, type StarStore } from "../../../shared/chatManagement/index.ts";
import type { Chat as Chat_, Mystical, NodeLink } from "../../../shared/node/index.ts";
import type { Sessions, Snapshot } from "../../../shared/sessions/index.ts";
import type { Tray } from "../controls/tray.ts";
import type { Chat } from "../sidebar/types";

export interface Management {
  /** The same one until that desktop is cleared. */
  at(nodeId: string): ChatManager;
  stars: ChatStars;
  /** The app left the screen: every review from before has to be looked at again. */
  suspend(): void;
  /** This phone's access to that desktop ended or was lowered: what was looked at there is over, and a press kept from it asks and sends nothing. Its stars stay. */
  leave(nodeId: string): void;
  /** One desktop's, or all with null. False: its stars couldn't be erased from storage. */
  clear(nodeId: string | null): Promise<boolean>;
}

/** What stands in the way on this phone: the chat as its screen has it, and the files staged beside it. */
export const localOf = (s: Pick<Snapshot, "busy" | "draft" | "cards">, t: Pick<Tray, "busy" | "doubt" | "files">): LocalChat => ({
  sending: s.busy !== null || t.busy !== null || s.cards.some((c) => c.state !== "open"),
  unsure: !!s.draft.unsure || t.doubt !== null,
  draft: !!s.draft.text || t.files.length > 0,
});

export function createManagement({ app, link, sessions, storage, files, blocked, rowOf }: {
  /** `controls.rowOf`, read now: the chat's row in that desktop's list. */
  rowOf?(nodeId: string, chatId: string): Chat_ | null;
  /** `controls.blocked`: why a change of agent, login or mode holds this chat, or null (#74). */
  blocked(nodeId: string, chatId: string): string | null;
  /** The staged files of a chat (controls.trays). Only looked at: this never adds, clears or moves one. */
  files(nodeId: string, chatId: string): Pick<Tray, "busy" | "doubt" | "files">;
  app: Mystical; link: NodeLink; sessions: Pick<Sessions, "session" | "release">; storage: StarStore }): Management {
  const managers = new Map<string, ChatManager>(), stars = createStars(storage);
  const leave = (nodeId: string | null) => { for (const [id, m] of [...managers]) if (nodeId === null || id === nodeId) { m.close(); managers.delete(id); } };
  return {
    stars,
    at(nodeId) {
      let m = managers.get(nodeId);
      if (!m) managers.set(nodeId, m = createChatManager({
        link, desktop: app.desktop(nodeId), row: (chatId) => rowOf?.(nodeId, chatId) ?? null, deviceId: async () => (await app.device()).deviceId,
        async local(chatId) {
          const s = await sessions.session(nodeId, chatId);
          try { return { ...localOf(s.getSnapshot(), files(nodeId, chatId)), held: blocked(nodeId, chatId) }; } finally { sessions.release(s); }
        },
      }));
      return m;
    },
    leave,
    suspend() { managers.forEach((m) => m.suspend()); },
    clear(nodeId) {
      leave(nodeId);
      return stars.forget(nodeId);
    },
  };
}

/** The sidebar's chats with this phone's stars. Hand it `data.chats`; the sidebar sorts and draws them. */
export const withStars = (chats: Chat[], stars: Pick<ChatStars, "has">): Chat[] =>
  chats.map((c) => (stars.has({ nodeId: c.machine, chatId: c.id }) === !!c.starred ? c : { ...c, starred: !c.starred }));
