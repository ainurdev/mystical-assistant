/* What changed in Mystical on one paired desktop, as that desktop recorded it: a page over everything,
   opened from Settings by that desktop's name. It asks once when it opens and again only on a tap.
   All of it is text: no address, picture or button in it leads anywhere or changes a desktop. */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AccessibilityInfo, AppState, Platform, View } from "react-native";
import type { Level, NodeLink } from "../../../shared/node/index.ts";
import { about, createNotesReader, onDesktop, sayChange, sayFacts, sayKind, sayProblem, sayTime, sayTrouble, type Change, type Update } from "../../../shared/releaseNotes/index.ts";
import { LinkRow, Note, Page } from "../profiles/parts";
import { Button, Group, Label, Txt, useLook, type Machine } from "../sidebar";

export interface ReleaseNotesPageProps {
  /** The app's one wrapped connection, the same object each time. */
  link: NodeLink;
  /** As the lists have it, so that two of one name are told apart. */
  machine: Pick<Machine, "id" | "name" | "state" | "trouble">;
  /** What that desktop last let this phone do. Null: not known, so the desktop is asked. */
  level: Level | null;
  open: boolean; onClose: () => void;
}

export function ReleaseNotesPage(p: ReleaseNotesPageProps) {
  // Nothing of one desktop, or of an earlier visit, goes along to the next.
  return <Page open={p.open} title="Release notes" on={`Mystical on ${p.machine.name}`} step={p.machine.id} onClose={p.onClose}>{p.open && <Notes key={p.machine.id} {...p} />}</Page>;
}

function Notes({ link, machine, level }: ReleaseNotesPageProps) {
  const { name, state, trouble } = machine;
  // Removed, another machine at the address, or a refusal. It stands until the desktop answers as itself: silence after it clears the sign and proves nothing.
  const said = state === "removed" ? sayProblem({ kind: "refused", why: "unpaired", message: "" }, name) : trouble ? sayTrouble(trouble, name) : null;
  const [held, setHeld] = useState(said), stands = said ?? (state === "online" ? null : held);
  useEffect(() => { setHeld(stands); }, [stands]);
  const why = stands ?? (level !== null && level !== "admin" ? sayProblem({ kind: "access", message: "" }, name) : null);
  // Opening the page asks, once. After anything that shut it, a press does.
  const ask = useRef(why === null);
  useEffect(() => { ask.current = false; }, []);
  return why === null ? <Read link={link} id={machine.id} name={name} ask={ask.current} /> : <Status text={why} bad />;
}

/** The notes, for one unbroken spell of access. Its end takes the reader along, with the reply on its way and any press left over. */
function Read({ link, id, name, ask }: { link: NodeLink; id: string; name: string; ask: boolean }) {
  const [reader] = useState(() => createNotesReader(link, id)), { notes: shown, at, problem, loading } = useSyncExternalStore(reader.subscribe, reader.get);
  const [unfolded, setUnfolded] = useState<number | null>(null), first = useRef(ask);
  useEffect(() => { if (first.current) void reader.read(); return () => reader.close(); }, [reader]);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => { if (s === "background") reader.leave(); });
    return () => sub.remove();
  }, [reader]);

  const old = shown && problem ? ` These were read ${sayTime(at)}.` : "";
  const status = problem ? sayProblem(problem, name) + old : loading ? `Asking ${name}…` : shown ? `Read from ${name} ${sayTime(at)}.` : "";

  const list = (label: string, of: Update[]) => of.length > 0 && (
    <View><Label>{label}</Label>
      <Group>{of.map((u, i) => (
        <View key={u.id}>
          <LinkRow first={!i} label={u.title} sub={sayKind(u)} open={unfolded === u.id} onPress={() => setUnfolded(unfolded === u.id ? null : u.id)} />
          {unfolded === u.id && <Unfolded u={u} desktop={name} />}
        </View>
      ))}</Group>
    </View>
  );
  return (
    <View style={{ gap: 4 }}>
      <Status text={status} bad={!!problem} />
      <View style={{ flexDirection: "row", paddingVertical: 4 }}><Button label={shown ? "Read again" : problem || loading ? "Try again" : "Read the notes"} disabled={loading} onPress={() => void reader.read()} /></View>
      {!shown && !problem && !loading && <Note>{`${name} lets this phone read its notes. Nothing is read until you press.`}</Note>}
      {shown && about(name).map((x) => <Note key={x}>{x}</Note>)}
      {shown && list("Not taken yet", shown.updates.filter((u) => u.kind === "waiting"))}
      {shown && list("Recorded updates", shown.updates.filter((u) => u.kind === "recorded"))}
      {shown && !shown.updates.length && !shown.skipped && <Note>{`${name} has no release notes yet. It writes them when it starts after an update.`}</Note>}
      {!!shown?.skipped && <Note>{`${shown.skipped} more can't be read by this app. ${name} shows them in its changelog.`}</Note>}
      {shown?.full && <Note>{`${name} sends only its newest 50 updates.`}</Note>}
      {shown && <Note>{onDesktop(name)}</Note>}
    </View>
  );
}

function Status({ text, bad }: { text: string; bad: boolean }) {
  const { c } = useLook();
  // Android speaks the live region. iPhone has none.
  useEffect(() => { if (Platform.OS === "ios" && text) AccessibilityInfo.announceForAccessibility(text); }, [text]);
  return <Txt size={14} lead={1.45} color={bad ? c.warn : c.txm} accessibilityLiveRegion="polite" style={{ paddingVertical: 6, paddingHorizontal: 2 }}>{text}</Txt>;
}

function Unfolded({ u, desktop }: { u: Update; desktop: string }) {
  const { c } = useLook();
  return (
    <View style={{ gap: 12, paddingHorizontal: 12, paddingTop: 4, paddingBottom: 14 }}>
      {u.changes.map((x, i) => <Line key={i} x={x} desktop={desktop} />)}
      <View style={{ gap: 2 }}>{sayFacts(u, desktop).map((x) => <Txt key={x} size={13} lead={1.4} color={c.txd}>{x}</Txt>)}</View>
    </View>
  );
}

/** One change. A screen reader hears it as one thing. */
function Line({ x, desktop }: { x: Change; desktop: string }) {
  const { c } = useLook(), more = sayChange(x, desktop);
  return (
    <View accessible accessibilityLabel={[x.area, x.text, ...more].filter(Boolean).join(". ")} style={{ gap: 2 }}>
      {!!x.area && <Txt w="600" color={c.txh}>{x.area}</Txt>}
      <Txt lead={1.45} color={c.tx}>{x.text}</Txt>
      {more.map((m) => <Txt key={m} size={13} lead={1.4} color={c.txm}>{m}</Txt>)}
    </View>
  );
}
