/* A project's dev servers beside a chat: where one can run, what this chat last asked for, and what
   has to be done at the desktop.

   There is no button here that starts, stops, opens or reads one, and no request that could:
   contract/devServers/README.md says why for each. The only read is the project's checkouts, through
   the client the Project tab uses. It leaves when the panel opens, when the app comes back to the
   front, when the desktop connects again and on "Look again". An answer that comes back after any of
   those, or after the app went away, is dropped. */
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Level } from "../../../shared/node/index.ts";
import {
  canRetry, chatsByPlace, clock, lastAsked, nameOfPlace, NOTHING, reasons, sayAsked, sayPlaceProblem, startHow, stopHow, take,
  type ChatAt, type Held, type PlaceReader, type RowLike,
} from "../../../shared/devServers/index.ts";
import { Button, Group, Icon, Label, Tap, Txt, useLook, type ChatRef, type Machine, type Project } from "../sidebar";

export interface DevServersPanelProps {
  /** #70's `ProjectsClient` for this desktop, as it is. */
  reader: PlaceReader;
  /** This phone's access there. Null: not known yet, and then nothing is asked. */
  level: Level | null;
  machine: Machine; project: Project;
  /** The chat this opened from: its rows as the transcript shows them. */
  chat?: { id: string; rows: readonly RowLike[] };
  /** This desktop's chats with the folder each works in, from the list the app already has. */
  chats: readonly ChatAt[];
  /** Opens the chat and no more. Nothing is written in it. */
  onOpenChat: (ref: ChatRef) => void;
  /** To the Terminals tab, where the app has one. */
  onTerminals?: () => void;
}

const nowS = (): number => Date.now() / 1000;
const SHOWN = 5;

export function DevServersPanel(p: DevServersPanelProps) {
  // Another desktop or project is another panel: nothing of the last one is carried over.
  return <Panel key={JSON.stringify([p.machine.id, p.project.id])} {...p} />;
}

function Note({ children, tone = "quiet", say }: { children: string; tone?: "quiet" | "bad" | "care"; say?: boolean }) {
  const { c } = useLook();
  return <Txt size={14} lead={1.45} color={tone === "bad" ? c.err : tone === "care" ? c.warn : c.txm} accessibilityRole={say ? "alert" : undefined} accessibilityLiveRegion={say ? "polite" : "none"}>{children}</Txt>;
}
function How({ title, children }: { title: string; children: string }) {
  const { c } = useLook();
  return <View accessible style={{ gap: 2 }}><Txt size={13} w="600" color={c.txb}>{title}</Txt><Note>{children}</Note></View>;
}

/** The project's checkouts. `ask` false keeps what was read, dated, and asks nothing. */
function usePlaces(reader: PlaceReader, project: string, ask: boolean): { held: Held; loading: boolean; look: () => void } {
  const [held, setHeld] = useState<Held>(NOTHING), [loading, setLoading] = useState(false), turn = useRef(0);
  const look = useCallback(() => {
    const mine = ++turn.current;
    setLoading(true);
    // A reader that throws is a fault in the app, not an answer: say it couldn't be read.
    void reader.checkouts(project).catch(() => ({ ok: false as const, problem: { kind: "desktop", message: "" } })).then((got) => {
      if (mine !== turn.current) return;
      setHeld((had) => take(had, got, nowS(), reader.nodeId, project));
      setLoading(false);
    });
  }, [reader, project]);
  useEffect(() => {
    const drop = () => { turn.current++; setLoading(false); };
    if (!ask) return;
    if (AppState.currentState === "active") look();
    const sub = AppState.addEventListener("change", (s) => { if (s === "active") look(); else if (s === "background") drop(); });
    return () => { sub.remove(); drop(); };
  }, [ask, look]);
  return { held, loading, look };
}

