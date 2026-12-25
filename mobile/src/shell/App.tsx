/** The app put together: the sidebar as home, over the data of the paired desktops, with the chat,
 *  pairing and settings in its slots. One connection, one set of chats and one pairing for all. */
import { addNetworkStateListener, useNetworkState } from "expo-network";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { AppState, Linking, useColorScheme, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { createModelHandoff } from "../../../shared/actionPalette/index.ts";
import { createBackgroundClient, type BackgroundClient } from "../../../shared/backgroundControls/index.ts";
import { createBrowserLooks } from "../../../shared/browserView/index.ts";
import { createButlers } from "../../../shared/butler/index.ts";
import { createLinkInbox } from "../../../shared/chatLinks/index.ts";
import { createComputerLooks } from "../../../shared/computerStatus/index.ts";
import { createDesktopLoads } from "../../../shared/desktopLoad/index.ts";
import { createDesignSystemsClient, type DesignSystemsClient } from "../../../shared/designSystems/index.ts";
import { chatAt, endsAccess } from "../../../shared/deviceRuns/index.ts";
import { createEdits, createFilesClient, type FilesClient, type FileTarget } from "../../../shared/files/index.ts";
import { createPictures } from "../../../shared/gallery/index.ts";
import { createGitClient, createGitMemory, type GitClient } from "../../../shared/git/index.ts";
import type { Snapshot } from "../../../shared/sessions/index.ts";
import type { ManagedChat } from "../../../shared/chatManagement/index.ts";
import { controlRights, createMystical, withholdReceived, type Level } from "../../../shared/node/index.ts";
import { createNoticesBook, type NoticeProblem } from "../../../shared/notices/index.ts";
import { createAppearanceBook, createAppearanceEditor } from "../../../shared/projectAppearance/index.ts";
import { createNextSteps, type NextSteps } from "../../../shared/nextSteps/index.ts";
import { createDocs } from "../../../shared/projectDocs/index.ts";
import { createViewsBook } from "../../../shared/views/index.ts";
import { createProfilesClient, openHolds, type ProfilesClient } from "../../../shared/profiles/index.ts";
import { pinWorktrees, type Checkout } from "../../../shared/projects/index.ts";
import { createSettingsBook } from "../../../shared/settings/index.ts";
import { createTerminalsClient, type TerminalsClient } from "../../../shared/terminals/index.ts";
import { afterPick, toEffects, type Effects } from "../../../shared/themeEffects/index.ts";
import { themeOf, type Theme } from "../../../shared/themes";
import build from "../../app.json";
import { AppChecksPage, createAppChecks, phoneNet } from "../appChecks";
import { createMapClient, type MapClient } from "../../../shared/projectMap/index.ts";
import { ActionPalette } from "../actionPalette";
import { BackgroundControls, ManageHere } from "../backgroundControls";
import { ChatLinkPage, linkHolds, useAppDrawn, useHold, useStarting } from "../chatLinks";
import { chatExtras, createPhoneControls, queueTargetFrom, useTranscripts } from "../controls";
import { createReports, recordDetail, type RenderText } from "../chatReports";
import { ButlerPanel, BUTLER_TAB, ButlersProvider, sidebarPins } from "../butler";
import { createDesktops } from "../data/desktops";
import { keepIn } from "../data/keep";
import { quietLink, ruleless } from "../data/quiet";
import { createBoards, feedbackGate } from "../designBoards";
import { DesignSystem } from "../designSystems";
import { createFileReferences } from "../fileReferences";
import { EventRowView, type EventRowViewProps } from "../eventRows";
import { NoticesBell, NoticesSheet } from "../notices";
import { blocked, NextStepsPage, NextStepsRow } from "../nextSteps";
import { createPairing, DesktopConnection, InScroller, PairDesktop, PairedDesktops } from "../pairing";
import { Body } from "../pairing/bits";
import type { Parts } from "../parts";
import { AutoCompactPage, createAutoCompact } from "../autoCompact";
import { AgentPage, LinkRow, ProfilesPage } from "../profiles";
import { createGitLevels, GitLevelPage, type GitTarget } from "../gitLevels";
import { createLimits, LimitPage } from "../limitRecovery";
import { AppearanceProvider, ProjectAppearance, ProjectMark } from "../projectAppearance";
import { MarkdownText, type DrawView } from "../projectDocs";
import { AppRecovery, lookOf, ScreenRecovery } from "../screenRecovery";
import { DesktopPanel, nameOf, WorktreeChoice } from "../projects";
import { ReleaseNotesPage, useReleaseNotes } from "../releaseNotes";
import { ChatBody, Markdown, SessionDetail, SessionsProvider, useChatSession, type ChatExtras } from "../sessions";
import { CopyMovePage, createCopyMove } from "../chatCopyMove";
import { ArchivedPage, ChatSteps, createManagement, Go, withStars } from "../chatManagement";
import { DETAIL_TABS, Group, HOME, Label, TileCtx, toPrefs, useSidebarNav, type KeptStart, type NavState, type ChatContext, type SidebarPrefs } from "../sidebar";
import { ButlerBoards, ChatDesign, DesignsTab, DESIGNS_TAB, WithBoards } from "./Boards";
import { BrowserTab, BROWSER_TAB, underRow, WithBrowser } from "./Browser";
import { ButlerLine, ButlerShell, DocsTab, FoundMessage, Hosted, ProjectTab, SentLine, SessionTab, WithReports, WorktreeNote } from "./Chat";
import { createAutos } from "./autos";
import { AutomationsTab } from "./Autos";
import { confirmStart } from "./confirm";
import { followAccess, whileLetIn } from "./figures";
import { QueueOf, WithLimit } from "./Limits";
import { WithNamedFiles } from "./Named";
import { ComputerTab, DevServerLine, DevServersTab, MachineLoad, TerminalsTab } from "./Panels";
import { UsageTab } from "./UsageTab";
import { createUsageBook } from "../usage";
import { createPasteDesk, type PictureClipboard } from "./paste";
import { MessagePictures, WithPictures } from "./Pictures";
import { ChatData, PageView, ViewsTab, VIEWS_TAB, WithViews } from "./Views";
import { FilesTab, GitTab, MapTab, MAP_TAB } from "./Work";
import { useFonts } from "./fonts";
import { toLook, worn, type LookPrefs } from "./look";
import { SettingsHub, type SettingsStart } from "../settings";
import { EffectsGroup, EffectsLayer, ThemeEffects } from "../themeEffects";
import { shield } from "./shield";
import { shutOut } from "./work";
import { watchStanding } from "./standing";

/** How often the lists are read while the app is in front. */
const EVERY_MS = 10_000;
const DOCS_TAB = "docs";
/** The right panel's tabs that are built. */
const TABS = [...DETAIL_TABS.filter((t) => ["session", "files", "terminals", "git", "project", DOCS_TAB, "devServers", "computer", "automations", "usage"].includes(t.key)), DESIGNS_TAB, VIEWS_TAB, MAP_TAB, BROWSER_TAB];

const drawView: DrawView = (event) => <PageView event={event} />;
/** A report's text, by the docs' own reader. Only a view in it can be pressed: it opens whole, from what is here already. */
const drawText: RenderText = (text) => <MarkdownText text={text} drawView={drawView} />;
/** Made once: a new one would draw every row again. The row is #89's own; the button goes under it. */
const EVENTS: NonNullable<ChatExtras["events"]> = {
  detail: recordDetail,
  under: underRow,
  slots: { background: ({ row, event, open, onOpen }) => <><EventRowView row={row} open={open} onOpen={onOpen} /><ManageHere row={row} event={event} /></>,
    design: ({ row, event, open, onOpen }) => <ChatDesign event={event} plain={<EventRowView row={row} open={open} onOpen={onOpen} />} />,
    data: ({ row, event, open, onOpen }) => <ChatData event={event} plain={<EventRowView row={row} open={open} onOpen={onOpen} />} /> } satisfies EventRowViewProps["slots"],
};

/** `useChatSession` shares the chat's one session: nothing is read twice. */
function WithBackground({ client, desktop, chatId, children }: { client: BackgroundClient; desktop: string; chatId: string; children: ReactNode }) {
  const now = useChatSession(client.nodeId, chatId), s = now.session ? now.now : null;
  return <BackgroundControls client={client} desktop={desktop} chatId={chatId} project={s?.project ?? null} may={s?.access === "drive"} news={s ? `${s.turn.id}/${s.turn.state}/${s.turn.lingering}` : ""}>{children}</BackgroundControls>;
}

export function createApp({ node, streams, storage, picker, clipboard, tools, unreleased }: Parts) {
  // One wrapped connection under everything: nothing below keeps `node.link` itself, or a prompt
  // could leave without its chat's folder being looked at.
  // `checks` listens right on the native link, so a request the app itself refuses isn't news of a desktop.
  // The gate stands under all that waits before it sends, so its last look at a design's feedback is the last thing done here.
  const checks = createAppChecks();
  const gate = feedbackGate(quietLink(checks.watch(node.link), !!unreleased)), placed = withholdReceived(gate.link), pins = pinWorktrees(placed, storage), marks = createAppearanceBook(pins.link), marksEditor = createAppearanceEditor(marks), link = ruleless(marks.link), base = createMystical({ link, pairing: node.pairing });
  /** For the pages that review a profile, and nothing else: its answers have the deny rules in them. */
  const whole = createMystical({ link: pins.link, pairing: node.pairing });
  const holds = openHolds({ storage, machines: async () => (await base.machines()).map((m) => m.id) });
  const reports = createReports({ link }), reviews = new Map<string, ProfilesClient>();
  const controls = createPhoneControls({ app: base, picker, holds, queueTarget: queueTargetFrom(pins), lists: placed.rows, seen: (id, chat) => desktops.sessions.seen(id, chat), chatThere: (id, chat) => profilesOn(id).chat(chat) });
  /** Its writes go out under a hold (controls.holding), so it is the only one the pages get. */
  const profilesOn = (id: string): ProfilesClient => {
    let c = reviews.get(id);
    if (!c) reviews.set(id, c = controls.holding(createProfilesClient(pins.link, whole.desktop(id))));
    return c;
  };
  const { app } = controls, keep = keepIn(storage), desktops = createDesktops(app, storage, { link, guard: controls, async butlers(id, workspaceOf) {
    const got = await butlers.find(id);
    // Silence keeps the last ones. Anything else, such as Experimental switched off, has none.
    return got.state === "listed" ? sidebarPins(id, got.pins, workspaceOf) : got.state === "failed" && got.problem.kind === "unreachable" ? null : [];
  } }), { sessions, places } = desktops;
  // Over the same guarded link and clients as the chats: what holds a chat's prompts holds what its Butler starts.
  const butlers = createButlers({ app, link, starting: controls.starting, madeHere: (nodeId, chatId) => desktops.own({ machine: nodeId, id: chatId }) });
  /** Exactly one for each desktop: two would overwrite each other's note of what is on its way. */
  const commands = new Map<string, BackgroundClient>();
  const commandsOn = (id: string): BackgroundClient => {
    let c = commands.get(id);
    if (!c) commands.set(id, c = createBackgroundClient(link, app.desktop(id), {
      deviceId: async () => (await app.device()).deviceId, folder: pins.mayQueue, held: holds.blocked, store: storage,
      own: async (nodeId, chatId) => {
        const s = await sessions.session(nodeId, chatId), now = s.getSnapshot();
        sessions.release(s);
        return now.madeHere && now.project !== null ? { project: now.project, turn: now.turn.id } : null;
      },
    }));
    return c;
  };
  /** One for the app: what a visit read is here, in memory, and goes with the desktop or this phone's access to it. */
  const docs = createDocs({ link, desktop: (id) => app.desktop(id) });
  /** Unsaved words of a file, and Git's drafts and its note of a write without an answer. One of each for the app. */
  const edits = createEdits(), gitMemory = createGitMemory(storage), works = new Map<string, { files: FilesClient; git: GitClient }>();
  const worksOn = (id: string) => {
    let w = works.get(id);
    if (!w) works.set(id, w = { files: createFilesClient(link, id), git: createGitClient(link, id, { memory: gitMemory, ...(unreleased ? { proposed: unreleased.git } : {}) }) });
    return w;
  };
  /** Heard before the screen is drawn: what was read or reviewed there is void, also when the access is back a moment later. Before everything that asks it: they hear the lists after it did. */
  const access = followAccess(desktops, { lost(id) { usage.forget(id); compact.leave(id); limits.shut(id); }, level(id, now) { usage.saw(id, now); if (now !== "admin") compact.leave(id); limits.saw(id, now); } });
  /** What runs by itself there. Its writes go over the guarded link like any other, and what holds a chat's prompts holds a run or a wait that would go on in it. */
  const autos = createAutos({ link, contact: desktops.contact, onLost: () => void desktops.refresh(), mayQueue: pins.mayQueue, mayRun: pins.mayRun, blocked: controls.blocked, starting: controls.starting, locked: access.locked });
  /** Each desktop's bell, as it was last read. In memory, and the only thing here that reads or marks notices. */
  const notices = createNoticesBook(link);
  /** Why this phone may not see that desktop's bell, by what anything here last heard of it. Silence after a refusal doesn't lift it. */
  const barred: (id: string) => NoticeProblem | null = access.barred;
  /** Code maps are read, never made. What was read is the panel's own, and goes with it. */
  const maps = new Map<string, MapClient>();
  const mapsOn = (id: string): MapClient => {
    let c = maps.get(id);
    if (!c) maps.set(id, c = createMapClient(link, desktops.projects(id)));
    return c;
  };
  /** Design boards, in memory. Only the note of a message without an answer is kept, by the storage itself: `keep` turns a failed read into null. */
  const boards = createBoards({ link, gate, desktop: (id) => app.desktop(id), keep: storage, guard: { blocked: (n, c) => controls.blocked(n, c), tray: (n, c) => controls.trays.of(n, c).get() } });
  /** One look at one chat's shared browser, from a press, and only at its state. */
  const looks = createBrowserLooks(link);
  /** What projects keep of their views, in memory. */
  const views = createViewsBook(link);
  /** One for each desktop, so its one write at a time holds over a screen that is built anew. */
  const systems = new Map<string, DesignSystemsClient>();
  const systemsOn = (id: string): DesignSystemsClient => {
    let c = systems.get(id);
    if (!c) systems.set(id, c = createDesignSystemsClient(link, id));
    return c;
  };
  /** What a desktop suggests to do next. The same one for as long as it stays paired. */
  const suggestions = new Map<string, NextSteps<Checkout>>();
  const suggestionsOn = (id: string): NextSteps<Checkout> => {
    let s = suggestions.get(id);
    if (!s) suggestions.set(id, s = createNextSteps(link, desktops.projects(id)));
    return s;
  };
  /** Words that are nowhere but in this phone's memory. */
  const wordsLost = (id: string): string | null => [
    desktops.data().projects.some((p) => p.machine === id && edits.unsaved(id, p.id).length) && "Changes to files that you haven't saved there are lost.",
    autos.desk.drafts(id).length && "Automations you were writing for it are lost.",
  ].filter(Boolean).join(" ") || null;
  const levels = new Map<string, Level | null>();
  /** Turned this phone away, or another machine answers there. Once each time: what it says afterwards counts anew. */
  const turnedAway = new Set<string>();
  desktops.subscribe(() => {
    for (const { id } of desktops.data().machines) { const now = desktops.level(id); if (levels.get(id) !== now) { levels.set(id, now); docs.saw(id, now); boards.saw(id, now); views.saw(id, now); }
      autos.saw(id);
      const bar = barred(id);
      if (bar) notices.shut(id, bar);
      // Off its list, or lowered: words about its files go. Another machine at its address only hides them (work.ts).
      const { problem } = desktops.contact(id), out = !!problem && endsAccess(problem);
      if (!out) turnedAway.delete(id); else if (!turnedAway.has(id)) { turnedAway.add(id); marks.forget(id); boards.saw(id, null); pictures.forget(id); pasting.forget(id); views.forget(id); looks.forget(id); }
      if (now === "run" || (out && desktops.data().machines.find((m) => m.id === id)?.state === "removed")) { edits.forget(id); gitMemory.dropAccess(id); }
    }
  });
  /** Exactly one for each desktop, outside every screen: it remembers a terminal nobody heard back about. Its streams end with the tab. */
  const terminals = new Map<string, TerminalsClient>();
  const terminalsOn = (id: string): TerminalsClient => {
    let t = terminals.get(id);
    if (!t) terminals.set(id, t = createTerminalsClient(link, id, streams));
    return t;
  };
  const computers = createComputerLooks(link), loads = createDesktopLoads(link);
  // An answer to anything in the app can show that this phone isn't let in there now. The reading goes then, and one still on its way.
  checks.subscribe(() => { const id = loads.get().nodeId; if (id !== null && shutOut(checks.get()[id]?.link?.value) && (loads.get().last || loads.get().asking)) loads.forget(id); });
  /** What was read of each desktop's settings, in memory only. It goes with this phone's access, as soon as the lists hear of that. */
  const settings = createSettingsBook(link);
  /** The Git levels of chats and projects. It only reads. */
  const gitLevels = createGitLevels({ link, deviceId: async () => (await app.device()).deviceId });
  watchStanding(desktops, (id, problem) => { settings.deny(id, problem); gitLevels.deny(id, problem); });
  /** What each desktop said of its usage, in memory. Its providers are asked only from a tap on the button that says so. */
  const usage = createUsageBook(whileLetIn(link, (id) => access.locked(id)));
  /** Pictures of the open chat, and the ones pasted here: in memory, and gone with the desktop, or as soon as it turns this phone away. */
  const pictures = createPictures({ link }), pasting = createPasteDesk({ link, trays: controls.trays, clipboard });
  /** Files that answers name. It asks where the chat works, and never what is in a file. */
  const refs = createFileReferences({ link });
  sessions.watch(() => controls.transcripts.check());
  /** A chat's name, archive and star. The files staged beside a draft are only looked at. */
  const manage = createManagement({ app, link, sessions, storage, files: (n, c) => controls.trays.of(n, c).get(), blocked: controls.blocked });
  /** With the link that has a chat's switched-off tools in it: only whether there are any is kept, and a chat that has some isn't copied. */
  const copyMove = createCopyMove({ app, link: pins.link, pins, manage, sessions, files: (n, c) => controls.trays.of(n, c).get(), blocked: controls.blocked });
  /** Where a chat compacts by itself. A change of its agent or login from here that isn't settled holds it. */
  const compact = createAutoCompact({ link: whileLetIn(link, access.barred), blocked: controls.blocked });
  /** What a chat does at a usage limit. Its own word of an answer that is on its way outlives the app, so it gets the real storage, and the app's one set of holds. */
  const limits = createLimits({ link, locked: access.locked, barred: access.barred, folder: pins.mayRun, held: holds.blocked, store: storage });
  // Heard here and not in a screen: Android can take the screen away and make it again under running code, and Root draws App anew after a fault.
  // Whose chat it is, the app's own lists have said already: nothing is asked for a link.
  const links = createLinkInbox({ holds: linkHolds, place: (id, chat) => chatAt(id, chat, placed.rows).k === "ordinary" });
  links.listen({
    initial: () => Linking.getInitialURL(), startIsFresh: false,
    onLink: (f) => { Linking.addEventListener("url", ({ url }) => f(url)); },
    onLeave: (f) => { AppState.addEventListener("change", (s) => { if (s === "background") f(); }); },
  });
  const fresh = (id: string | null) => {
    links.forget(id);
    placed.forget(id);
    boards.forget(id);
    pictures.forget(id);
    pasting.forget(id);
    if (id === null) notices.forgetAll(); else notices.forget(id);
    checks.clear(id);
    computers.forget(id);
    loads.forget(id);
    compact.clear(id);
    if (id === null) usage.forgetAll(); else usage.forget(id);
    if (id === null) views.forgetAll(); else views.forget(id);
    looks.forget(id);
    copyMove.clear(id);
    reports.forget(id);
    refs.forget(id);
    if (id === null) settings.forgetAll(); else settings.forget(id);
    gitLevels.clear(id);
    void manage.clear(id);
    for (const x of id === null ? desktops.data().machines.map((m) => m.id) : [id]) { controls.clear(x); reviews.delete(x); butlers.forget(x); docs.forget(x); autos.forget(x); levels.delete(x); turnedAway.delete(x); marks.forget(x); systems.delete(x); suggestions.delete(x); edits.forget(x); void gitMemory.forget(x); works.delete(x); maps.delete(x); terminals.delete(x); commands.get(x)?.forget(); commands.delete(x); limits.forget(x); void pins.forget(x); }
    handoff.forget(id);
    void desktops.clear(id).then(desktops.refresh);
  };
  // Android builds the screen anew when the text size changes, and this outlives it.
  let last: NavState = HOME, picks = 0;
  const start: KeptStart = {}, handoff = createModelHandoff();
  /** What it wore last, and whether that is the standard look because the picked one failed. */
  let dressed: Theme | null = null, standard = false;
  places.subscribe(() => { picks++; });
  const pairing = createPairing({ app, forgetAll: node.forgetAll, onPaired: (n) => fresh(n.id), onMoved: desktops.retry, onForgotten: fresh });

  /** On another network an old connection may hang for a minute. Every chat starts over, as after the background. */
  async function reconnect(): Promise<void> {
    await sessions.suspend();
    checks.cut();
    await node.disconnect?.().catch(() => {});
    if (AppState.currentState !== "active") return;
    sessions.resume();
    void desktops.refresh();
  }

  /** A stored setting: null until it is read, so a default never overwrites what was kept. */
  function useKept<T>(key: string, read: (v: unknown) => T): [T | null, (next: T) => void] {
    const [value, setValue] = useState<T | null>(null);
    useEffect(() => { void keep.load(key).then((v) => setValue(read(v))); }, [key, read]);
    return [value, useCallback((next: T) => { setValue(next); void keep.save(key, next); }, [key])];
  }

  function App() {
    const [prefs, setPrefs] = useKept<SidebarPrefs>("sidebar", toPrefs), [look, setLook] = useKept<LookPrefs>("look", toLook), [effects, setEffects] = useKept<Effects>("effects", toEffects);
    const light = useColorScheme() === "light", theme = worn((standard ? null : look) ?? toLook(null), light);
    dressed = theme;
    const fonts = useFonts(theme), nav = useSidebarNav(last, (now) => { last = now; });
    const data = useSyncExternalStore(desktops.subscribe, desktops.data);
    useSyncExternalStore(places.subscribe, () => picks);
    const found = useTranscripts(controls, data), notes = useReleaseNotes(data.machines);
    useAppDrawn();
    useStarting(!prefs || !look || !effects);
    useHold(nav.state.sheets.length > 0);
    const linkUp = useSyncExternalStore(links.subscribe, links.get) !== null, linkNote = useSyncExternalStore(links.subscribe, links.note);
    // A review is one chat's or one desktop's; `on` false keeps it while it slides away.
    const [agent, setAgent] = useState<{ nodeId: string; chatId: string; start: { id: string | null } | null; on: boolean } | null>(null);
    const [profiles, setProfiles] = useState<{ nodeId: string; on: boolean } | null>(null);
    const [next, setNext] = useState<{ nodeId: string; id: string; name: string; on: boolean } | null>(null);
    // One of these pages at a time: iOS shows one modal.
    const [managing, setManaging] = useState<{ nodeId: string; chatId: string } | null>(null), [archived, setArchived] = useState(false), [copying, setCopying] = useState<{ nodeId: string; chatId: string } | null>(null);
    const [git, setGit] = useState<{ nodeId: string; target: GitTarget } | null>(null);
    /** The page of a desktop's settings that another part leads to. */
    const [there, setThere] = useState<SettingsStart | null>(null);
    const settingsAt = (id: string, spot: SettingsStart["spot"]) => { setThere({ id, spot }); nav.closeSheets(); nav.openSheet({ k: "settings" }); };
    // Unpaired, its page goes for good: paired again, nothing opens by itself.
    useEffect(() => { if (git && !data.machines.some((m) => m.id === git.nodeId)) setGit(null); }, [git, data.machines]);
    const [compacts, setCompacts] = useState<{ nodeId: string; chatId: string } | null>(null);
    // A desktop that is paired again doesn't open the page of before.
    useEffect(() => { if (compacts && !data.loading && !data.machines.some((m) => m.id === compacts.nodeId)) setCompacts(null); }, [compacts, data]);
    /** The page about the open chat's usage limit, and its queue from there. Both go with that chat. */
    const [limit, setLimit] = useState<{ nodeId: string; chatId: string } | null>(null), [queueOf, setQueueOf] = useState<{ nodeId: string; chatId: string } | null>(null), [limitSeq, setLimitSeq] = useState(0);
    const openChat = nav.state.chat, isOpen = (x: { nodeId: string; chatId: string } | null) => !!x && openChat?.machine === x.nodeId && openChat.id === x.chatId;
    useEffect(() => { if (limit && !isOpen(limit)) setLimit(null); if (queueOf && !isOpen(queueOf)) setQueueOf(null); }); // eslint-disable-line react-hooks/exhaustive-deps
    const openLimit = useCallback((nodeId: string, chatId: string) => { limits.chat(nodeId, chatId).look(); setLimit({ nodeId, chatId }); }, []);
    const closeQueue = useCallback(() => setQueueOf(null), []);
    useSyncExternalStore(manage.stars.subscribe, manage.stars.version);
    const [checking, setChecking] = useState(false), net = phoneNet(useNetworkState());
    const stands = (p: { nodeId: string } | null) => !!p && data.machines.some((m) => m.id === p.nodeId);
    const closeAgent = () => { setAgent((a) => a && { ...a, on: false }); setLimitSeq((n) => n + 1); };
    // Also for a page that failed: its stand-in is no Modal and can't hold links back itself. Every page in `over` belongs in these two.
    // The palette asks the same at a press: nothing it opens may come up under one of them.
    const paged = archived || checking || stands(managing) || stands(copying) || stands(git) || stands(compacts) || [limit, queueOf].some((p) => isOpen(p) && stands(p));
    useHold(paged || (!!notes.machine && notes.on) || [agent, profiles, next].some((p) => p?.on && stands(p)));
    const lets = (id: string) => { const { problem } = desktops.contact(id); return !problem || !endsAccess(problem); };
    /** Null too while another machine answers there, or this phone was turned away: `level` alone keeps the last word. */
    const levelNow = (id: string) => (lets(id) ? desktops.level(id) : null);
    const nameAt = (id: string) => data.machines.find((m) => m.id === id)?.name ?? "That desktop";
    const extras = useMemo<ChatExtras>(() => {
      /** From the attach sheet, or with `from` out of the message box: one way in for both, with this chat fixed before anything is read. */
      const paste = ({ nodeId, chatId, project, access, desktop }: Snapshot, from?: PictureClipboard) => { if (project !== null && access === "drive" && lets(nodeId)) void pasting.start({ nodeId, chatId }, project, desktop?.info.name ?? "that desktop", from); };
      const Box = clipboard?.Box;
      const own = chatExtras(controls, { handoff, onReviewAgent: ({ nodeId, chatId, to }) => setAgent({ nodeId, chatId, start: to === undefined ? null : { id: to }, on: true }),
        ...(pasting.can ? { onPaste: (now) => paste(now) } : {}) });
      return { ...own, ...(Box ? { box: (now, field, on) => <Box on={on} onPicture={(from) => paste(now, from)} style={{ flexShrink: 1, minHeight: 46 }}>{field}</Box> } : {}), events: EVENTS, local: pasting.local, waits: pasting.waits, field: (now, session, caret) => <MessagePictures desk={pasting} now={now} session={session} caret={caret} />, above: (now) => <SentLine controls={controls} now={now} desktop={now.desktop?.info.name ?? "that desktop"} />,
        hosted: (now) => <Hosted desktops={desktops} lists={placed.rows} now={now} />, options: (now, session) => <><WorktreeNote pins={pins} now={now} desktop={now.desktop?.info.name ?? "that desktop"} />{own.options?.(now, session)}</> };
    }, []);
    /** One exact file that Git or an answer named, for the very chat it was named in. Closing it leads back to where it was named; any other way out forgets it. */
    const [asked, setAsked] = useState<{ chat: string; file: FileTarget; from: "git" | "map" | "answer" } | null>(null);
    const askedFor = nav.state.chat && nav.state.detail === "files" ? `${nav.state.chat.machine}/${nav.state.chat.id}` : null;
    useEffect(() => { if (asked && asked.chat !== askedFor) setAsked(null); }, [asked, askedFor]);
    const [pulled, setPulled] = useState(false), [cleared, setCleared] = useState(0);

    useEffect(() => {
      let timer: ReturnType<typeof setInterval> | undefined, net = "";
      const run = (state: string | null | undefined) => {
        clearInterval(timer);
        // The provider below has told the chats already: its listener is the older one.
        if (state === "background") notices.rest();
        if (state === "background") checks.cut();
        if (state === "background") void node.disconnect?.().catch(() => {});
        if (state !== "active") return;
        void desktops.refresh();
        timer = setInterval(() => void desktops.refresh(), EVERY_MS);
      };
      run(AppState.currentState);
      const sub = AppState.addEventListener("change", run), low = AppState.addEventListener("memoryWarning", marks.trim);
      const way = addNetworkStateListener(({ type, isConnected }) => {
        const now = `${type}/${isConnected}`, moved = net !== "" && net !== now;
        net = now;
        if (moved && AppState.currentState === "active") void reconnect();
      });
      return () => { clearInterval(timer); sub.remove(); low.remove(); way.remove(); };
    }, []);

    // Secure storage that can't be opened isn't "no desktop paired": show it where it can be mended.
    const vault = useSyncExternalStore(pairing.vault.subscribe, pairing.vault.get), { openSheet } = nav;
    useEffect(() => { void pairing.vault.check(); }, []);
    useEffect(() => { if (vault === "broken") openSheet({ k: "settings" }); }, [vault]); // eslint-disable-line react-hooks/exhaustive-deps

    // What you picked on a desktop goes with it.
    useEffect(() => {
      if (!prefs || data.loading) return;
      const has = (id: string) => data.machines.some((m) => m.id === id);
      const next = { ...prefs, machine: prefs.machine && has(prefs.machine) ? prefs.machine : null, shut: prefs.shut.filter((k) => has(k.split("\n")[0]!)),
        workspaces: Object.fromEntries(Object.entries(prefs.workspaces).filter(([id]) => has(id))) };
      if (JSON.stringify(next) !== JSON.stringify(prefs)) setPrefs(next);
    }, [prefs, data, setPrefs]);

    if (!prefs || !look || !effects) return <View style={{ flex: 1, backgroundColor: theme.c.canvas }} />;
    const paired = (id: string) => data.machines.some((m) => m.id === id);
    const newIn = (machine: string, project: string) => { nav.closeSheets(); nav.openSheet({ k: "new", machine, project }); };
    const steps = {
      onChanged: () => void desktops.refresh(),
      // Its draft and files stay, by the chat's id: leaving is all that is done here.
      onArchived: (c: ManagedChat) => { const at = nav.state.chat; if (at?.machine === c.nodeId && at.id === c.chatId) nav.leave(c.nodeId); },
      onOpen: (c: ManagedChat) => { setArchived(false); setManaging(null); nav.openChat({ machine: c.nodeId, id: c.chatId, project: c.project, title: c.title }); },
    };
    /** What boards need of the open chat's place, in the chat, its panel and a Butler's tasks. */
    const boardsAt = (at: ChatContext) => ({ book: boards, at, desktop: nameAt(at.ref.machine), lets: lets(at.ref.machine), onOpenChat: (id: string) => nav.openChat({ machine: at.ref.machine, id }) });
    const viewsAt = (at: ChatContext) => ({ ...boardsAt(at), book: views, still: () => lets(at.ref.machine) && desktops.data().machines.some((m) => m.id === at.ref.machine && m.state !== "removed") });
    const pair = () => nav.openSheet({ k: "pairing" }), connection = (id: string) => nav.openSheet({ k: "machine", id });
    const family = themeOf(look.theme).family, top = nav.state.sheets.at(-1)?.k;
    /** AURORA comes with its effects; another of its colours keeps the switches as they are. */
    const wear = (l: LookPrefs) => {
      const next = afterPick(effects, family, themeOf(l.theme).family);
      if (next !== effects) setEffects(next);
      standard = false;
      setLook(l);
    };
    /** Codes, keys, access, reviews and rules are read without anything over them. */
    const plain = vault === "broken" || top === "pairing" || top === "machine" || !!agent?.on || !!profiles?.on || !!managing || !!copying || archived || !!git || notes.on || checking || !!compacts || !!limit || !!next?.on || linkUp || top === "notifications";
    return (
      <SafeAreaProvider>
        <AppearanceProvider value={marks}><TileCtx.Provider value={ProjectMark}>
        <SessionsProvider sessions={sessions}><ButlersProvider butlers={butlers}>
          <ThemeEffects theme={theme} effects={effects} plain={plain} covered={!!top}>
          <ButlerShell controls={controls} nav={nav} theme={theme} fonts={fonts} data={{ ...data, chats: withStars(data.chats, manage.stars) }} prefs={prefs} onPrefs={setPrefs} details={TABS}
            onSearch={found.onSearch} transcripts={found.transcripts} cleared={cleared} kept={start}
            placeOf={(m, p) => { const c = places.get(m, p); return c && { name: nameOf(c), main: c.main }; }}
            over={<>
              <EffectsLayer />
              {agent && paired(agent.nodeId) && <ScreenRecovery kind="page" shape="cover" at={[agent.nodeId, "agent", agent.chatId]} open={agent.on} look={lookOf({ theme })} desktop={nameAt(agent.nodeId)}
                back={{ label: "Close", onPress: closeAgent }} draw={() => (<AgentPage client={profilesOn(agent.nodeId)} desktop={nameAt(agent.nodeId)} chatId={agent.chatId} start={agent.start} open={agent.on} onClose={closeAgent}
                onNewChat={() => nav.openSheet({ k: "new", machine: agent.nodeId })} onProfiles={() => setProfiles({ nodeId: agent.nodeId, on: true })} />)} />}
              {profiles && paired(profiles.nodeId) && <ScreenRecovery kind="page" shape="cover" at={[profiles.nodeId, "profiles"]} open={profiles.on} look={lookOf({ theme })} desktop={nameAt(profiles.nodeId)}
                back={{ label: "Close", onPress: () => setProfiles({ ...profiles, on: false }) }} draw={() => (<ProfilesPage client={profilesOn(profiles.nodeId)} desktop={nameAt(profiles.nodeId)} open={profiles.on} onClose={() => setProfiles({ ...profiles, on: false })} />)} />}
              {managing && paired(managing.nodeId) && <ScreenRecovery kind="page" shape="cover" at={[managing.nodeId, "manage", managing.chatId]} look={lookOf({ theme })} desktop={nameAt(managing.nodeId)}
                back={{ label: "Close", onPress: () => setManaging(null) }} draw={() => (<ChatSteps key={`${managing.nodeId}/${managing.chatId}`} open manage={manage} {...managing} desktop={nameAt(managing.nodeId)} onClose={() => setManaging(null)} onCopyMove={() => { setCopying(managing); setManaging(null); }} {...steps} />)} />}
              {copying && paired(copying.nodeId) && <ScreenRecovery kind="page" shape="cover" at={[copying.nodeId, "copy", copying.chatId]} look={lookOf({ theme })} desktop={nameAt(copying.nodeId)}
                back={{ label: "Close", onPress: () => setCopying(null) }} draw={() => (<CopyMovePage key={`${copying.nodeId}/${copying.chatId}`} open copyMove={copyMove} manage={manage} {...copying} desktop={nameAt(copying.nodeId)}
                onBack={() => { setManaging(copying); setCopying(null); }} onClose={() => setCopying(null)}
                // The chat may be open below, and it isn't read again by itself: Files and Git would go on in its old folder.
                onChanged={() => { sessions.retry(copying.nodeId); steps.onChanged(); }}
                onOpen={(c) => { setCopying(null); nav.openChat({ machine: c.nodeId, id: c.chatId, project: c.project, title: c.title }); }} />)} />}
              <ScreenRecovery kind="page" shape="cover" at={["checks"]} open={checking} look={lookOf({ theme })}
                back={{ label: "Close", onPress: () => setChecking(false) }} draw={() => (<AppChecksPage checks={checks} machines={data.machines} loading={data.loading} vault={vault} desktop={app.desktop} net={net} version={build.expo.version} open={checking}
                onClose={() => setChecking(false)} onConnection={(id) => { setChecking(false); connection(id); }} />)} />
              {git && paired(git.nodeId) && <ScreenRecovery kind="page" shape="cover" at={[git.nodeId, "git"]} look={lookOf({ theme })} desktop={nameAt(git.nodeId)}
                back={{ label: "Close", onPress: () => setGit(null) }} draw={() => (<GitLevelPage key={git.nodeId} levels={gitLevels} {...git} desktop={nameAt(git.nodeId)} onClose={() => setGit(null)}
                onDesktopLevel={(id) => { setGit(null); settingsAt(id, "git"); }} />)} />}
              {notes.machine && <ScreenRecovery kind="page" shape="cover" at={[notes.machine.id, "notes"]} open={notes.on} look={lookOf({ theme })} desktop={notes.machine.name}
                back={{ label: "Close", onPress: notes.close }} draw={() => (<ReleaseNotesPage link={link} machine={notes.machine!} level={desktops.level(notes.machine!.id)} open={notes.on} onClose={notes.close} />)} />}
              {compacts && paired(compacts.nodeId) && <ScreenRecovery kind="page" shape="cover" at={[compacts.nodeId, "compact", compacts.chatId]} look={lookOf({ theme })} desktop={nameAt(compacts.nodeId)}
                back={{ label: "Close", onPress: () => setCompacts(null) }} draw={() => (<AutoCompactPage compact={compact} {...compacts} desktop={nameAt(compacts.nodeId)} barred={access.barred(compacts.nodeId)} onClose={() => setCompacts(null)} />)} />}
              {limit && isOpen(limit) && paired(limit.nodeId) && <ScreenRecovery kind="page" shape="cover" at={[limit.nodeId, "limit", limit.chatId]} look={lookOf({ theme })} desktop={nameAt(limit.nodeId)}
                back={{ label: "Close", onPress: () => setLimit(null) }} draw={() => (<LimitPage limits={limits} {...limit} desktop={nameAt(limit.nodeId)} barred={access.locked(limit.nodeId)} onClose={() => setLimit(null)}
                links={{ onReviewLogin: (c) => setAgent({ ...c, start: null, on: true }), onQueue: setQueueOf, onUsage: () => nav.openDetail("usage") }} />)} />}
              {queueOf && isOpen(queueOf) && paired(queueOf.nodeId) && <ScreenRecovery kind="page" shape="cover" at={[queueOf.nodeId, "queue", queueOf.chatId]} look={lookOf({ theme })} desktop={nameAt(queueOf.nodeId)}
                back={{ label: "Close", onPress: closeQueue }} draw={() => (<QueueOf controls={controls} {...queueOf} desktop={nameAt(queueOf.nodeId)} onClose={closeQueue} />)} />}
              {next && paired(next.nodeId) && <ScreenRecovery kind="page" shape="cover" at={[next.nodeId, "next", next.id]} open={next.on} look={lookOf({ theme })} desktop={nameAt(next.nodeId)}
                back={{ label: "Close", onPress: () => setNext({ ...next, on: false }) }} draw={() => (<NextStepsPage client={suggestionsOn(next.nodeId)} project={next} desktop={nameAt(next.nodeId)} level={levelNow(next.nodeId)} online={data.machines.some((m) => m.id === next.nodeId && m.state === "online")}
                listed={data.projects.some((p) => p.machine === next.nodeId && p.id === next.id)} open={next.on} onClose={() => setNext({ ...next, on: false })}
                onWrite={(r) => {
                  const { nodeId: machine, project } = r.board, no = blocked(r, desktops.data(), levelNow(machine), start);
                  if (no) return no;
                  places.pick(r.checkout);
                  setNext({ ...next, on: false });
                  nav.closeSheets(); nav.openSheet({ k: "new", machine, project, words: r.words });
                  return null;
                }} />)} />}
              {archived && <ScreenRecovery kind="page" shape="cover" at={["archived"]} look={lookOf({ theme })} back={{ label: "Close", onPress: () => setArchived(false) }} draw={() => (<ArchivedPage open manage={manage} desktops={data.machines.filter((m) => m.state === "online")} start={null} onClose={() => setArchived(false)} {...steps} />)} />}
              <ScreenRecovery kind="page" shape="cover" at={["link", linkNote]} open={linkUp} look={lookOf({ theme })} onDown={(down) => { if (down) links.failed(); }}
                draw={() => <ChatLinkPage inbox={links} data={data} latest={desktops.data} onOpenChat={nav.openChat} />} />
            </>}
            onStart={(q) => desktops.start(q, confirmStart)} onRetry={(id) => { marks.retry(id); desktops.retry(id); }}
            refreshing={pulled} onRefresh={() => { setPulled(true); for (const m of data.machines) marks.retry(m.id); void desktops.refresh().finally(() => setPulled(false)); }}
            slots={{
              chat: (at) => (
                <WithBackground key={`${at.ref.machine}/${at.ref.id}`} client={commandsOn(at.ref.machine)} desktop={nameAt(at.ref.machine)} chatId={at.ref.id}>
                  <ButlerLine controls={controls} at={at} onOpenBoard={() => nav.openDetail(BUTLER_TAB.key)} onOpenChat={nav.openChat} />
                  <WithNamedFiles refs={refs} at={at} desktop={nameAt(at.ref.machine)} lets={lets(at.ref.machine)} onBrowse={() => { setAsked(null); nav.openDetail("files"); }}
                    onOpen={(file) => { setAsked({ chat: `${at.ref.machine}/${at.ref.id}`, file, from: "answer" }); nav.openDetail("files"); }}
                    onTakenBack={() => setAsked((a) => (a?.from === "answer" && a.chat === `${at.ref.machine}/${at.ref.id}` ? null : a))}>
                  <WithViews {...viewsAt(at)}>
                  <WithReports reports={reports} at={at} desktop={nameAt(at.ref.machine)} renderText={drawText}>
                  <WithBrowser onOpen={() => nav.openDetail(BROWSER_TAB.key)}>
                  <WithBoards {...boardsAt(at)} onBrowser={() => nav.openDetail(BROWSER_TAB.key)}>
                  <WithPictures pictures={pictures} at={at} desktop={nameAt(at.ref.machine)} lets={lets(at.ref.machine)}>
                  <WithLimit limits={limits} desktops={desktops} access={access} at={at} desktop={nameAt(at.ref.machine)} paging={limit?.nodeId === at.ref.machine && limit.chatId === at.ref.id} seq={limitSeq}
                    onOpen={() => openLimit(at.ref.machine, at.ref.id)} extras={extras}>{(extras) => (
                  <ChatBody nodeId={at.ref.machine} chatId={at.ref.id} machineName={at.machine?.name} extras={extras} lists={{ seen: data.loading ? undefined : data.machines.find((m) => m.id === at.ref.machine) ?? null, listed: data.chats }}
                    onOpenChat={(to) => nav.openChat({ machine: to.nodeId, id: to.chatId, project: to.project, title: to.title || undefined })} />
                  )}</WithLimit>
                  </WithPictures>
                  </WithBoards>
                  </WithBrowser>
                  </WithReports>
                  </WithViews>
                  </WithNamedFiles>
                  <FoundMessage controls={controls} at={at} desktop={nameAt(at.ref.machine)} />
                </WithBackground>
              ),
              detail: (tab, at) => (tab === BUTLER_TAB.key
                ? <ButlerBoards {...boardsAt(at)}><ButlerPanel nodeId={at.ref.machine} chatId={at.ref.id} machineName={at.machine?.name} onOpenChat={nav.openChat} markdown={(text) => <Markdown text={text} />} /></ButlerBoards>
                : tab === DESIGNS_TAB.key
                ? <DesignsTab {...boardsAt(at)} />
                : tab === DOCS_TAB
                ? <WithViews {...viewsAt(at)}><DocsTab on={nav.state.detail === DOCS_TAB && !nav.state.sheets.length} at={at} book={docs} trays={controls.trays} onDrafted={nav.back} drawView={drawView} /></WithViews>
                : tab === VIEWS_TAB.key
                ? <ViewsTab {...viewsAt(at)} />
                : tab === "files"
                ? <FilesTab at={at} desktops={desktops} controls={controls} client={worksOn(at.ref.machine).files} edits={edits} asked={asked?.chat === `${at.ref.machine}/${at.ref.id}` ? asked.file : null}
                    onAskedGone={(file) => setAsked((a) => (a?.file === file ? null : a))}
                    onAskedClosed={() => { setAsked(null); if (asked?.from === "git" || asked?.from === "map") nav.openDetail(asked.from); else nav.back(); }} />
                : tab === "git"
                ? <GitTab at={at} desktops={desktops} controls={controls} client={worksOn(at.ref.machine).git} onChat={nav.back}
                    onOpenFile={(file) => { setAsked({ chat: `${at.ref.machine}/${at.ref.id}`, file, from: "git" }); nav.openDetail("files"); }} />
                : tab === "terminals"
                ? <TerminalsTab at={at} desktops={desktops} controls={controls} checks={checks} client={terminalsOn(at.ref.machine)} shield={shield} on={nav.state.detail === "terminals"} />
                : tab === "devServers"
                ? <DevServersTab at={at} desktops={desktops} controls={controls} checks={checks} reader={desktops.projects(at.ref.machine)} onOpenChat={nav.openChat} onTerminals={() => nav.openDetail("terminals")} />
                : tab === "computer"
                ? <ComputerTab at={at} desktops={desktops} controls={controls} checks={checks} looks={computers} />
                : tab === "automations"
                ? <AutomationsTab at={at} autos={autos} pins={pins} onOpenChat={nav.openChat} onBell={() => { if (!last.sheets.length) nav.openSheet({ k: "notifications" }); }} onQuiet={() => settingsAt(at.ref.machine, "notify")} />
                : tab === BROWSER_TAB.key
                ? <BrowserTab looks={looks} at={at} desktop={nameAt(at.ref.machine)} lets={lets(at.ref.machine)} chats={data.chats} />
                : tab === MAP_TAB.key
                ? <MapTab at={at} desktops={desktops} controls={controls} client={mapsOn(at.ref.machine)}
                    onOpenFile={(file) => { setAsked({ chat: `${at.ref.machine}/${at.ref.id}`, file, from: "map" }); nav.openDetail("files"); }} />
                : tab === "project"
                ? <ProjectTab at={at} client={desktops.projects(at.ref.machine)} level={levelNow(at.ref.machine)} pins={pins}
                    workspace={at.machine?.workspaces.find((w) => w.id === at.project?.workspace)?.name} onNewChat={(c) => { places.pick(c); newIn(c.nodeId, c.project); }}
                    extra={at.project && <NextStepsRow desktop={nameAt(at.ref.machine)} onPress={() => setNext({ nodeId: at.ref.machine, id: at.project!.id, name: at.project!.name, on: true })} />}
                    design={(m, p, level, folder) => <DesignSystem client={systemsOn(m.id)} machine={m} project={p} level={level} chat={at.ref.id} folder={folder} />}
                    // By its level too: a page left open under a lower access isn't there again with the higher one.
                    appearance={(m, p, level) => <ProjectAppearance key={level} editor={marksEditor} machine={m} project={p} level={level} onChanged={() => void desktops.refresh()} />} />
                : tab === "usage"
                ? <UsageTab at={at} book={usage} access={access} level={desktops.level(at.ref.machine)} names={Object.fromEntries(data.projects.filter((p) => p.machine === at.ref.machine).map((p) => [p.id, p.name]))} onLimit={() => openLimit(at.ref.machine, at.ref.id)} />
                : <SessionTab at={at} above={<Group><Go first icon="star" label="Manage chat" sub="Star, rename, archive, copy or move" onPress={() => setManaging({ nodeId: at.ref.machine, chatId: at.ref.id })} />
                      <Go icon="git-branch" label="May agents commit and push?" sub="Git access of this chat, its project and this desktop" onPress={() => setGit({ nodeId: at.ref.machine, target: { scope: "chat", chatId: at.ref.id } })} />
                      <Go icon="gauge" label="When does this chat compact?" sub="The point where it sums itself up to make room" onPress={() => setCompacts({ nodeId: at.ref.machine, chatId: at.ref.id })} />
                      <Go icon="history" label="What happens at a usage limit?" sub="What its desktop does by itself, and what you can answer" onPress={() => openLimit(at.ref.machine, at.ref.id)} />
                      <DevServerLine at={at} onPress={() => nav.openDetail("devServers")} /></Group>}
                    of={<SessionDetail nodeId={at.ref.machine} chatId={at.ref.id} machineName={at.machine?.name} />} />),
              runOptions: (m, p) => {
                const level = m && desktops.level(m.id);
                return m && p && level ? <WorktreeChoice client={desktops.projects(m.id)} level={level} desktop={m.name} project={p} places={places} /> : null;
              },
              machine: (m) => {
                const link = <DesktopConnection pairing={pairing} nodeId={m.id} name={m.name} shield={shield} onPair={pair} loses={wordsLost(m.id)} />, level = desktops.level(m.id);
                const load = <MachineLoad checks={checks} loads={loads} machine={m} />;
                return m.state === "online" && level
                  ? <DesktopPanel client={desktops.projects(m.id)} level={level} desktop={m.name} onChoose={(p) => newIn(m.id, p.key)} onChanged={() => void desktops.refresh()}>{load}<InScroller>{link}</InScroller></DesktopPanel>
                  : <Body><InScroller>{link}</InScroller>{load}</Body>;
              },
              actions: () => <ActionPalette nav={nav} data={data} latest={desktops.data} controls={controls} handoff={handoff} tab={TABS[0]?.key ?? null}
                onRecent={() => { setPrefs({ ...prefs, tab: "recent" }); setCleared((n) => n + 1); }}
                placed={(m, id) => desktops.own({ machine: m, id }) || chatAt(m, id, placed.rows).k === "ordinary"}
                covered={() => !!links.get() || paged || (!!notes.machine && notes.on) || [agent, profiles, next].some((p) => !!p?.on && stands(p))} />,
              bell: (of, open) => <NoticesBell book={notices} of={of.filter((id) => desktops.level(id) === "admin" && !barred(id))} onPress={() => { if (!last.sheets.length) open(); }} />,
              notifications: () => <NoticesSheet book={notices} machines={data.machines} start={nav.state.detail === "automations" ? nav.state.chat?.machine : prefs.machine} barred={barred}
                // Its chat was looked up after the press: by now the sheet may be closed, or the desktop shut.
                onOpenChat={(c) => { if (last.sheets.at(-1)?.k === "notifications" && !barred(c.machine)) nav.openChat(c); }}
                onSettings={(id) => settingsAt(id, "notify")}
                onAttention={() => { nav.closeSheets(); if (nav.state.chat) nav.leave(nav.state.chat.machine); setPrefs({ ...prefs, tab: "attention" }); }} />,
              pairing: () => <PairDesktop pairing={pairing} shield={shield} onDone={nav.closeSheets} onOpen={connection} />,
              settings: () => <SettingsHub look={look} onLook={wear} effects={<EffectsGroup family={family} effects={effects} onEffects={setEffects} />} machines={data.machines} book={settings} tools={tools?.()} start={there} onStarted={() => setThere(null)}
                links={{ connection, profiles: (id) => setProfiles({ nodeId: id, on: true }) }}
                desktops={<>
                  <PairedDesktops pairing={pairing} machines={data.machines} onOpen={connection} onPair={pair} />
                  <View style={{ height: 10 }} />
                  <Group><LinkRow first label="Check the app" sub="Connections, versions, access and what to do" onPress={() => setChecking(true)} /></Group>
                  {data.machines.some((m) => m.state === "online") && <><Label>Chats</Label><Group><Go first icon="history" label="Archived chats" onPress={() => setArchived(true)} /></Group>
                    <Label>Release notes</Label>
                    <Group>{data.machines.filter((m) => m.state === "online").map((m, i) => <LinkRow key={m.id} first={!i} label={`What changed on ${m.name}`} onPress={() => notes.open(m.id)} />)}</Group></>}
                </>} />,
            }} />
          </ThemeEffects>
        </ButlersProvider></SessionsProvider>
        </TileCtx.Provider></AppearanceProvider>
      </SafeAreaProvider>
    );
  }

  /** Drawn anew after a fault, App finds its place, drafts and sends where they always are: out here. */
  return function Root() {
    return (
      <AppRecovery draw={() => <App />} look={() => lookOf(dressed && { theme: dressed })}
        atHome={() => !last.chat && !last.sheets.length} onHome={() => { last = HOME; }} onPlainLook={() => { standard = true; }}
        onAppState={(now) => { if (now === "active") sessions.resume(); else { void sessions.suspend(); notices.rest(); checks.cut(); void node.disconnect?.().catch(() => {}); } }} />
    );
  };
}
