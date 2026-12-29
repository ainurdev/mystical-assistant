/* The transcript's rows. Each is drawn again only when its own row object changed (fold.ts keepSame). */
import { createContext, memo, useContext, useState } from "react";
import { View } from "react-native";
import { fade, mix } from "../../../shared/themes";
import type { Picture } from "../../../shared/gallery/index.ts";
import type { Row, Step } from "../../../shared/sessions/index.ts";
import { isActivity } from "../../../shared/butlerActivity/index.ts";
import type { AutoNote } from "../../../shared/automaticPrompts/index.ts";
import type { EventRow } from "../../../shared/eventRows/index.ts";
import { ActivityCard, SentText, type Activity } from "../butlerActivity";
import type { EndingContext } from "../../../shared/turnOutcomes/index.ts";
import { AskAside } from "../chatAside";
import { NamedFiles } from "../fileReferences";
import { EventRowView, type EventRowViewProps } from "../eventRows";
import { PictureStrip } from "../gallery";
import { Icon, Tap, Txt, useLook } from "../sidebar";
import { TurnEnd } from "../turnOutcomes";
import { Glyph, TAP } from "./glyph";
import { Markdown } from "./Markdown";

/** "14:02" today, else with its day. */
export function clockOf(at: number): string {
  const d = new Date(at * 1000), two = (n: number) => String(n).padStart(2, "0"), time = `${two(d.getHours())}:${two(d.getMinutes())}`;
  return d.toDateString() === new Date().toDateString() ? time : `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${time}`;
}
const spell = (ms: number): string => (ms < 1000 ? "" : ms < 60_000 ? `${Math.round(ms / 1000)} s` : `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`);
const MOST = 6000;
/** The end of a long output: that is where a command says how it went. */
const tail = (s: string): string => (s.length > MOST ? `The first ${s.length - MOST} characters aren't shown.\n…${s.slice(-MOST)}` : s);

/** All of the chat's, which the gallery pages through. Not a prop: a new one would draw every row again. */
export const AllPictures = createContext<readonly Picture[]>([]);
function Here({ of }: { of: readonly Picture[] }) {
  const all = useContext(AllPictures);
  return <PictureStrip pictures={of} all={all} />;
}

function Said({ text, foot, wash }: { text: string; foot: string; wash: number }) {
  const { c, theme } = useLook();
  return (
    <View style={{ marginTop: 16, paddingHorizontal: 14, paddingVertical: 11, gap: 5, borderWidth: 1, borderColor: c.line, borderRadius: theme.radius.l, backgroundColor: mix(c.acc, wash, c.panel) }}>
      {!!text && <Txt selectable lead={1.45} color={c.txb}>{text}</Txt>}
      <Txt mono size={12} color={c.txd}>{foot}</Txt>
    </View>
  );
}

const sent = (row: EventRow) => (row.parts?.length ? row.parts.map((p, i) => <SentText key={i} part={p} />) : null);
/** What Mystical sent by itself: a shut card, as the dashboard's one-line note, and never in the look of a person's own words. */
function Auto({ row, note, foot, open, onOpen }: { row: Extract<Row, { k: "prompt" | "added" }>; note: AutoNote; foot: string; open: boolean; onOpen: (key: string) => void }) {
  const { title, tease, why, parts } = note;
  return <EventRowView row={{ key: row.key, turn: row.turn, kind: "butler", outcome: "none", title, note: [foot, why].filter(Boolean).join(", "), tease, parts }} open={open} onOpen={onOpen} detail={sent} />;
}

const WORD: Record<Step["state"], string> = { running: "running", done: "", failed: "failed", unknown: "end not seen" };

