/* One permission card's own details, for the card that already exists (sessions/Cards.tsx): its
   frame, its buttons, its key and its one answer stay there. */
import { useCallback, useState, type ReactNode } from "react";
import { View } from "react-native";
import { besidePlan, detailsOf, explanationOf, MOST_WORDS, refuseText, type CardDetails } from "../../../shared/cardDetails/index.ts";
import { onPlace, type Card, type Place } from "../../../shared/node/index.ts";
import { Txt, useLook } from "../sidebar";
import { Command, isLong } from "./Command";
import { Explanation, useWaited } from "./Explanation";
import { ReasonField, type Words } from "./Reason";
import { Special } from "./Special";

/** What `asking()` in shared/sessions says of the card. */
export interface Asking { title: string; body: string; mono: boolean; cwd?: string; where?: string; why?: string; warn?: string }

export interface CardParts extends CardDetails {
  title: string;
  /** Why Allow is off now, or null. Shown by <DetailsFoot>. */
  noAllow: string | null;
  /** The Deny button's word, and whether its words can go. */
  deny: string;
  noDeny: boolean;
  /** What goes along with a Deny; undefined without any. */
  say: string | undefined;
  wrong: string | null;
  words: Words;
  onRead: () => void;
}

export function useCardDetails(card: Card, desktop: string, asked: Asking, words: Words, place: Place): CardParts {
  const loading = explanationOf(card)?.state === "loading", waited = useWaited(card.cmd?.digest, loading);
  const d = detailsOf(card, desktop, waited, place), long = !!d.command && isLong(d.command);
  const [read, setRead] = useState(false), onRead = useCallback(() => setRead(true), []);
  const say = d.noWords ? "" : words.text.trim(), wrong = say ? refuseText(say) : null, plan = card.tool_name === "ExitPlanMode";
  return {
    ...d, words, onRead, wrong, noDeny: !!wrong,
    title: d.guidance?.title ?? (d.command?.ask ? `${place.at === "unknown" ? "" : `${onPlace(place, desktop).trim().replace(/^./, (x) => x.toUpperCase())}: `}${d.command.ask}` : asked.title),
    noAllow: d.guidance ? null : d.refuse ?? (long && !read ? "Read the command to its end before you allow it." : say ? "Your words only go with a Deny. Clear them to allow it." : null),
    deny: plan ? (say ? "Keep planning, with these words" : "Keep planning") : say ? "Deny with these words" : "Deny",
    say: say ? say.slice(0, MOST_WORDS) : undefined,
  };
}

/** Between the card's title and its buttons. `prose` draws a plan: the chat's own Markdown. */
export function DetailsBody({ parts, card, asked, prose }: { parts: CardParts; card: Card; asked: Asking; prose: (text: string) => ReactNode }) {
  const { c, theme } = useLook(), beside = besidePlan(card);
  if (parts.guidance) return <Special about={{ ...parts.guidance, title: "" }} />;
  const box = (text: string) => (
    <View style={{ paddingHorizontal: 12, paddingVertical: 10, borderWidth: 1, borderColor: c.line2, borderRadius: theme.radius.s, backgroundColor: c.panel3 }}>
      <Txt selectable mono size={13} lead={1.5} color={c.txh}>{text}</Txt>
    </View>
  );
  return (
    <>
      {parts.command ? <Command cmd={parts.command} onRead={parts.onRead} /> : (
        <>
          {asked.mono ? box(asked.body) : prose(asked.body)}
          {!!beside && <><Txt size={13.5} lead={1.4} w="600" color={c.warn}>Going ahead also accepts this:</Txt>{box(beside)}</>}
          {!!asked.warn && <Txt size={13.5} lead={1.4} w="600" color={c.warn}>{asked.warn}</Txt>}
        </>
      )}
      {parts.explanation && <Explanation said={parts.explanation} />}
    </>
  );
}

/** Right above the buttons, so why Allow is off stands beside it. */
export function DetailsFoot({ parts, disabled, onTyping }: { parts: CardParts; disabled: boolean; onTyping?: () => void }) {
  const { c } = useLook();
  return (
    <>
      {!!parts.noAllow && <Txt testID="no-allow" size={13.5} lead={1.4} w="600" color={c.warn} accessibilityLiveRegion="polite">{parts.noAllow}</Txt>}
      {parts.noWords ? <Txt size={13} lead={1.4} color={c.txd}>{parts.noWords}</Txt> : <ReasonField words={parts.words} wrong={parts.wrong} disabled={disabled} onTyping={onTyping} />}
    </>
  );
}
