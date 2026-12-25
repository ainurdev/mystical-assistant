/** When the Usage tab may show a desktop's figures, and when what was read of them goes. Pure. */
import { endsAccess, type Contact } from "../../../shared/deviceRuns/index.ts";
import type { Level } from "../../../shared/node/index.ts";
import type { Snapshot } from "../../../shared/sessions/index.ts";
import type { UsageBook } from "../../../shared/usage/index.ts";
import type { Desktops } from "../data/desktops";

/**
 * Why nothing is shown for the open chat, or null. A refusal, another machine at the address (`Machine.trouble`) or a
 * removed phone takes the tab away as soon as anything in the app heard of it. Silence doesn't: the figures stay, as the last known.
 */
export function figuresShut(machine: { name: string; trouble?: string }, contact: Contact, now: Pick<Snapshot, "access" | "received"> | null): string | null {
  const { name, trouble } = machine;
  if (contact.problem && endsAccess(contact.problem)) return `${trouble ?? `${name} doesn't let this phone in now`}. Nothing of ${name}'s usage is shown.`;
  if (!now || now.access === "unknown") return `${name} hasn't said yet what this phone may read here.`;
  if (now.received || now.access === "received") return "This chat isn't yours, so no usage is shown beside it.";
  return now.access === "none" ? `${name} doesn't show this phone that chat.` : null;
}

/** What the lists learn of this phone's access counts for the figures too, on screen or not, and for answers still on their way. */
export function followAccess(book: UsageBook, desktops: Pick<Desktops, "data" | "level" | "contact" | "subscribe">): () => void {
  const levels = new Map<string, Level>();
  return desktops.subscribe(() => {
    const { machines } = desktops.data();
    for (const id of [...levels.keys()]) if (!machines.some((m) => m.id === id)) levels.delete(id);
    for (const { id } of machines) {
      const level = desktops.level(id), { problem } = desktops.contact(id);
      if (problem && endsAccess(problem)) { levels.delete(id); book.forget(id); }
      // Only a change: the book may have learned of a newer one itself.
      else if (level && levels.get(id) !== level) { levels.set(id, level); book.saw(id, level); }
    }
  });
}
