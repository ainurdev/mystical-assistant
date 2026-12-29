/* The Lessons tab: where to read them on the desktop, asked for by a press. A desktop that shut this phone out and is only
   silent since is still shut (latch.ts): its own words about that are gone by then. */
import { useSyncExternalStore } from "react";
import type { LessonsBook } from "../../../shared/lessons/index.ts";
import type { Level } from "../../../shared/node/index.ts";
import { Lessons } from "../lessons";
import { Txt, useLook, type ChatContext } from "../sidebar";
import type { Latch } from "./latch.ts";

export function LessonsTab({ at, book, latch, level }: { at: ChatContext; book: LessonsBook; latch: Latch; level: Level | null }) {
  const { c } = useLook(), id = at.ref.machine;
  useSyncExternalStore(latch.subscribe, latch.version);
  const machine = at.machine ?? { id, name: "That desktop" };
  if (level === "admin" && !at.machine?.trouble && at.machine?.state !== "removed" && latch.state(id) === "shut") return <Txt testID="lessons-closed" color={c.txm} style={{ padding: 16 }} accessibilityLiveRegion="polite">{`${machine.name} hasn't let this phone in again yet, so nothing is asked.`}</Txt>;
  return <Lessons book={book} machine={machine} chatId={at.ref.id} level={level} />;
}