function StepRow({ step, pictures }: { step: Step; pictures: readonly Picture[] }) {
  const { c, theme } = useLook();
  const [open, setOpen] = useState(false);
  const more = [step.detail !== step.text && step.detail, step.patch?.join("\n"), step.output && tail(step.output)].filter(Boolean).join("\n\n");
  const text = step.text.length > 300 ? `${step.text.slice(0, 300)}…` : step.text;
  const full = more || (text !== step.text ? step.text : "");
  const side = [WORD[step.state], step.stat, step.ms ? spell(step.ms) : ""].filter(Boolean).join(", ");
  const line = (
    <Txt mono size={12.5} lead={1.4} color={step.state === "failed" ? c.err : c.tool} style={{ flex: 1 }}>
      {step.name}{text ? `  ${text}` : ""}{side ? <Txt mono size={12.5} color={step.state === "failed" ? c.err : c.txd}>{`  ${side}`}</Txt> : null}
    </Txt>
  );
  return (
    <View>
      {full ? (
        <Tap label={[step.name, text, side].filter(Boolean).join(", ")} state={{ expanded: open }} onPress={() => setOpen(!open)}
          style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: TAP, paddingHorizontal: 12 }}>
          {line}<Icon name={open ? "chevron-down" : "chevron-right"} size={16} color={c.txd} />
        </Tap>
      ) : <View accessible style={{ paddingHorizontal: 12, paddingVertical: 5 }}>{line}</View>}
      {open && !!full && (
        <View style={{ marginHorizontal: 12, marginBottom: 8, paddingHorizontal: 10, paddingVertical: 8, borderRadius: theme.radius.s, backgroundColor: c.panel3 }}>
          <Txt selectable mono size={12} lead={1.5}>
            {full.split("\n").map((l, i) => <Txt key={i} mono size={12} lead={1.5} color={step.patch && l.startsWith("+") ? c.ok : step.patch && l.startsWith("-") ? c.err : c.txm}>{`${i ? "\n" : ""}${l}`}</Txt>)}
          </Txt>
        </View>
      )}
      {pictures.length > 0 && <View style={{ paddingHorizontal: 12, paddingBottom: 8 }}><Here of={pictures} /></View>}
    </View>
  );
}

function Work({ row, open, onOpen, pictures = [] }: { pictures?: readonly Picture[]; row: Extract<Row, { k: "work" }>; open: boolean; onOpen: (key: string) => void }) {
  const { c, theme } = useLook();
  const n = row.steps.length, bad = row.steps.filter((s) => s.state === "failed").length, ms = row.steps.reduce((a, s) => a + (s.ms ?? 0), 0);
  const last = row.running ? row.steps.at(-1) : undefined;
  const sum = [`${n} ${n === 1 ? "step" : "steps"}`, spell(ms), bad && `${bad} failed`].filter(Boolean).join(", ");
  // What the agent chose to show stands there without opening anything, and so does what has no step.
  const steps = new Set(row.steps.map((s) => s.key)), shown = pictures.filter((p) => p.kind === "shown" || !steps.has(p.at));
  return (
    <>
    <View style={{ marginTop: 12, borderWidth: 1, borderColor: c.line, borderRadius: theme.radius.m, backgroundColor: c.panel2, overflow: "hidden" }}>
      <Tap label={`Work, ${sum}`} state={{ expanded: open }} onPress={() => onOpen(row.key)} style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: TAP, paddingHorizontal: 12, paddingVertical: 6 }}>
        <Glyph name="wrench" size={17} color={c.txm} />
        <View style={{ flex: 1 }}>
          <Txt size={14} color={c.txm}><Txt size={14} w="600" color={c.txh}>Work</Txt>{`  ${sum}`}</Txt>
          {last && !open && <Txt mono size={12.5} color={c.tool} lines={1}>{`${last.name}  ${last.text}`}</Txt>}
        </View>
        <Icon name={open ? "chevron-down" : "chevron-right"} size={18} />
      </Tap>
      {open && <View style={{ paddingBottom: 7 }}>{row.steps.map((s) => <StepRow key={s.key} step={s} pictures={pictures.filter((p) => p.at === s.key && p.kind !== "shown")} />)}</View>}
    </View>
    {shown.length > 0 && <Here of={shown} />}
    </>
  );
}

