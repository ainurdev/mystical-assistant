/* A project's code map beside a chat: which folder's map this is, from which commit, whether that is
   still the one checked out, and the way into it.

   The folder is always in words, and only a press changes it. The panel opens on the checkout the chat
   works in. When that is gone, moved or not known it says so, and the project's own folder is a choice.

   It only reads. Making or refreshing a map, turning it on and installing graphify are done at the
   desktop: contract/projectMap/README.md says why. */
import { useEffect, useState, useSyncExternalStore } from "react";
import { AppState, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Level } from "../../../shared/node/index.ts";
import { canLook, clock, createMapView, placeName, placeOf, placeWords, sayAccess, sayMapProblem, sayOff, sayRefresh, sayState, sayTold, type MapClient, type MapFile } from "../../../shared/projectMap/index.ts";
import { Button, Group, Icon, Label, Tap, Txt, useLook, type Machine, type Project } from "../sidebar";
import { MapPages } from "./MapPages";
import { Buttons, COLUMN, Note, Row } from "./parts";

export interface ProjectMapPanelProps {
  /** One for each desktop, kept: `createMapClient(link, desktops.projects(id))`. */
  client: MapClient;
  /** This phone's access there. Null: not known yet, and then nothing is asked. */
  level: Level | null;
  machine: Machine; project: Project;
  /** The folder of the chat this opened from, as the desktop said it (`cwd`). Null: not known. */
  folder: string | null;
  /** Shows one file in the Files tab. It fits #72's FileTarget, and is called only after a fresh look found the same checkout. */
  onOpenFile?: (file: MapFile) => void;
  /** To this desktop's settings (#79), which have the PROJECT MAP switch. */
  onSettings?: () => void;
}

export function ProjectMapPanel(p: ProjectMapPanelProps) {
  // Another desktop, project or folder of the chat is another panel: nothing of the last one is carried over.
  return <Panel key={JSON.stringify([p.machine.id, p.project.id, p.folder])} {...p} />;
}

const nowS = (): number => Date.now() / 1000;
const later = (fn: () => void, ms: number): (() => void) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); };

