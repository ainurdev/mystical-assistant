/** The app put together: the sidebar as home, over the data of the paired desktops, with the chat,
 *  pairing and settings in its slots. One connection, one set of chats and one pairing for all. */
import { addNetworkStateListener } from "expo-network";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { AppState, useColorScheme, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { createBackgroundClient, type BackgroundClient } from "../../../shared/backgroundControls/index.ts";
import { createBrowserLooks } from "../../../shared/browserView/index.ts";
import { createButlers } from "../../../shared/butler/index.ts";
import { createDesignSystemsClient, type DesignSystemsClient } from "../../../shared/designSystems/index.ts";
import { endsAccess } from "../../../shared/deviceRuns/index.ts";
import { createEdits, createFilesClient, type FilesClient, type FileTarget } from "../../../shared/files/index.ts";
import { createPictures } from "../../../shared/gallery/index.ts";
import { createGitClient, createGitMemory, type GitClient } from "../../../shared/git/index.ts";
import type { Snapshot } from "../../../shared/sessions/index.ts";
import type { ManagedChat } from "../../../shared/chatManagement/index.ts";
import { controlRights, createMystical, withholdReceived, type Level } from "../../../shared/node/index.ts";
import { createAppearanceBook, createAppearanceEditor } from "../../../shared/projectAppearance/index.ts";
import { createNextSteps, type NextSteps } from "../../../shared/nextSteps/index.ts";
import { createDocs } from "../../../shared/projectDocs/index.ts";
import { createViewsBook } from "../../../shared/views/index.ts";
import { createProfilesClient, openHolds, type ProfilesClient } from "../../../shared/profiles/index.ts";
import { createMapClient, type MapClient } from "../../../shared/projectMap/index.ts";
import { pinWorktrees, type Checkout } from "../../../shared/projects/index.ts";
import { BackgroundControls, ManageHere } from "../backgroundControls";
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
import { blocked, NextStepsPage, NextStepsRow } from "../nextSteps";
import { createPairing, DesktopConnection, InScroller, PairDesktop, PairedDesktops } from "../pairing";
import type { Parts } from "../parts";
import { AgentPage, LinkRow, ProfilesPage } from "../profiles";
import { AppearanceProvider, ProjectAppearance, ProjectMark } from "../projectAppearance";
import { MarkdownText, type DrawView } from "../projectDocs";
import { DesktopPanel, nameOf, WorktreeChoice } from "../projects";
import { ChatBody, Markdown, SessionDetail, SessionsProvider, useChatSession, type ChatExtras } from "../sessions";
import { CopyMovePage, createCopyMove } from "../chatCopyMove";
import { ArchivedPage, ChatSteps, createManagement, Go, withStars } from "../chatManagement";
import { DETAIL_TABS, Group, HOME, Label, TileCtx, toPrefs, useSidebarNav, type KeptStart, type NavState, type ChatContext, type SidebarPrefs } from "../sidebar";
import { ButlerBoards, ChatDesign, DesignsTab, DESIGNS_TAB, WithBoards } from "./Boards";
import { BrowserTab, BROWSER_TAB, underRow, WithBrowser } from "./Browser";
import { ButlerLine, ButlerShell, DocsTab, FoundMessage, Hosted, ProjectTab, SentLine, SessionTab, WithReports, WorktreeNote } from "./Chat";
import { confirmStart } from "./confirm";
import { WithNamedFiles } from "./Named";
import { createPasteDesk, type PictureClipboard } from "./paste";
import { MessagePictures, WithPictures } from "./Pictures";
import { ChatData, PageView, ViewsTab, VIEWS_TAB, WithViews } from "./Views";
import { FilesTab, GitTab, MapTab, MAP_TAB } from "./Work";
import { useFonts } from "./fonts";
import { toLook, worn, type LookPrefs } from "./look";
import { Settings } from "./Settings";
import { shield } from "./shield";

/** How often the lists are read while the app is in front. */
const EVERY_MS = 10_000;
const DOCS_TAB = "docs";
/** The right panel's tabs that are built. */
const TABS = [...DETAIL_TABS.filter((t) => ["session", "files", "git", "project", DOCS_TAB].includes(t.key)), DESIGNS_TAB, VIEWS_TAB, MAP_TAB, BROWSER_TAB];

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

export function createApp({ node, storage, picker, clipboard, tools, unreleased }: Parts) {
  // One wrapped connection under everything: nothing below keeps `node.link` itself, or a prompt
  // could leave without its chat's folder being looked at.
  // The gate stands under all that waits before it sends, so its last look at a design's feedback is the last thing done here.
  const gate = feedbackGate(quietLink(node.link, !!unreleased)), placed = withholdReceived(gate.link), pins = pinWorktrees(placed, storage), marks = createAppearanceBook(pins.link), marksEditor = createAppearanceEditor(marks), link = ruleless(marks.link), base = createMystical({ link, pairing: node.pairing });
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
  const wordsLost = (id: string): string | null => (desktops.data().projects.some((p) => p.machine === id && edits.unsaved(id, p.id).length) ? "Changes to files that you haven't saved there are lost." : null);
  const levels = new Map<string, Level | null>();
  /** Turned this phone away, or another machine answers there. Once each time: what it says afterwards counts anew. */
  const shutOut = new Set<string>();
  desktops.subscribe(() => {
    for (const { id } of desktops.data().machines) { const now = desktops.level(id); if (levels.get(id) !== now) { levels.set(id, now); docs.saw(id, now); boards.saw(id, now); views.saw(id, now); }
      // Off its list, or lowered: words about its files go. Another machine at its address only hides them (work.ts).
      const { problem } = desktops.contact(id), out = !!problem && endsAccess(problem);
      if (!out) shutOut.delete(id); else if (!shutOut.has(id)) { shutOut.add(id); marks.forget(id); boards.saw(id, null); pictures.forget(id); pasting.forget(id); views.forget(id); looks.forget(id); }
      if (now === "run" || (out && desktops.data().machines.find((m) => m.id === id)?.state === "removed")) { edits.forget(id); gitMemory.dropAccess(id); }
    }
  });
  /** Pictures of the open chat, and the ones pasted here: in memory, and gone with the desktop, or as soon as it turns this phone away. */
  const pictures = createPictures({ link }), pasting = createPasteDesk({ link, trays: controls.trays, clipboard });
  /** Files that answers name. It asks where the chat works, and never what is in a file. */
  const refs = createFileReferences({ link });
  sessions.watch(() => controls.transcripts.check());
  /** A chat's name, archive and star. The files staged beside a draft are only looked at. */
  const manage = createManagement({ app, link, sessions, storage, files: (n, c) => controls.trays.of(n, c).get(), blocked: controls.blocked });
  /** With the link that has a chat's switched-off tools in it: only whether there are any is kept, and a chat that has some isn't copied. */
  const copyMove = createCopyMove({ app, link: pins.link, pins, manage, sessions, files: (n, c) => controls.trays.of(n, c).get(), blocked: controls.blocked });
  const fresh = (id: string | null) => {
    placed.forget(id);
    boards.forget(id);
    pictures.forget(id);
    pasting.forget(id);
    if (id === null) views.forgetAll(); else views.forget(id);
    looks.forget(id);
    copyMove.clear(id);
    reports.forget(id);
    refs.forget(id);
    void manage.clear(id);
    for (const x of id === null ? desktops.data().machines.map((m) => m.id) : [id]) { controls.clear(x); reviews.delete(x); butlers.forget(x); docs.forget(x); levels.delete(x); shutOut.delete(x); marks.forget(x); systems.delete(x); suggestions.delete(x); edits.forget(x); void gitMemory.forget(x); works.delete(x); maps.delete(x); commands.get(x)?.forget(); commands.delete(x); void pins.forget(x); }
    void desktops.clear(id).then(desktops.refresh);
  };
  // Android builds the screen anew when the text size changes, and this outlives it.
  let last: NavState = HOME, picks = 0;
  const start: KeptStart = {};
  places.subscribe(() => { picks++; });
  const pairing = createPairing({ app, forgetAll: node.forgetAll, onPaired: (n) => fresh(n.id), onMoved: desktops.retry, onForgotten: fresh });

  /** On another network an old connection may hang for a minute. Every chat starts over, as after the background. */
  async function reconnect(): Promise<void> {
    await sessions.suspend();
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

  return function App() {
    const [prefs, setPrefs] = useKept<SidebarPrefs>("sidebar", toPrefs), [look, setLook] = useKept<LookPrefs>("look", toLook);
    const light = useColorScheme() === "light", theme = worn(look ?? toLook(null), light);
    const fonts = useFonts(theme), nav = useSidebarNav(last, (now) => { last = now; });
    const data = useSyncExternalStore(desktops.subscribe, desktops.data);
    useSyncExternalStore(places.subscribe, () => picks);
    const found = useTranscripts(controls, data);
    // A review is one chat's or one desktop's; `on` false keeps it while it slides away.
    const [agent, setAgent] = useState<{ nodeId: string; chatId: string; start: { id: string | null } | null; on: boolean } | null>(null);
    const [profiles, setProfiles] = useState<{ nodeId: string; on: boolean } | null>(null);
    const [next, setNext] = useState<{ nodeId: string; id: string; name: string; on: boolean } | null>(null);
    // One of these pages at a time: iOS shows one modal.
    const [managing, setManaging] = useState<{ nodeId: string; chatId: string } | null>(null), [archived, setArchived] = useState(false), [copying, setCopying] = useState<{ nodeId: string; chatId: string } | null>(null);
    useSyncExternalStore(manage.stars.subscribe, manage.stars.version);
    const lets = (id: string) => { const { problem } = desktops.contact(id); return !problem || !endsAccess(problem); };
    /** Null too while another machine answers there, or this phone was turned away: `level` alone keeps the last word. */
    const levelNow = (id: string) => (lets(id) ? desktops.level(id) : null);
    const nameAt = (id: string) => data.machines.find((m) => m.id === id)?.name ?? "That desktop";
    const extras = useMemo<ChatExtras>(() => {
      /** From the attach sheet, or with `from` out of the message box: one way in for both, with this chat fixed before anything is read. */
      const paste = ({ nodeId, chatId, project, access, desktop }: Snapshot, from?: PictureClipboard) => { if (project !== null && access === "drive" && lets(nodeId)) void pasting.start({ nodeId, chatId }, project, desktop?.info.name ?? "that desktop", from); };
      const Box = clipboard?.Box;
      const own = chatExtras(controls, { onReviewAgent: ({ nodeId, chatId, to }) => setAgent({ nodeId, chatId, start: to === undefined ? null : { id: to }, on: true }),
        ...(pasting.can ? { onPaste: (now) => paste(now) } : {}) });
      return { ...own, ...(Box ? { box: (now, field, on) => <Box on={on} onPicture={(from) => paste(now, from)} style={{ flexShrink: 1, minHeight: 46 }}>{field}</Box> } : {}), events: EVENTS, local: pasting.local, waits: pasting.waits, field: (now, session, caret) => <MessagePictures desk={pasting} now={now} session={session} caret={caret} />, above: (now) => <SentLine controls={controls} now={now} desktop={now.desktop?.info.name ?? "that desktop"} />,
        hosted: (now) => <Hosted desktops={desktops} lists={placed.rows} now={now} />, options: (now, session) => <><WorktreeNote pins={pins} now={now} desktop={now.desktop?.info.name ?? "that desktop"} />{own.options?.(now, session)}</> };
    }, []);
    /** One exact file that Git or an answer named, for the very chat it was named in. Closing it leads back to where it was named; any other way out forgets it. */
    const [asked, setAsked] = useState<{ chat: string; file: FileTarget; from: "git" | "map" | "answer" } | null>(null);
    const askedFor = nav.state.chat && nav.state.detail === "files" ? `${nav.state.chat.machine}/${nav.state.chat.id}` : null;
    useEffect(() => { if (asked && asked.chat !== askedFor) setAsked(null); }, [asked, askedFor]);
    const [pulled, setPulled] = useState(false);

    useEffect(() => {
      let timer: ReturnType<typeof setInterval> | undefined, net = "";
      const run = (state: string | null | undefined) => {
        clearInterval(timer);
        // The provider below has told the chats already: its listener is the older one.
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

    if (!prefs || !look) return <View style={{ flex: 1, backgroundColor: theme.c.canvas }} />;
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
    return (
      <SafeAreaProvider>
        <AppearanceProvider value={marks}><TileCtx.Provider value={ProjectMark}>
        <SessionsProvider sessions={sessions}><ButlersProvider butlers={butlers}>
          <ButlerShell controls={controls} nav={nav} theme={theme} fonts={fonts} data={{ ...data, chats: withStars(data.chats, manage.stars) }} prefs={prefs} onPrefs={setPrefs} details={TABS}
            onSearch={found.onSearch} transcripts={found.transcripts} kept={start}
            placeOf={(m, p) => { const c = places.get(m, p); return c && { name: nameOf(c), main: c.main }; }}
            over={<>
              {agent && paired(agent.nodeId) && <AgentPage client={profilesOn(agent.nodeId)} desktop={nameAt(agent.nodeId)} chatId={agent.chatId} start={agent.start} open={agent.on} onClose={() => setAgent({ ...agent, on: false })}
                onNewChat={() => nav.openSheet({ k: "new", machine: agent.nodeId })} onProfiles={() => setProfiles({ nodeId: agent.nodeId, on: true })} />}
              {profiles && paired(profiles.nodeId) && <ProfilesPage client={profilesOn(profiles.nodeId)} desktop={nameAt(profiles.nodeId)} open={profiles.on} onClose={() => setProfiles({ ...profiles, on: false })} />}
              {managing && paired(managing.nodeId) && <ChatSteps key={`${managing.nodeId}/${managing.chatId}`} open manage={manage} {...managing} desktop={nameAt(managing.nodeId)} onClose={() => setManaging(null)} onCopyMove={() => { setCopying(managing); setManaging(null); }} {...steps} />}
              {copying && paired(copying.nodeId) && <CopyMovePage key={`${copying.nodeId}/${copying.chatId}`} open copyMove={copyMove} manage={manage} {...copying} desktop={nameAt(copying.nodeId)}
                onBack={() => { setManaging(copying); setCopying(null); }} onClose={() => setCopying(null)}
                // The chat may be open below, and it isn't read again by itself: Files and Git would go on in its old folder.
                onChanged={() => { sessions.retry(copying.nodeId); steps.onChanged(); }}
                onOpen={(c) => { setCopying(null); nav.openChat({ machine: c.nodeId, id: c.chatId, project: c.project, title: c.title }); }} />}
              {next && paired(next.nodeId) && <NextStepsPage client={suggestionsOn(next.nodeId)} project={next} desktop={nameAt(next.nodeId)} level={levelNow(next.nodeId)} online={data.machines.some((m) => m.id === next.nodeId && m.state === "online")}
                listed={data.projects.some((p) => p.machine === next.nodeId && p.id === next.id)} open={next.on} onClose={() => setNext({ ...next, on: false })}
                onWrite={(r) => {
                  const { nodeId: machine, project } = r.board, no = blocked(r, desktops.data(), levelNow(machine), start);
                  if (no) return no;
                  places.pick(r.checkout);
                  setNext({ ...next, on: false });
                  nav.closeSheets(); nav.openSheet({ k: "new", machine, project, words: r.words });
                  return null;
                }} />}
              {archived && <ArchivedPage open manage={manage} desktops={data.machines.filter((m) => m.state === "online")} start={null} onClose={() => setArchived(false)} {...steps} />}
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
                  <ChatBody nodeId={at.ref.machine} chatId={at.ref.id} machineName={at.machine?.name} extras={extras} lists={{ seen: data.loading ? undefined : data.machines.find((m) => m.id === at.ref.machine) ?? null, listed: data.chats }}
                    onOpenChat={(to) => nav.openChat({ machine: to.nodeId, id: to.chatId, project: to.project, title: to.title || undefined })} />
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
                : <SessionTab at={at} above={<Group><Go first icon="star" label="Manage chat" sub="Star, rename, archive, copy or move" onPress={() => setManaging({ nodeId: at.ref.machine, chatId: at.ref.id })} /></Group>}
                    of={<SessionDetail nodeId={at.ref.machine} chatId={at.ref.id} machineName={at.machine?.name} />} />),
              runOptions: (m, p) => {
                const level = m && desktops.level(m.id);
                return m && p && level ? <WorktreeChoice client={desktops.projects(m.id)} level={level} desktop={m.name} project={p} places={places} /> : null;
              },
              machine: (m) => {
                const link = <DesktopConnection pairing={pairing} nodeId={m.id} name={m.name} shield={shield} onPair={pair} loses={wordsLost(m.id)} />, level = desktops.level(m.id);
                return m.state === "online" && level
                  ? <DesktopPanel client={desktops.projects(m.id)} level={level} desktop={m.name} onChoose={(p) => newIn(m.id, p.key)} onChanged={() => void desktops.refresh()}><InScroller>{link}</InScroller></DesktopPanel>
                  : link;
              },
              pairing: () => <PairDesktop pairing={pairing} shield={shield} onDone={nav.closeSheets} onOpen={connection} />,
              settings: () => <Settings look={look} onLook={setLook} tools={tools?.()}
                archived={data.machines.some((m) => m.state === "online") && <Group><Go first icon="history" label="Archived chats" onPress={() => setArchived(true)} /></Group>}
                profiles={data.machines.some((m) => m.state === "online") && (
                  <>
                    <Label>Agent profiles</Label>
                    <Group>{data.machines.filter((m) => m.state === "online").map((m, i) => {
                      const level = desktops.level(m.id);
                      return <LinkRow key={m.id} first={!i} label={`Profiles on ${m.name}`} sub={level && controlRights(level).profile ? undefined : "To look at: this phone's access doesn't change them"} onPress={() => setProfiles({ nodeId: m.id, on: true })} />;
                    })}</Group>
                  </>
                )}
                desktops={<PairedDesktops pairing={pairing} machines={data.machines} onOpen={connection} onPair={pair} />} />,
            }} />
        </ButlersProvider></SessionsProvider>
        </TileCtx.Provider></AppearanceProvider>
      </SafeAreaProvider>
    );
  };
}