/** In the open and never behind the Work row. The edge has the colour, as on a turn's end: the words are read in every theme. */
function Warning({ title, text }: { title: string; text: string }) {
  const { c, theme } = useLook();
  return (
    <View testID="turn-warning" accessible accessibilityLabel={`${title}. ${text}`}
      style={{ marginTop: 14, gap: 4, paddingLeft: 12, paddingRight: 10, paddingVertical: 9, borderWidth: 1, borderLeftWidth: 3, borderColor: c.line, borderLeftColor: c.warn, borderRadius: theme.radius.s, backgroundColor: c.panel2 }}>
      <Txt selectable size={14} w="700" lead={1.35} color={c.txb}>{title}</Txt>
      <Txt selectable size={13.5} lead={1.45} color={c.txm}>{text}</Txt>
    </View>
  );
}

interface RowProps extends Omit<EventRowViewProps, "row"> { row: Row; activity?: Activity; /** For an "end" row only. */ context?: EndingContext; /** What stands under it: pictureRows.ts. */ pictures?: readonly Picture[] }

export const RowView = memo(function RowView(p: RowProps) {
  const { row, pictures } = p, body = <Body {...p} />;
  if (!pictures?.length || row.k === "work") return body;
  // A figure's row has its caption as the title already.
  return <>{body}<Here of={row.k === "event" && row.row.kind === "figure" ? pictures.map((x) => ({ ...x, caption: undefined })) : pictures} /></>;
});

function Body({ row, open, onOpen, slots, onOpenChat, detail, under, activity, context, pictures }: RowProps) {
  const { c } = useLook();
  switch (row.k) {
    case "prompt": return row.note ? <Auto row={row} note={row.note} foot={`${clockOf(row.at)}, sent by Mystical`} open={open} onOpen={onOpen} /> : <Said text={row.text} foot={`${row.files ? `${row.files === 1 ? "1 file" : `${row.files} files`}, ` : ""}${clockOf(row.at)}${row.auto ? ", sent by Mystical" : row.held ? ", not all of it is shown" : ""}`} wash={row.auto ? 0 : 0.09} />;
    case "added": return row.note ? <Auto row={row} note={row.note} foot="Added by Mystical" open={open} onOpen={onOpen} /> : <Said text={row.text} foot={row.auto ? "Added by Mystical" : "Added to the work"} wash={row.auto ? 0 : 0.09} />;
    case "text": return <View style={{ marginTop: 14 }}><Markdown text={row.text} /><NamedFiles text={row.text} answer={row.answer} /><AskAside text={row.text} said={row.said} /></View>;
    case "end": return context ? <TurnEnd ending={row.ending} context={context} /> : null;
    case "event": return isActivity(row.row) ? <ActivityCard row={row.row} open={open} onOpen={onOpen} activity={activity} /> : <EventRowView row={row.row} open={open} onOpen={onOpen} slots={slots} onOpenChat={onOpenChat} detail={detail} under={under} />;
    case "warning": return <Warning title={row.title} text={row.text} />;
    case "work": return <Work row={row} open={open} onOpen={onOpen} pictures={pictures} />;
    case "note": {
      const color = { plain: c.txm, ok: c.ok, bad: c.err, ask: c.ask }[row.tone];
      return (
        <View accessible style={{ flexDirection: "row", gap: 9, marginTop: 13 }}>
          <View style={{ width: 7, height: 7, borderRadius: 4, marginTop: 6, backgroundColor: row.tone === "plain" ? fade(c.txl, 0.8) : color }} />
          <Txt selectable size={13.5} lead={1.4} color={row.tone === "bad" ? c.err : c.txm} style={{ flex: 1 }}>{row.text}</Txt>
        </View>
      );
    }
  }
}
