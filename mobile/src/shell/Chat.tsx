/* What the app adds round an open chat: a message a search led to, where the chat works, and the
   Project tab. Each reads the open chat itself, so it can't speak for another one. */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ComponentProps, type ReactNode } from "react";
import { View } from "react-native";
import { butlerOf, isButlerRow } from "../../../shared/butler/index.ts";
import { ButlerStrip, useButlerTabs } from "../butler";
import { ChatReports, gateOf, type RenderText, type Reports } from "../chatReports";
import { MessageSheet, targetOf, useStore, type PhoneControls, type QueueView, type ShowMessage } from "../controls";
import type { Desktops } from "../data/desktops";
import { HostedRun, SentRuns } from "../deviceRuns";
import { ProjectDocs, type DrawView } from "../projectDocs";
import { ProjectDetail } from "../projects";
import { openName } from "./chatLabel";
import { draftInto } from "./docs";
import { useChatSession, useSessions } from "../sessions";
import { DETAIL_TABS, SidebarShell, Txt, useLook, type ChatContext, type Machine, type Project, type SidebarShellProps } from "../sidebar";
import { createStore } from "../controls/store.ts";
import { hostedEntry, sentRuns, type Lists } from "../../../shared/deviceRuns/index.ts";
import type { DocsBook } from "../../../shared/projectDocs/index.ts";
import type { Snapshot } from "../../../shared/sessions/index.ts";
import type { PlacedChat, Pin, Pins } from "../../../shared/projects/index.ts";
import type { Checkout, ProjectsClient } from "../../../shared/projects/index.ts";
import type { Level } from "../../../shared/node/index.ts";

/** No chat is open. */
const NO_ROW: ReturnType<PhoneControls["rowOf"]> = createStore(null);

const NO_QUEUE = createStore<QueueView | null>(null);

/** The shell, with the Butler tab where the open chat is one, and no name over a chat this phone may not read now. Under <SessionsProvider> and <ButlersProvider>. */
export function ButlerShell({ controls, details = DETAIL_TABS, ...p }: SidebarShellProps & { controls: PhoneControls }) {
  const { chat } = p.nav.state, row = useStore(chat ? controls.rowOf(chat.machine, chat.id) : NO_ROW), sessions = useSessions();
  const barred = useSyncExternalStore(sessions.watch, useCallback(() => !!chat && sessions.barred(chat.machine, chat.id), [sessions, chat]));
  return <SidebarShell {...p} chatBarred={barred} details={useButlerTabs(chat, details, row && isButlerRow(row))} />;
}

/** Above a Butler's chat: how its board stands. Above a task's: the way back to its Butler. */
export function ButlerLine({ controls, at, ...p }: { controls: PhoneControls; at: ChatContext } & Pick<ComponentProps<typeof ButlerStrip>, "onOpenBoard" | "onOpenChat">) {
  const row = useStore(controls.rowOf(at.ref.machine, at.ref.id));
  return <ButlerStrip nodeId={at.ref.machine} chatId={at.ref.id} isButler={row && isButlerRow(row)} taskOf={row && butlerOf(row)} {...p} />;
}

/** Over its chat until it is closed. Another hit in the same chat opens it again. */
export function FoundMessage({ controls, at, desktop, onShow }: { controls: PhoneControls; at: ChatContext; desktop: string; onShow: ShowMessage }) {
  const { target } = at.ref, [read, setRead] = useState<typeof target>(undefined);
  const message = useMemo(() => targetOf(at.ref), [at.ref]);
  return <MessageSheet controls={controls} message={target && target !== read ? message : null} words={target?.q ?? ""} desktop={desktop} onClose={() => setRead(target)} onShow={(m, said) => { setRead(target); onShow(m, said); }} />;
}

/** Round a chat: its reports and plans open here, by what its desktop said last. A teammate's has none. */
export function WithReports({ reports, at, desktop, renderText, children }: { reports: Reports; at: ChatContext; desktop: string; renderText: RenderText; children: ReactNode }) {
  const open = useChatSession(at.ref.machine, at.ref.id), now = open.session ? open.now : null;
  const gate = !now || now.received || now.access === "received" ? null : gateOf({ access: now.access, level: now.desktop?.rights.level, chat: now.chat as PlacedChat | null });
  return <ChatReports reports={reports} nodeId={at.ref.machine} chatId={at.ref.id} desktop={desktop} gate={gate} renderText={renderText}>{children}</ChatReports>;
}

/** A teammate's device run, from what the app has already read of its row. It asks for nothing. */
export function Hosted({ desktops, lists, now }: { desktops: Desktops; lists: Lists; now: Snapshot }) {
  const { nodeId, chatId } = now, data = useSyncExternalStore(desktops.subscribe, desktops.data);
  const row = lists(nodeId)?.find((r) => (r as { id?: unknown }).id === chatId), name = data.machines.find((m) => m.id === nodeId)?.name ?? "That desktop";
  return <HostedRun machine={{ id: nodeId, name }} run={hostedEntry(nodeId, row)?.run ?? null} contact={desktops.contact(nodeId)} busy={desktops.busy({ machine: nodeId, id: chatId })} />;
}

