/**
 * Which pictures of one chat a desktop hands to this phone. For asking only what can be answered,
 * and for saying why not: the desktop decides again on every request.
 *
 * Read off the desktop at 89bc66d1. There are two routes, and they differ:
 *  - `attachment`, allowed from "run" up: files sent with a prompt and what tools and the agent
 *    showed. dashboard/server.py _via_owns_upload answers only for a chat this phone made, or any
 *    chat of that desktop's own at admin. "work" may read a chat's words and still not its pictures.
 *  - `chat-images/file`: pictures written into the text. Admin only, also in the phone's own chats
 *    (node_peer.py ALLOW has the upload and not the read), and only with Experimental on.
 * Neither passes on a picture that lives on a third machine.
 */
import type { Level } from "../node/index.ts";

export type Access =
  | { uploads: true; text: true | "level" | "experimental" }
  | { uploads: false; why: "level" | "other_machine" };

/**
 * Null until the desktop has said both who this phone is there and what the chat is.
 * `may` is the chat engine's word for it (Snapshot.access, from shared/node's readOnly): "drive" is a
 * chat this phone made, or one of the desktop's own at admin, which is the rule for uploads too.
 * `experimental`: that desktop's switch, where the app knows it. Unknown means: ask. A desktop with
 * it off answers 404, the same as for a picture that is gone.
 */
export function accessOf(o: { may: "unknown" | "drive" | "read" | "mirror" | "none"; level: Level | null | undefined; experimental?: boolean | null }): Access | null {
  if (!o.level || o.may === "unknown") return null;
  if (o.may !== "drive") return { uploads: false, why: o.may === "mirror" ? "other_machine" : "level" };
  return { uploads: true, text: o.level !== "admin" ? "level" : o.experimental === false ? "experimental" : true };
}
