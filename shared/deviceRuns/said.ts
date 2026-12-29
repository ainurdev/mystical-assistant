/** The lines that stand in the chat itself in place of what was sent and what came back. */
import type { Returned } from "./sent.ts";

export const ASKED_TEXT = "Asked for a test on a shared Mac. What it answered isn't recorded.";
export const CANCEL_TEXT = "Asked to call a device run off. What it answered isn't recorded.";
/** In place of what an approval card asked, once it is history. The card itself is never changed. */
export const ASK_TEXT = "a test on a shared Mac. The request isn't shown here.";
export const ASK_CANCEL_TEXT = "calling a device run off.";
export const ASK_LIST_TEXT = "a look at the team's shared Macs.";
export const LIST_TEXT = "Looked at the team's shared Macs.";

export const endWords = (r: Returned): string =>
  r.end === "done" ? "Finished" : r.end === "failed" ? "Failed" : r.end === "cancelled" ? "Cancelled" : "Ended, not known how";
/** "Finished on “Mac mini”, after 12 min" */
export const returnedLine = (r: Returned): string =>
  `${endWords(r)}${r.device ? ` on “${r.device}”` : ""}${r.minutes !== null ? `, after ${r.minutes} min` : ""}`;
export const returnedText = (r: Returned): string => `A device run this chat sent came back. ${returnedLine(r)}.\nIts report and pictures aren't shown on the phone. They are in this chat on the desktop.`;
