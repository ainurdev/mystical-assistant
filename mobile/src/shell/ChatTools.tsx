/* What the app adds to an open chat's words: suggestions for the message being typed. It reads
   the open chat and the lists itself, so it goes with whichever hears first that access is gone (latest.ts). */
import { useMemo, useSyncExternalStore } from "react";
import type { DraftOwner } from "../../../shared/composerSuggestions/index.ts";
import type { ChatSession, Snapshot } from "../../../shared/sessions/index.ts";
import { SuggestionList, type ComposerSuggestions, type SuggestBox } from "../composerSuggestions";
import type { Desktops } from "../data/desktops";
import { asOfNow } from "./latest";

/** Over the message field. A press is judged by what is true at that press, and not by what was drawn. */
export function Suggestions({ engine, desktops, now, session, box }: { engine: ComposerSuggestions; desktops: Desktops; now: Snapshot; session: ChatSession; box: SuggestBox }) {
  useSyncExternalStore(desktops.subscribe, desktops.data);
  const owner = useMemo<DraftOwner>(() => ({ getSnapshot: () => asOfNow(desktops, session.getSnapshot()), setDraft: session.setDraft }), [desktops, session]);
  return <SuggestionList engine={engine} now={asOfNow(desktops, now)} session={owner} box={box} desktop={now.desktop?.info.name ?? "that desktop"} project={now.project?.split("/").pop() || "this project"} />;
}
