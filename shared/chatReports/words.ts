/** What the screens say about where a text comes from. `desktop` is its name. */
import type { FileNow, Why } from "./reports.ts";
import type { Shown } from "./record.ts";
import { sayBytes } from "./text.ts";

/** The copy in the chat. */
export function sayKept(s: Shown): { label: string; text: string } {
  const { kept } = s;
  if (s.kind === "plan") {
    return { label: "The plan as it was proposed", text: kept?.is === "limit" ? "The desktop keeps the first 8,000 characters of a plan, so this one may go on." : "It is answered in the chat, not here." };
  }
  if (!kept) return { label: "No copy in the chat", text: "Its text wasn't kept with the chat, so what it said then can't be shown for certain." };
  const label = "The copy from when it was shown";
  if (kept.is === "less") return { label, text: `The report had ${sayBytes(s.bytes ?? 0)} and this copy has ${sayBytes(kept.bytes)}, so a part of it may be missing.` };
  return { label, text: kept.is === "limit" ? "This is the first part of a longer text." : "Later changes to the file aren't in it." };
}

/** The file, read now. `clock`: when, as the phone says a time. */
export function sayFile(f: FileNow & { ok: true }, s: Shown, desktop: string, clock: string): { label: string; text: string; doubt: boolean } {
  const label = "The file as it is now, not the recorded report";
  const from = `${desktop} read it in ${f.project} at ${clock}.`;
  const size = f.cut ? "This is its first part, so its size can't be compared with the report's."
    : f.size === "same" ? "It is as large as the report was. That doesn't prove that it's unchanged."
      : f.size === "unknown" ? "Nothing on record says whether it is still the same."
        : `The report had ${sayBytes(s.bytes ?? 0)} and this has ${sayBytes(f.bytes)}, so it was changed since, or it's another file.`;
  return { label, text: `${from} ${size}`, doubt: f.cut || f.size !== "same" };
}

/** Why the file can't be shown. `again`: a person may press for it once more. */
export function sayWhy(why: Why, desktop: string): { text: string; again: boolean } {
  switch (why) {
    case "unread": return { text: `Waiting for ${desktop} to say what this phone may read.`, again: false };
    case "level": return { text: `This phone's access on ${desktop} doesn't include reading the file. It is on the desktop.`, again: false };
    case "other_machine": return { text: `The report was written on another machine, so ${desktop} may not have that file. Open it there.`, again: false };
    case "plan": return { text: "A plan has no file.", again: false };
    case "no_path": return { text: "The record doesn't say clearly which file it was, so none is asked for.", again: false };
    case "outside": return { text: `The file is outside the project's main folder, such as in a worktree, and ${desktop} doesn't hand it out. Open it on the desktop.`, again: false };
    case "kind": return { text: "The record names a file that isn't a text report, so it isn't asked for.", again: false };
    case "mismatch": return { text: "The record doesn't fit this turn, so its file isn't asked for.", again: false };
    case "experimental": return { text: `The experimental features are off on ${desktop}, and reading a report's file is one of them.`, again: true };
    case "gone": return { text: `${desktop} doesn't have the file there any more. It may have been moved or deleted.`, again: true };
    case "removed": return { text: `${desktop} removed this phone.`, again: false };
    case "moved": return { text: "The chat has moved to another project or folder, so what came back may be another file. It isn't shown.", again: false };
    case "unconfirmed": return { text: `${desktop} sent a file, but didn't confirm which project the chat is in. It isn't shown.`, again: true };
    case "late": return { text: "It isn't kept while you are away. Read it again to see it as it is now.", again: true };
    case "offline": return { text: `${desktop} didn't answer.`, again: true };
    case "wrong_machine": return { text: `Another machine answers at the address of ${desktop}. Nothing was read.`, again: false };
    case "not_paired": return { text: `This phone isn't paired with ${desktop}.`, again: false };
    case "address": return { text: `The address of ${desktop} needs a look in its connection settings.`, again: false };
    case "refused": return { text: `${desktop} didn't let this phone in.`, again: true };
    case "desktop": return { text: `${desktop} couldn't give a readable answer.`, again: true };
  }
}