/** Over the composer: the device runs this chat asked for, and what waits in its queue of them. */
export function SentLine({ controls, now, desktop }: { controls: PhoneControls; now: Snapshot; desktop: string }) {
  const { nodeId, chatId, runs, chat } = now, queue = useStore(chat && now.access === "drive" ? controls.queue(nodeId, chat) : NO_QUEUE), items = queue?.list?.items;
  const all = useMemo(() => (runs || items?.length ? sentRuns({ nodeId, chatId }, runs?.turns ?? [], { queue: items ?? [], partial: runs?.partial ?? false }) : null), [nodeId, chatId, runs, items]);
  return <SentRuns machine={{ id: nodeId, name: desktop }} chatId={chatId} runs={all} problem={now.problem} readAt={now.readAt} />;
}

/** What the phone knows of the folder. For a chat it was never told of, such as one just made, the desktop is asked once. */
async function folderOf(pins: Pins, nodeId: string, chatId: string): Promise<Pin | null> {
  const p = await pins.known(nodeId, chatId);
  if (p) return p;
  await pins.mayRun(nodeId, chatId);
  return pins.known(nodeId, chatId);
}

/**
 * Beside the message of a chat in its own worktree. The link checks that folder before each prompt,
 * but the desktop doesn't when it goes on by itself, such as after a usage limit.
 */
export function WorktreeNote({ pins, now, desktop }: { pins: Pins; now: Snapshot; desktop: string }) {
  const { c } = useLook(), { nodeId, chatId } = now;
  const [pin, setPin] = useState<Pin | null>(null), shown = now.turn.state === "live" || !!now.draft.text.trim();
  useEffect(() => { let on = true; if (shown) void folderOf(pins, nodeId, chatId).then((p) => { if (on) setPin(p); }); return () => { on = false; }; }, [pins, nodeId, chatId, shown, now.turn.id]);
  // A card that waits needs the room more. The note is back once it is answered.
  if (!shown || pin?.main !== false || now.cards.length) return null;
  return (
    <Txt testID="worktree-note" size={13} lead={1.35} color={c.txm} style={{ paddingHorizontal: 8, paddingTop: 4 }}>
      {`Keep the folder of ${pin.branch ?? "this worktree"} until the work is done, also over a usage limit. Without it ${desktop} goes on in the main checkout.`}
    </Txt>
  );
}

/** `level` null: not said, or this desktop refused the phone or another machine answered for it. Then nothing of the project is drawn. */
export function ProjectTab({ at, client, level, pins, workspace, onNewChat, appearance, extra, design }: { at: ChatContext; client: ProjectsClient; level: Level | null; pins: Pins; workspace?: string; onNewChat: (c: Checkout) => void; appearance: (machine: Machine, project: Project, level: Level) => ReactNode; extra?: ReactNode; design: (machine: Machine, project: Project, level: Level, folder: string | null) => ReactNode }) {
  const { c } = useLook(), open = useChatSession(at.ref.machine, at.ref.id), chat = open.session ? open.now.chat as PlacedChat | null : null;
  if (open.session && open.now.received) return <Txt color={c.txm} style={{ padding: 16 }}>{open.now.received === "unplaced" ? "This phone can't tell what this chat is, so it shows no project for it." : "This chat is a teammate's. It belongs to none of your projects."}</Txt>;
  if (!at.machine || !at.project || !level) return <Txt color={c.txm} style={{ padding: 16 }}>{`${at.machine?.name ?? "That desktop"} hasn't said which project this is.`}</Txt>;
  return <ProjectDetail client={client} level={level} machine={at.machine} project={at.project} workspace={workspace} folder={chat?.cwd ?? null} chat={at.ref.id} pins={pins} onNewChat={onNewChat} appearance={appearance(at.machine, at.project, level)} extra={extra} design={design(at.machine, at.project, level, chat?.cwd ?? null)} />;
}

/** The Session tab, with what can be done to the chat above it. A teammate's chat, or one not known yet, has nothing to press. */
export function SessionTab({ at, above, of }: { at: ChatContext; above: (chat: Snapshot["chat"]) => ReactNode; of: ReactNode }) {
  const open = useChatSession(at.ref.machine, at.ref.id), ours = !!open.session && !open.now.received && ["drive", "read", "mirror"].includes(open.now.access) && open.now.chat?.origin !== "helper";  // a helper's chat is in no list: main and its desktop look after it
  return <View style={{ flex: 1 }}>{ours && <View style={{ paddingHorizontal: 14, paddingTop: 14 }}>{above(open.now.chat)}</View>}<View style={{ flex: 1 }}>{of}</View></View>;
}

/** The docs of the chat's project. `on` false takes the panel away at once, and with it the visit: it is never kept out of sight. */
export function DocsTab({ on, at, book, trays, onDrafted, drawView }: { drawView: DrawView; on: boolean; at: ChatContext; book: DocsBook; trays: PhoneControls["trays"]; onDrafted: () => void }) {
  const { c } = useLook(), { machine: nodeId, id } = at.ref, open = useChatSession(nodeId, id), { session } = open;
  const draft = useMemo(() => (session ? draftInto(session, () => trays.of(nodeId, id).get()) : undefined), [session, trays, nodeId, id]);
  if (!on) return null;
  if (!at.machine || !open.session || open.now.access === "unknown") return <Txt color={c.txm} style={{ padding: 16 }}>{`${at.machine?.name ?? "That desktop"} hasn't said yet what this phone may read here.`}</Txt>;
  const { access, received } = open.now;
  return <ProjectDocs book={book} machine={at.machine} chatId={id} {...openName(open.now, null, at)} readable={!received && (access === "drive" || access === "read")} draft={access === "drive" ? draft : undefined} onDrafted={onDrafted} drawView={drawView} />;
}