function Panel({ client, level, machine, project, folder, onOpenFile, onSettings }: ProjectMapPanelProps) {
  const { c, theme } = useLook(), inset = useSafeAreaInsets(), desktop = machine.name;
  const [store] = useState(() => createMapView({ client, project: project.id, first: { folder }, now: nowS, later }));
  const s = useSyncExternalStore(store.subscribe, store.get);
  const [front, setFront] = useState(AppState.currentState !== "background"), [choosing, setChoosing] = useState(false);
  const right = client.nodeId === machine.id && project.machine === machine.id, may = right && level === "admin", removed = machine.state === "removed", online = machine.state === "online";
  useEffect(() => {
    // "inactive" is a glance at the switcher on iOS, not leaving.
    const sub = AppState.addEventListener("change", (x) => { if (x === "active") setFront(true); else if (x === "background") setFront(false); });
    return () => sub.remove();
  }, []);
  useEffect(() => { store.setOn(may && online && front); }, [store, may, online, front]);
  // Not known yet is not a refusal: only a known lower level, or a removal, takes away what was read.
  const lost = removed || !right || (level !== null && level !== "admin");
  useEffect(() => { if (lost) store.forget(); }, [store, lost]);
  useEffect(() => () => store.setOn(false), [store]);

  if (!right) return <View style={{ padding: 16 }}><Note tone="bad">This map is another desktop's.</Note></View>;
  if (removed) return <View style={{ padding: 16 }}><Note say tone="bad">{`${desktop} removed this phone. Pair it again to go on.`}</Note></View>;

  const l = s.look, place = l?.place, home = l ? placeOf(l.places, folder) : null, away = place && home && home.path !== place.path ? home : null;
  const old = !!l && (!s.on || !!s.problem), state = l && sayState(l, nowS()), told = s.told && sayTold(s.told, desktop, nowS());
  const can = !!l && !l.off && !old && !l.state.building, paged = s.trail.length > 0, how = l && !l.off && !l.state.building && sayRefresh(l, old, desktop);
  return (
    <>
      <ScrollView style={{ flex: 1 }} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" automaticallyAdjustKeyboardInsets contentContainerStyle={{ ...COLUMN, paddingTop: 14, paddingBottom: inset.bottom + 24, gap: 10 }}>
        <View style={{ gap: 2 }}>
          <Txt size={18} w="700" color={c.txb} accessibilityRole="header">{`Code map of ${project.name}`}</Txt>
          <Txt size={13.5} color={c.info}>{`On ${desktop}`}</Txt>
        </View>

        {level === null ? <Note>{`This phone's access on ${desktop} isn't known yet.`}</Note> : level !== "admin" ? <Note>{sayAccess(level, desktop)}</Note> : (
          <>
            {!online && <Note say tone="care">{`${desktop} isn't connected.${l ? "" : " Its map can be read once it is."}`}</Note>}
            {online && s.problem && (
              <View style={{ gap: 8 }}>
                <Note say tone="bad">{sayMapProblem(s.problem, desktop)}</Note>
                <Buttons>
                  {canLook(s.problem) && <Button label={s.looking ? "Looking…" : "Look again"} disabled={s.looking} onPress={store.look} />}
                  {!l && s.pick && <Button label="Show the project's own folder" onPress={() => store.pick(null)} />}
                </Buttons>
              </View>
            )}
            {!l && s.looking && <Note>{`Asking ${desktop}…`}</Note>}
          </>
        )}

        {level === "admin" && l && place && state && (
          <>
            {old && s.lookAt !== null && <Note tone="care">{`This is old: last read at ${clock(s.lookAt, nowS())}.`}</Note>}
            <View>
              <Label>Map of</Label>
              <Group>
                <Tap label={`${placeName(place)}, ${place.path}`} hint={l.places.length > 1 ? "Shows the other checkouts" : undefined} state={{ expanded: choosing }} disabled={l.places.length < 2} onPress={() => setChoosing(!choosing)}
                  style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 56, paddingHorizontal: 12, paddingVertical: 8 }}>
                  <Icon name={place.kind === "tree" ? "git-branch" : "folder-tree"} size={18} />
                  <View style={{ flex: 1, gap: 2 }}><Txt w="600" color={c.txb}>{placeName(place)}</Txt><Txt mono size={12.5} lead={1.45} color={c.txm}>{place.path}</Txt></View>
                  {l.places.length > 1 && <Icon name={choosing ? "chevron-down" : "chevron-right"} size={18} />}
                </Tap>
                {choosing && l.places.map((p) => (
                  <Row key={p.path} name={placeName(p)} icon="check" state={{ checked: p.path === place.path }} disabled={!p.usable || !s.on}
                    sub={[p.own && "the project's own folder", p.path === home?.path && "this chat", !p.usable && "not open to this phone"].filter(Boolean).join(", ") || p.path}
                    onPress={() => { setChoosing(false); if (p.path !== place.path) store.pick({ path: p.path, branch: p.branch }); }} />
                ))}
              </Group>
            </View>
            {away && (
              <View style={{ gap: 8 }}>
                <Note tone="care">{`This chat works in ${placeWords(away)}. The map here is of ${placeWords(place)}, so it can differ from the code in the chat.`}</Note>
                {away.usable && <Buttons><Button label={`Show the map of ${placeWords(away)}`} disabled={!s.on} onPress={() => store.pick({ path: away.path, branch: away.branch })} /></Buttons>}
              </View>
            )}
            {folder !== null && !home && <Note tone="care">This chat works in a folder that isn't one of the project's checkouts now, so this isn't a map of its code.</Note>}

            <View accessible style={{ gap: 4, padding: 12, borderWidth: 1, borderColor: state.tone === "care" ? c.warn : c.line2, borderRadius: theme.radius.m, backgroundColor: c.panel }}>
              <Txt w="700" color={c.txb}>{state.line}</Txt>
              <Note>{state.more}</Note>
            </View>
            {l.state.building && <Note say tone="care">{`${desktop} is making a map of this folder now. This looks again by itself.`}</Note>}
            {told && <Note say tone={told.tone}>{told.text}</Note>}

            {l.off ? (
              <View style={{ gap: 8 }}>
                <Note say tone="care">{sayOff(l.off, desktop)}</Note>
                {l.off === "switch" && onSettings && <Buttons><Button label={`Settings of ${desktop}`} onPress={onSettings} /></Buttons>}
              </View>
            ) : l.state.exists && <Buttons><Button primary label={s.opening ? "Opening…" : "Open the map"} disabled={s.opening || !(can || (s.map && !l.state.building))} onPress={store.open} /></Buttons>}
            {!paged && s.trouble && <Note say tone="bad">{sayMapProblem(s.trouble, desktop)}</Note>}

            {!s.problem && <Buttons><Button label={s.looking ? "Looking…" : "Look again"} disabled={s.looking || !s.on} onPress={store.look} /></Buttons>}
            {how && <View style={{ gap: 6 }}><Label>{how.title}</Label>{how.lines.map((x) => <Note key={x}>{x}</Note>)}</View>}
          </>
        )}
      </ScrollView>
      {paged && level === "admin" && <MapPages view={s} store={store} desktop={desktop} project={project.name} onFile={onOpenFile} />}
    </>
  );
}
