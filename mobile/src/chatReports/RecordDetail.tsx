/* What is behind an open report or plan row of #89. The row itself, its title, size and outcome stay
   #89's. A short text is read right here; a long one opens over the screen. */
import { memo, useMemo, type ReactNode } from "react";
import { View } from "react-native";
import { hasDetail, lacks, noFileHere, piecesOf, sayKept, sayWhy, shownOf, type RowLike } from "../../../shared/chatReports/index.ts";
import { Button, Txt, useLook } from "../sidebar";
import { useRoom } from "./ChatReports";
import { Source } from "./Reader";
import { Words } from "./Words";

/** Up to here a text isn't worth a page of its own. */
const SHORT = 1200;

const RecordDetail = memo(function RecordDetail({ row }: { row: RowLike }) {
  const { c } = useLook(), { desktop, gate, by, open } = useRoom();
  const s = useMemo(() => shownOf(row), [row]);
  const short = useMemo(() => (s?.kept && s.kept.text.length <= SHORT ? piecesOf(s.kept.text) : null), [s]);
  if (!s) return null;
  const why = lacks(s) ? noFileHere(s, gate) : null;
  return (
    <View testID="report-detail" style={{ gap: 12 }}>
      {!!s.summary && <Txt selectable size={14} lead={1.5}>{s.summary}</Txt>}
      <Source {...sayKept(s)} doubt={!s.kept || s.kept.is !== "whole"} />
      {short && (short.length ? short.map((p, i) => <Words key={i} text={p.text} by={by} />) : <Txt color={c.txm}>There is no text in it.</Txt>)}
      {s.kept && !short && <Button label={s.kind === "plan" ? "Read the plan" : "Read the report"} disabled={!gate} onPress={() => open(s, false)} />}
      {lacks(s) && (why ? <Txt size={13.5} lead={1.45} color={c.txm}>{sayWhy(why, desktop).text}</Txt> : (
        <>
          <Txt size={13.5} lead={1.45} color={c.txm}>{`${desktop} may have a file at the report's place today. It needn't be this report. You see which file it would be before you choose to read it.`}</Txt>
          <Button label="Look for today's file" onPress={() => open(s, true)} />
        </>
      ))}
    </View>
  );
});

/** For EventRowView's `detail`: null for every row that is neither. */
export const recordDetail = (row: RowLike): ReactNode => (hasDetail(row) ? <RecordDetail row={row} /> : null);
