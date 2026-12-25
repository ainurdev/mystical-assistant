/* A boundary for one part of a screen: an entry of a transcript, the card that waits. */
import type { ComponentType } from "react";
import type { Kind, Place } from "../../../shared/screenRecovery/index.ts";
import { useLook } from "../sidebar/look";
import { lookOf } from "./look";
import { ScreenRecovery } from "./ScreenRecovery";

/**
 * The same component, with the same props, that can fail alone. Make it once, outside render.
 * `at` says which one it draws: another card is drawn anew, new words in the same entry aren't.
 *
 * Only for a part whose absence misleads nobody. The composer's controls aren't one: they show the
 * mode and the picked files, and Send mustn't stand there without them. They fail with their chat.
 */
export function guarded<P extends object>(kind: Extract<Kind, "row" | "card">, Part: ComponentType<P>, at: (props: P) => Place, desktop?: (props: P) => string) {
  return function Guarded(props: P) {
    const look = useLook();
    return <ScreenRecovery kind={kind} at={at(props)} desktop={desktop?.(props)} look={lookOf(look)} draw={() => <Part {...props} />} />;
  };
}
