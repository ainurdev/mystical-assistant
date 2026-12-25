/* Copying and moving chats for the whole app: one mover per desktop. No React, so
   contract/chatCopyMove/chatCopyMove.check.ts runs it against the mock.

   Make it once, after `createManagement`, from the same parts and from `pins`:

     const copyMove = createCopyMove({ app, link: pins.link, pins, manage, sessions,
       files: (n, c) => controls.trays.of(n, c).get(), blocked: controls.blocked });

   `link` has to be `pins.link` itself: without a chat's switched-off tools in the answers no chat is copied. Only
   whether there are any is kept (shared/chatCopyMove/client.ts).
   `clear` goes with every unpairing and every new pairing, beside `manage.clear`. */
import { createChatMover, type ChatMover } from "../../../shared/chatCopyMove/index.ts";
import type { Mystical, NodeLink } from "../../../shared/node/index.ts";
import { createProjectsClient, type Pins } from "../../../shared/projects/index.ts";
import type { Sessions } from "../../../shared/sessions/index.ts";
import { localOf, type Management } from "../chatManagement/manage.ts";
import type { Tray } from "../controls/tray.ts";

export interface CopyMove {
  /** The same one until that desktop is cleared. */
  at(nodeId: string): ChatMover;
  /** The app left the screen: every review from before has to be looked at again. */
  suspend(): void;
  /** One desktop's, or all with null. */
  clear(nodeId: string | null): void;
}

export function createCopyMove({ app, link, pins, manage, sessions, files, blocked }: {
  app: Mystical; link: NodeLink; pins: Pick<Pins, "known" | "accept" | "mayRun">; manage: Pick<Management, "at">; sessions: Pick<Sessions, "session" | "release">;
  /** The staged files of a chat (controls.trays). Only looked at. */
  files(nodeId: string, chatId: string): Pick<Tray, "busy" | "doubt" | "files">;
  /** Why nothing may be sent to a chat now (controls.blocked), or null: #74's holds. Only looked at. */
  blocked(nodeId: string, chatId: string): string | null }): CopyMove {
  const movers = new Map<string, ChatMover>();
  return {
    at(nodeId) {
      let m = movers.get(nodeId);
      if (!m) movers.set(nodeId, m = createChatMover({
        link, desktop: app.desktop(nodeId), projects: createProjectsClient(link, nodeId), manager: () => manage.at(nodeId), deviceId: async () => (await app.device()).deviceId,
        async local(chatId) {
          const s = await sessions.session(nodeId, chatId);
          try {
            const now = s.getSnapshot(), tray = files(nodeId, chatId);
            return { ...localOf(now, tray), words: !!now.draft.text, files: tray.files.length, blocked: blocked(nodeId, chatId) !== null };
          } finally { sessions.release(s); }
        },
        guard: {
          known: async (chatId) => (await pins.known(nodeId, chatId))?.folder ?? null,
          // The person agreed to this very folder in the review. #70 reads the chat once more and takes it only if it is there.
          accept: async (chatId, folder) => (await pins.accept(nodeId, chatId, { folder, branch: null })).ok,
          look: async (chatId) => { if (await pins.known(nodeId, chatId)) await pins.mayRun(nodeId, chatId); },
        },
      }));
      return m;
    },
    suspend() { movers.forEach((m) => m.suspend()); },
    clear(nodeId) { for (const [id, m] of [...movers]) if (nodeId === null || id === nodeId) { m.close(); movers.delete(id); } },
  };
}
