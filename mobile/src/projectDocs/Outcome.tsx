/* What became of the last change. One nobody knows about stays until it is found or let go. */
import { View } from "react-native";
import { outcomeLine, type DocsDesk, type DocsView } from "../../../shared/projectDocs/index.ts";
import { Button, Txt, useLook } from "../sidebar";
import { Note, Quote } from "./parts";

export function Outcomes({ desk, v }: { desk: DocsDesk; v: DocsView }) {
  const { c, theme } = useLook(), o = v.outcome;
  if (!o) return null;
  const unsure = o.k === "unsure" ? o : null;
  return (
    <View style={{ gap: 9, padding: 12, borderWidth: 1, borderColor: unsure ? c.warn : c.line2, borderRadius: theme.radius.m }}>
      <Note say tone={unsure ? "care" : "quiet"}>{outcomeLine(o, v.source?.desktop ?? "That desktop")}</Note>
      {unsure && <><Quote lines={4}>{unsure.change.k === "drop" ? unsure.change.was.text : unsure.change.text}</Quote><Txt size={13} color={c.txm}>{`Last look at ${new Date(unsure.looked * 1000).toLocaleTimeString()}. If you stop waiting and make it again, there may be two.${v.agreed ? "" : " To look for it, read the docs first."}`}</Txt></>}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {unsure && v.agreed && <Button label="Look for it" disabled={v.busy !== null} onPress={() => void desk.check()} />}
        <Button label={unsure ? "Stop waiting" : "OK"} disabled={v.busy !== null} onPress={desk.dismiss} />
      </View>
    </View>
  );
}
