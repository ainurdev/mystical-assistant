/* The open Rivendell tasks of a chat's project, for the shell's detail slot, with one task over the whole screen.

   It asks a desktop for nothing by itself: not when it appears, by the clock, or when the app comes back. Each visit
   starts with a press that shows which checkout it is about, and a yes to listing for it; the book
   (shared/rivendellTasks/book.ts) holds it to that. Agents' jobs are another panel. */
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { AppState, Modal, SectionList, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  asksLine, branchAsk, branchLine, connectionLine, createWhy, dueLine, GROUPS, groupsOf, LIST_PRESS, listSteps, NOT_ASKED, orderLine, refOf, requestLine, sayTasksProblem, wideLine,
  type BoardTask, type Draft, type Place, type TasksBook, type TasksDesk,
} from "../../../shared/rivendellTasks/index.ts";
import { useHold } from "../chatLinks/holds";
import { Button, Icon, Tap, Txt, useLook } from "../sidebar";
import { Head, Note, Steps, TAP, Told } from "./parts";
import { TaskPage } from "./TaskPage";

export interface RivendellTasksProps {
  /** One for the app. */
  book: TasksBook;
  /** The app's own record of the desktop. `state: "removed"` puts everything away. */
  machine: { id: string; name: string; state?: string };
  chatId: string;
  /** This phone may still read this chat. */
  readable: boolean;
  /** Puts words in this chat's message box, and only into an empty one. Without it, Work on it is explained and not offered. */
  draft?: Draft;
  /** After "placed": show the chat. */
  onDrafted?: () => void;
  /** Opens the chat that ran an agent on a task, on this same desktop, whose id comes along. With the shell's own checks. */
  onChat?: (chatId: string, nodeId: string) => void;
}

export function RivendellTasks(p: RivendellTasksProps) {
  const { book, machine, chatId } = p, may = p.readable && machine.state !== "removed", [desk, setDesk] = useState<TasksDesk | null>(null);
  useEffect(() => {
    if (!may) return;
    const d = book.open(machine.id, chatId);
    setDesk(d);
    return () => { d.close(); setDesk(null); };
  }, [book, machine.id, chatId, may]);
  if (!may) return <View style={{ padding: 16 }}><Note say>{`This phone can't read this chat on ${machine.name} now, so its tasks are put away.`}</Note></View>;
  return desk ? <Tasks key={`${machine.id}/${chatId}`} {...p} desk={desk} /> : null;
}

