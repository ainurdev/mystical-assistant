/** A chat as Agent Tools takes it, from the desktop's list row. Null: the row doesn't say whether it runs elsewhere. Pure. */
import type { Chat } from "../../../shared/node/index.ts";
import type { ChatRef } from "../../../shared/tools/index.ts";

export function chatRefOf(c: Chat): ChatRef | null {
  if (c.origin === undefined) return null;
  return { id: c.id, title: c.title ?? "", project: c.project, elsewhere: !!c.mirror || !!c.node || (c.origin ?? "").startsWith("mirror:") };
}
