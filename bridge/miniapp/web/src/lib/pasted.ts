/* What a paste brings the composer, and whether the chat it was pasted into is still the
   open one by the time its file is read or saved. Pure, for pasted.check.ts. */

/** What Send images: As attachments takes: anything you pick, but only the images of a
 *  paste. A clipboard can carry files nobody meant to attach. */
export const attachable = <T extends { type: string }>(files: T[], pasted: boolean): T[] =>
  pasted ? files.filter((f) => f.type.startsWith("image/")) : files;

/** What the composer says when you were in another chat by the time these were read. */
export function leftBehind(files: { type: string }[]): string {
  const what = files.every((f) => f.type.startsWith("image/")) ? "image" : "file";
  return files.length === 1
    ? `You changed chats before that ${what} finished, so it isn't in this message.`
    : `You changed chats before those ${what}s finished, so they may not all be in this message.`;
}

/** The open chat. `visit` goes up each time you leave one, and is what tells a new chat
 *  getting its id (null, then the id: the same chat) from a move to another. */
export type OpenChat = { session: string | null; visit: number };

export const sameChat = (then: OpenChat, now: OpenChat): boolean =>
  then.session === null ? then.visit === now.visit : then.session === now.session;
