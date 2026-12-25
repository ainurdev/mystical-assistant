/* What a small model on the desktop makes of the command. It stands under the command and never in
   its place, says whose words it is, and no button waits for it. */
import { useEffect, useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { GIVE_UP_MS, type Explanation as Said } from "../../../shared/cardDetails/index.ts";
import { Txt, useLook } from "../sidebar";
import { plain } from "./Command";

/** True once an explanation of `digest` has been awaited longer than the desktop itself would. */
export function useWaited(digest: string | undefined, loading: boolean): boolean {
  const [over, setOver] = useState<string | null>(null);
  useEffect(() => {
    if (!loading || !digest) return;
    const t = setTimeout(() => setOver(digest), GIVE_UP_MS);
    return () => clearTimeout(t);
  }, [digest, loading]);
  return !!digest && over === digest;
}

export function Explanation({ said }: { said: Said }) {
  const { c, theme, still } = useLook();
  return (
    <View testID="explanation" accessibilityLiveRegion="polite" accessibilityState={{ busy: said.state === "loading" }}
      style={{ gap: 4, paddingHorizontal: 12, paddingVertical: 9, borderLeftWidth: 2, borderLeftColor: c.info, borderRadius: theme.radius.s, backgroundColor: c.panel2 }}>
      <Txt size={13} w="700" color={c.txm}>{said.state === "ready" ? `What it does, by ${plain(said.by)}. Can be wrong.` : "What it does"}</Txt>
      {said.state === "loading" ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          {!still && <ActivityIndicator size="small" color={c.info} />}
          <Txt size={13.5} color={c.txm} style={{ flex: 1 }}>Explaining this command. You can answer without it.</Txt>
        </View>
      ) : said.state === "ready" ? <Txt size={14} lead={1.45} color={c.tx}>{plain(said.text)}</Txt> : null}
      {said.state !== "loading" && !!said.note && <Txt size={13} lead={1.4} color={c.txd}>{plain(said.note)}</Txt>}
    </View>
  );
}
