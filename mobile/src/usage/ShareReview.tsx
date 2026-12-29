/* What "Share as a table" would hand to another app, before it does. It draws the text itself,
   line by line, so there is no second version of it to trust. Android back is Cancel. */
import { Modal, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useHold } from "../chatLinks/holds";
import { some, type Review } from "../../../shared/usage/index.ts";
import { Button, Txt, useLook } from "../sidebar";
import { Note } from "./parts";

export function ShareReview({ review, desktop, onCancel, onShare }: { review: Review; desktop: string; onCancel: () => void; onShare: () => void }) {
  useHold(true);
  const { c, still, theme } = useLook(), inset = useSafeAreaInsets();
  return (
    <Modal visible animationType={still ? "none" : "slide"} onRequestClose={onCancel} statusBarTranslucent navigationBarTranslucent>
      <View accessibilityViewIsModal style={{ flex: 1, backgroundColor: c.canvas, paddingTop: inset.top, paddingLeft: inset.left, paddingRight: inset.right }}>
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ width: "100%", maxWidth: 640, alignSelf: "center", padding: 16, gap: 10 }}>
          <Txt size={18} w="700" color={c.txb} accessibilityRole="header">Check before you share</Txt>
          <Note>{`This is all that would be shared from ${desktop}: ${review.projects ? `${some(review.projects, "project")}, also those the tab adds together` : "the week's totals"}. Names that look like a folder path or an address are left out. Nothing has left this phone yet.`}</Note>
          {review.lastKnown && <Note tone="care">{`${desktop} hasn't confirmed these figures. The text says they are the last known.`}</Note>}
          <View style={{ padding: 12, gap: 4, borderWidth: 1, borderColor: c.line2, borderRadius: theme.radius.m, backgroundColor: c.panel3 }}>
            {review.text.split("\n").map((line, i) => (
              // The ruler under the head is for the eye; the columns are read with pauses.
              <Txt key={i} mono size={13} lead={1.45} color={c.txh} accessible={/\w/.test(line)} accessibilityElementsHidden={!/\w/.test(line)} importantForAccessibility={/\w/.test(line) ? "yes" : "no"}
                accessibilityLabel={line.replace(/^\| | \|$/g, "").replace(/ \| /g, ", ")}>{line}</Txt>
            ))}
          </View>
        </ScrollView>
        <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 8, paddingHorizontal: 16, paddingTop: 8, paddingBottom: inset.bottom + 8, borderTopWidth: 1, borderTopColor: c.line, backgroundColor: c.panel3 }}>
          <Button label="Cancel" onPress={onCancel} />
          <Button label="Share this text" primary onPress={onShare} />
        </View>
      </View>
    </Modal>
  );
}