function Panel({ reader, level, machine, project, chat, chats, onOpenChat, onTerminals }: DevServersPanelProps) {
  const { c, theme } = useLook(), inset = useSafeAreaInsets(), desktop = machine.name;
  const right = reader.nodeId === machine.id && project.machine === machine.id, may = level === "work" || level === "admin", online = machine.state === "online";
  const { held, loading, look } = usePlaces(reader, project.id, right && may && online);
  const [open, setOpen] = useState<string | null>(null), [why, setWhy] = useState<string | null>(null);
  const scroll = { width: "100%", maxWidth: 640, alignSelf: "center", paddingHorizontal: 16, paddingTop: 14, paddingBottom: inset.bottom + 24, gap: 10 } as const;

  // Removed or somebody else's: nothing that was read before stays on screen.
  if (!right) return <View style={{ padding: 16 }}><Note tone="bad">These folders are another desktop's.</Note></View>;
  if (machine.state === "removed") return <View style={{ padding: 16 }}><Note say tone="bad">{`${desktop} removed this phone. Pair it again to go on.`}</Note></View>;

  const read = may ? held.read : null, asked = chat ? lastAsked(chat.rows) : null, at = read ? chatsByPlace(read.value, chats) : null;
  const old = !!read && (!online || !!held.problem);
  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={scroll}>
      <View style={{ gap: 2 }}>
        <Txt size={18} w="700" color={c.txb} accessibilityRole="header">{`Dev servers of ${project.name}`}</Txt>
        <Txt size={13.5} color={c.info}>{`On ${desktop}`}</Txt>
      </View>
      <View style={{ gap: 6, padding: 12, borderWidth: 1, borderColor: c.line2, borderRadius: theme.radius.m, backgroundColor: c.panel }}>
        <Txt w="700" color={c.txb}>What runs now isn't known here</Txt>
        <Note>{`This phone can't see, start or stop a dev server safely yet. Use Mystical on ${desktop} for that.`}</Note>
      </View>

      {chat && (
        <View>
          <Label>Last seen in this chat</Label>
          <Note>{asked ? `${sayAsked(asked, nowS())} It may have changed since.` : "No use of Mystical's Run tool in the part of this chat that is loaded. Agents other than Claude Code aren't recognised here."}</Note>
        </View>
      )}

      <View>
        <Label>Where one can run</Label>
        {level === null ? <Note>{`This phone's access on ${desktop} isn't known yet.`}</Note>
          : !may ? <Note>{`This phone's access on ${desktop} is "${level}". Seeing a project's folders needs "work". You can change that on ${desktop}, under Settings, Nodes.`}</Note> : (
            <View style={{ gap: 8 }}>
              {!online && <Note say tone="care">{`${desktop} isn't connected.`}</Note>}
              {online && held.problem && <Note say tone="bad">{sayPlaceProblem(held.problem, desktop)}</Note>}
              {read && <Note tone={old ? "care" : "quiet"}>{old ? `This list is old: last read at ${clock(read.at, nowS())}.` : `Folders read at ${clock(read.at, nowS())}.`}</Note>}
              {!read && loading && <Note>{`Asking ${desktop}…`}</Note>}
              {read && !read.value.repo && <Note>{`This project has no git repository. A server runs in its own folder. ${old ? "Look again before you start one." : startHow({ nodeId: machine.id, project: project.id, path: "", branch: null, main: true, usable: true }, desktop)}`}</Note>}
              {read?.value.repo && (
                <Group>
                  {read.value.checkouts.map((x, i) => {
                    const on = open === x.path, name = nameOfPlace(x), here = at?.get(x.path) ?? [];
                    const sub = [x.main && `on ${x.branch ?? "no branch"}`, here.length && `${here.length} ${here.length === 1 ? "chat" : "chats"}`, !x.usable && "not open to this phone"].filter(Boolean).join(", ");
                    return (
                      <View key={x.path} style={{ borderTopWidth: i ? 1 : 0, borderTopColor: c.line }}>
                        <Tap label={sub ? `${name}, ${sub}` : name} state={{ expanded: on }} onPress={() => setOpen(on ? null : x.path)}
                          style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 52, paddingHorizontal: 12, paddingVertical: 8 }}>
                          <Icon name={x.main ? "folder-tree" : "git-branch"} size={18} />
                          <View style={{ flex: 1, gap: 2 }}><Txt w="500" color={c.txh}>{name}</Txt>{!!sub && <Txt size={13} color={c.txd}>{sub}</Txt>}</View>
                          <Icon name={on ? "chevron-down" : "chevron-right"} size={18} />
                        </Tap>
                        {on && (
                          <View style={{ gap: 10, paddingHorizontal: 12, paddingBottom: 14 }}>
                            <Txt mono size={12.5} lead={1.45} color={c.txm} selectable>{x.path}</Txt>
                            {/* RUN and ■ for a folder that went away since would reach another project. */}
                            {old ? <Note tone="care">Look again before you start or stop anything here: this folder may be gone.</Note> : <>
                              <How title="To start one">{startHow(x, desktop)}</How>
                              <How title="To stop one">{stopHow(x, desktop)}</How>
                            </>}
                            {here.length > 0 && <Txt size={13} w="600" color={c.txb}>Chats kept in this folder</Txt>}
                            {here.slice(0, SHOWN).map((s) => (s.id === chat?.id ? <Note key={s.id}>{`${s.title || "Untitled"} (this chat)`}</Note>
                              : <View key={s.id} style={{ alignItems: "flex-start" }}><Button label={`Open ${s.title || "Untitled"}`} onPress={() => onOpenChat({ machine: s.machine, id: s.id })} /></View>))}
                            {here.length > SHOWN && <Note>{`${here.length - SHOWN} more in the sidebar.`}</Note>}
                          </View>
                        )}
                      </View>
                    );
                  })}
                </Group>
              )}
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                {online && (!held.problem || canRetry(held.problem)) && <Button label={loading ? "Looking…" : "Look again"} disabled={loading} onPress={look} />}
                {onTerminals && <Button label="Terminals" onPress={onTerminals} />}
              </View>
            </View>
          )}
      </View>

      <View>
        <Label>Why not from this phone</Label>
        <Group>
          {reasons(desktop).map((r, i) => {
            const on = why === r.key;
            return (
              <View key={r.key} style={{ borderTopWidth: i ? 1 : 0, borderTopColor: c.line }}>
                <Tap label={r.title} state={{ expanded: on }} onPress={() => setWhy(on ? null : r.key)} style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48, paddingHorizontal: 12, paddingVertical: 8 }}>
                  <Icon name="lock" size={17} />
                  <Txt color={c.txh} style={{ flex: 1 }}>{r.title}</Txt>
                  <Icon name={on ? "chevron-down" : "chevron-right"} size={18} />
                </Tap>
                {on && <View style={{ paddingHorizontal: 12, paddingBottom: 12 }}><Note>{r.text}</Note></View>}
              </View>
            );
          })}
        </Group>
      </View>
    </ScrollView>
  );
}
