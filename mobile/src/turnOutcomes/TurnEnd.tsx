/* Why a turn ended, under its last row. It only says: no button, no request, and no word of the error
   itself. A limit's controls are ChatLimit's, a card's are the card dock's. */
import { memo } from "react";
import { View } from "react-native";
import { sayEnding, type EndingContext, type TurnEnding } from "../../../shared/turnOutcomes/index.ts";
import { fade } from "../../../shared/themes";
import { Txt, useLook } from "../sidebar";

export interface TurnEndProps {
  /** The same object while nothing changed (fold.ts keepSame). */
  ending: TurnEnding;
  /** `endingContext(now, desktop, limitRow)`, kept in a useMemo. */
  context: EndingContext;
}

export const TurnEnd = memo(function TurnEnd({ ending, context }: TurnEndProps) {
  const { c, theme } = useLook();
  const { title, text, next, tone } = sayEnding(ending, context);
  const edge = { quiet: fade(c.txl, 0.8), care: c.warn, bad: c.err }[tone];
  return (
    // One thing to a screen reader. Only the chat's newest end is told when it comes: older ones are drawn again on every scroll.
    <View testID="turn-end" accessible accessibilityLabel={[`${title}.`, text, next].filter(Boolean).join(" ")} accessibilityLiveRegion={ending.after === "nothing" ? "polite" : "none"}
      style={{ marginTop: 14, gap: 4, paddingLeft: 12, paddingRight: 10, paddingVertical: 9, borderWidth: 1, borderLeftWidth: 3, borderColor: c.line, borderLeftColor: edge, borderRadius: theme.radius.s, backgroundColor: c.panel2 }}>
      {/* The edge has the colour. As text, err is under 4.5:1 on this ground in one theme (Guldur). */}
      <Txt size={14} w="700" lead={1.35} color={c.txb}>{title}</Txt>
      <Txt size={13.5} lead={1.45} color={c.txm}>{text}</Txt>
      {!!next && <Txt size={13.5} lead={1.45} color={c.txb}>{next}</Txt>}
    </View>
  );
});