function Tasks({ book, machine, desk, draft, onDrafted, onChat }: RivendellTasksProps & { desk: TasksDesk }) {
  const { c, theme, still, face } = useLook(), inset = useSafeAreaInsets(), v = useSyncExternalStore(desk.subscribe, desk.get), [find, setFind] = useState("");
  useEffect(() => {
    // Leaving ends the visit. Coming back starts nothing.
    const sub = AppState.addEventListener("change", (s) => { if (s === "background") book.suspend(); });
    return () => sub.remove();
  }, [book]);
  const up = !!(v.open && v.place);
  useHold(up);
  const place = v.place, listed = v.listed, name = place?.desktop ?? machine.name, busy = v.busy !== null;
  const sections = useMemo(() => groupsOf(listed?.tasks ?? [], v.order ?? [], find).map((g) => ({ ...g, data: g.tasks })), [listed, v.order, find]);
  const names = new Map(listed?.connections.map((x) => [x.id, x.name])), several = new Set(listed?.projects.map((x) => x.connectionId)).size > 1;

  const head = (
    <View style={{ gap: 13, paddingTop: 14, paddingBottom: 8 }}>
      {v.away && <Note say>You left the app, so the tasks were put away.</Note>}
      {!place && !v.problem && <Note>{NOT_ASKED}</Note>}
      {v.problem && !v.open && <Note say tone="bad">{sayTasksProblem(v.problem, name)}</Note>}
      {(v.problem?.kind === "no_list" || (v.problem?.kind === "place" && v.problem.why === "unclear")) && <><Note>To look at the desktop:</Note><Steps of={listSteps(name, place)} /></>}
      {v.busy && v.busy !== "detail" && <Note say>{v.busy === "place" ? `Asking ${name} where this chat works…` : v.busy === "branch" ? "Asking about this branch…" : v.busy === "order" ? "Asking for Rivendell's order…" : "Asking for the tasks…"}</Note>}
      {!place && <Button label="See which project this is about" primary disabled={busy} onPress={() => void desk.find()} />}
      {place && <Where place={place} repos={listed?.repos ?? null} />}
      {place && !v.agreed && (
        <>
          <Note>{asksLine(place)}</Note>
          <Told says={[wideLine(place, "first")]} label={LIST_PRESS.first} primary disabled={busy} onPress={() => void desk.agree(place)} />
        </>
      )}
      {place && (
        <View style={{ gap: 9 }}>
          {v.branch !== undefined && <Note say>{branchLine(v.branch, place, listed)}</Note>}
          {place.chatBranch && v.branch === undefined && <><Note>{branchAsk}</Note><Button label="Only check this branch's task" disabled={busy} onPress={() => void desk.checkBranch()} /></>}
          <Button label={listed ? "Put these away" : "Not now"} onPress={desk.decline} />
        </View>
      )}
      {listed && place && (
        <>
          <Note>{`${listed.projects.length === 1 ? "Rivendell project" : "Rivendell projects"}: ${listed.projects.map((x) => `${x.name} (connection ${names.get(x.connectionId) ?? "not named"})`).join(", ")}. “Yours” means assigned to the person each connection belongs to.`}</Note>
          {!v.fresh && <Note tone="care">This is the last that was read.</Note>}
          {listed.connections.map(connectionLine).map((s) => s && <Note key={s} tone="care">{s}</Note>)}
          {v.order?.length === 0 && <Note>Rivendell has no order for these tasks yet.</Note>}
          {listed.left > 0 && <Note tone="care">{`${listed.left} more couldn't be shown on a phone. The desktop lists them.`}</Note>}
          <Told says={[wideLine(place, "again")]} label={LIST_PRESS.again} disabled={busy} onPress={() => void desk.refresh()} />
          {!v.order && <><Note>{orderLine}</Note><Button label="Use Rivendell's order" disabled={busy} onPress={() => void desk.readOrder()} /></>}
          {listed.tasks.length > 0 && <TextInput accessibilityLabel="Find a task" placeholder="Find a task" placeholderTextColor={c.txd} value={find} onChangeText={setFind} maxLength={200} autoCapitalize="none" autoCorrect={false} returnKeyType="search"
            style={[{ minHeight: TAP, padding: 12, fontSize: 16, color: c.txb, borderWidth: 1, borderColor: c.line2, borderRadius: theme.radius.m, backgroundColor: c.panel }, face("400")]} />}
          {!sections.length && <Note say>{listed.tasks.length ? "No task matches." : "There are no open tasks for this repository."}</Note>}
        </>
      )}
    </View>
  );
  return (
    <View style={{ flex: 1 }}>
      <SectionList style={{ flex: 1 }} sections={sections} keyExtractor={refOf} keyboardShouldPersistTaps="handled" stickySectionHeadersEnabled={false} ListHeaderComponent={head}
        contentContainerStyle={{ width: "100%", maxWidth: 720, alignSelf: "center", paddingHorizontal: 14, paddingBottom: inset.bottom + 24 }}
        renderSectionHeader={({ section: s }) => <View style={{ paddingTop: 16, paddingBottom: 5 }}><Head>{`${GROUPS[s.id]} (${s.tasks.length})`}</Head></View>}
        renderItem={({ item }) => <TaskRow t={item} from={several ? names.get(item.connectionId) : undefined} onPress={() => desk.openTask(refOf(item))} />}
        ListFooterComponent={listed ? <View style={{ paddingTop: 20 }}><Note>{createWhy(name)}</Note></View> : undefined} />
      <Modal visible={up} animationType={still ? "none" : "slide"} statusBarTranslucent navigationBarTranslucent
        onRequestClose={() => { if (v.review) desk.closeReview(); else desk.closeTask(); }}>
        {place && <TaskPage desk={desk} v={v} place={place} draft={draft} onDrafted={onDrafted} onChat={onChat} />}
      </Modal>
    </View>
  );
}

/** Desktop, project, checkout and branch, each by its own name. */
function Where({ place: p, repos }: { place: Place; repos: string[] | null }) {
  const { c, theme } = useLook();
  return (
    <View accessible style={{ gap: 3, padding: 13, borderWidth: 1, borderColor: c.line2, borderRadius: theme.radius.m, backgroundColor: c.panel3 }}>
      <Txt size={15.5} w="600" color={c.txb}>{`Project ${p.project} on ${p.desktop}`}</Txt>
      <Txt mono size={12.5} lead={1.4} color={c.txm}>{`Checkout ${p.folder}`}</Txt>
      {p.chatFolder !== p.folder && <Txt mono size={12.5} lead={1.4} color={c.txm}>{`This chat works in ${p.chatFolder}`}</Txt>}
      <Txt size={13} lead={1.4} color={c.txm}>{p.chatBranch ? `This chat is on ${p.chatBranch}` : "This chat is on no branch"}</Txt>
      {repos && <Txt size={13} lead={1.4} color={c.txm}>{`GitHub ${repos.length === 1 ? "repository" : "repositories"}: ${repos.join(", ")}`}</Txt>}
    </View>
  );
}

function TaskRow({ t, from, onPress }: { t: BoardTask; from?: string; onPress: () => void }) {
  const { c } = useLook(), request = requestLine(t), warn = t.request?.asks || t.request?.status === "failed", due = dueLine(t.due, new Date());
  const sub = [t.board, t.column, due, t.priority && `${t.priority} priority`, from && `connection ${from}`, t.stale && "last known"].filter(Boolean).join(", ");
  return (
    <Tap label={[t.key, t.name, sub, request].filter(Boolean).join(". ")} hint="Opens it" onPress={onPress}
      style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 60, paddingVertical: 10, borderTopWidth: 1, borderTopColor: c.line }}>
      <View style={{ flex: 1, gap: 3 }}>
        {t.key && <Txt mono size={12.5} color={c.txm}>{t.key}</Txt>}
        <Txt size={15.5} w="600" lead={1.35} color={t.stale ? c.txm : c.txb}>{t.name}</Txt>
        {!!sub && <Txt size={13} lead={1.4} color={c.txm}>{sub}</Txt>}
        {request && <Txt size={13} lead={1.4} color={warn ? c.warn : c.txm}>{request}</Txt>}
      </View>
      <Icon name="chevron-right" size={18} />
    </Tap>
  );
}
