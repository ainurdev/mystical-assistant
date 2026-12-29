/* A chat a teammate sent, to read. It has no composer, no link, no picture and no way to answer: only
   text, and a button for each further read. */
import { useMemo, useState } from "react";
import { FlatList, View } from "react-native";
import { ago, COPY_LIMITS, rowsOf, sayCopy, sayHidden, sayOlder, type Copy, type CopyRow, type Room } from "../../../shared/teamShares/index.ts";
import { Button, Icon, Tap, Txt, useLook } from "../sidebar";
import { useNow } from "../sidebar/parts";
import { Asked, Buttons, Care, Note, Theirs } from "./parts";

function Steps({ row, open, onOpen }: { row: Extract<CopyRow, { k: "steps" }>; open: boolean; onOpen: () => void }) {
  const { c, theme } = useLook(), bad = row.steps.filter((s) => s.failed).length;
  const label = `${row.steps.length === 1 ? "1 step" : `${row.steps.length} steps`}${bad ? `, ${bad} failed` : ""}`;
  return (
    <View style={{ borderWidth: 1, borderColor: c.line, borderRadius: theme.radius.m, backgroundColor: c.panel3 }}>
      <Tap label={label} state={{ expanded: open }} onPress={onOpen} style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 48, paddingHorizontal: 12 }}>
        <Txt size={14} color={bad ? c.warn : c.txm} style={{ flex: 1 }}>{label}</Txt>
        <Icon name={open ? "chevron-down" : "chevron-right"} size={18} color={c.txd} />
      </Tap>
      {open && (
        <View style={{ gap: 8, paddingHorizontal: 12, paddingBottom: 12 }}>
          {row.steps.map((s, i) => (
            <View key={i} accessible accessibilityLabel={`${s.failed ? "Failed: " : ""}${s.name}, ${s.text}`} style={{ gap: 1 }}>
              <Txt size={13} w="600" color={s.failed ? c.warn : c.txm}>{s.failed ? `${s.name}, failed` : s.name}</Txt>
              {!!s.text && <Txt mono size={13} lead={1.4} color={c.tx}>{s.text}</Txt>}
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

function Line({ row, copy, who, desktop, now, open, onOpen }: { row: CopyRow; copy: Copy; who: string; desktop: string; now: number; open: boolean; onOpen: () => void }) {
  const { c } = useLook();
  switch (row.k) {
    case "turn": return <Txt accessibilityRole="header" size={13} w="600" color={c.txd} style={{ paddingTop: 12 }}>{`Turn ${row.n} of ${row.of}, ${ago(row.at, now)}`}</Txt>;
    case "asked": return <Theirs who={row.more ? `${who}, going on` : `${who} asked their agent`} text={row.text} />;
    case "added": return <Theirs who={row.more ? `${who}, going on` : `${who} added`} text={row.text} />;
    case "said": return <Txt lead={1.5} color={c.tx}>{row.text}</Txt>;
    case "note": return <Txt size={14} lead={1.45} color={row.bad ? c.warn : c.txm}>{row.text}</Txt>;
    case "steps": return <Steps row={row} open={open} onOpen={onOpen} />;
    case "left": { const text = sayHidden(copy.turns[row.turn]!, desktop); return text ? <Note>{text}</Note> : null; }
  }
}

export function CopyView({ copy, who, sender, desktop, bottom, onAgain, onOlder, onBefore }: {
  copy: NonNullable<Room["copy"]>; who: string; sender: (p: Copy["before"] & object) => string; desktop: string; bottom: number; onAgain: () => void; onOlder: () => void; onBefore: () => void;
}) {
  const { c } = useLook(), now = useNow(), [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const got = copy.slot?.k === "got" ? copy.slot.value : null, rows = useMemo(() => (got ? rowsOf(got) : []), [got]);
  const flip = (key: string) => setOpen((was) => { const next = new Set(was); if (!next.delete(key)) next.add(key); return next; });
  const before = copy.before?.k === "got" ? copy.before.value : null;
  return (
    <FlatList<CopyRow> testID="share-copy" data={rows} keyExtractor={(r) => r.key} style={{ flex: 1 }} extraData={open} initialNumToRender={12} windowSize={9}
      maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
      renderItem={({ item }) => <View style={{ paddingBottom: 12 }}><Line row={item} copy={got!} who={who} desktop={desktop} now={now} open={open.has(item.key)} onOpen={() => flip(item.key)} /></View>}
      ListHeaderComponent={
        <View style={{ gap: 10, paddingBottom: 6 }}>
          <Care>{sayCopy(who, desktop)}</Care>
          <Note>{COPY_LIMITS}</Note>
          <Asked slot={copy.slot} desktop={desktop} busy={`Asking ${desktop} for its last turns…`} again="Read it again" onAgain={onAgain} />
          {got?.before && (
            <View style={{ gap: 10 }}>
              <Note>{`It goes on from an earlier chat of ${sender(got.before)}.`}</Note>
              {!copy.before && <Buttons><Button label="Read what came before" onPress={onBefore} /></Buttons>}
              <Asked slot={copy.before} desktop={desktop} busy="Asking for what came before…" again="Ask again" onAgain={onBefore} />
              {before?.turns.map((t, i) => (
                <View key={i} style={{ gap: 6 }}>
                  <Theirs who={`Before, ${sender(got.before!)} asked`} text={t.prompt || "(no words)"} />
                  <Txt lead={1.5} color={c.tx}>{t.answer || "(no answer in words)"}</Txt>
                </View>
              ))}
            </View>
          )}
          {got && got.older !== null && (
            <View style={{ gap: 4 }}>
              <Note>{sayOlder(got)}</Note>
              {!copy.more && <Buttons><Button label="Read earlier turns" onPress={onOlder} /></Buttons>}
              <Asked slot={copy.more} desktop={desktop} busy="Asking for earlier turns…" again="Ask again" onAgain={onOlder} />
            </View>
          )}
          {got && !got.turns.length && <Note>There are no turns in it.</Note>}
        </View>
      }
      contentContainerStyle={{ width: "100%", maxWidth: 640, alignSelf: "center", paddingHorizontal: 16, paddingTop: 12, paddingBottom: bottom + 24 }} />
  );
}
