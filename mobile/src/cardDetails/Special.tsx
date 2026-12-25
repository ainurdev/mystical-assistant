/* A request this phone leaves to the desktop: what it is, what to do there, and why not here. It
   has no field and no yes. */
import { View } from "react-native";
import type { Guidance } from "../../../shared/cardDetails/index.ts";
import { Icon, Txt, useLook } from "../sidebar";
import { plain } from "./Command";

export function Special({ about }: { about: Guidance }) {
  const { c } = useLook();
  return (
    <View testID={`special-${about.kind}`} style={{ gap: 10 }}>
      {!!about.title && <Txt size={16} w="700" color={c.txb} lead={1.35} accessibilityRole="header">{plain(about.title)}</Txt>}
      {!!about.why && <Txt size={14} lead={1.45} color={c.txm}>{`The agent says: ${plain(about.why)}`}</Txt>}
      <View style={{ gap: 7 }}>
        {about.steps.map((s, i) => (
          <View key={s} accessible accessibilityLabel={`${i + 1}. ${s}`} style={{ flexDirection: "row", gap: 9 }}>
            <Txt size={14} w="700" lead={1.45} color={c.txm}>{`${i + 1}.`}</Txt>
            <Txt size={14} lead={1.45} style={{ flex: 1 }}>{s}</Txt>
          </View>
        ))}
      </View>
      <View style={{ flexDirection: "row", gap: 9 }}>
        <Icon name={about.kind === "secret" || about.kind === "sign_in" ? "lock" : "monitor"} size={18} />
        <Txt size={13.5} lead={1.45} color={c.txm} style={{ flex: 1 }}>{about.care}</Txt>
      </View>
    </View>
  );
}
