/** The app put together: the sidebar as home, over the data of the paired desktops, with the chat,
 *  pairing and settings in its slots. One connection, one set of chats and one pairing for all. */
import { addNetworkStateListener, useNetworkState } from "expo-network";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { AppState, useColorScheme, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { createBackgroundClient, type BackgroundClient } from "../../../shared/backgroundControls/index.ts";
import { createButlers } from "../../../shared/butler/index.ts";
import { createComputerLooks } from "../../../shared/computerStatus/index.ts";
import { createDesktopLoads } from "../../../shared/desktopLoad/index.ts";
import { endsAccess } from "../../../shared/deviceRuns/index.ts";
import { createEdits, createFilesClient, type FilesClient, type FileTarget } from "../../../shared/files/index.ts";
import { createGitClient, createGitMemory, type GitClient } from "../../../shared/git/index.ts";
import type { ManagedChat } from "../../../shared/chatManagement/index.ts";
import { createChatAside } from "../chatAside";
import { createPinBoards } from "../../../shared/messagePins/index.ts";
import { controlRights, createMystical, withholdReceived, type Level } from "../../../shared/node/index.ts";
import { createLessons } from "../../../shared/lessons/index.ts";
import { createNoticesBook, type NoticeProblem } from "../../../shared/notices/index.ts";
import { createDocs } from "../../../shared/projectDocs/index.ts";
import { createProfilesClient, openHolds, STARTS_KEY, type ProfilesClient } from "../../../shared/profiles/index.ts";
import { pinWorktrees } from "../../../shared/projects/index.ts";
import { createSettingsBook } from "../../../shared/settings/index.ts";
import { createTerminalsClient, type TerminalsClient } from "../../../shared/terminals/index.ts";
import { afterPick, toEffects, type Effects } from "../../../shared/themeEffects/index.ts";
import { themeOf } from "../../../shared/themes";
import build from "../../app.json";
import { AppChecksPage, createAppChecks, phoneNet } from "../appChecks";
import { BackgroundControls, ManageHere } from "../backgroundControls";
import { createComposerSuggestions } from "../composerSuggestions";
import { chatExtras, createPhoneControls, queueTargetFrom, useTranscripts } from "../controls";
import { createReports, recordDetail, type RenderText } from "../chatReports";
import { createButlerSetups, NewButlerButton } from "../butlerSetup";
import { BUTLER_TAB, ButlersProvider, sidebarPins } from "../butler";
import { createDesktops } from "../data/desktops";
import { keepIn } from "../data/keep";
import { quietLink, ruleless } from "../data/quiet";
import { sharesLink } from "../data/shares";
import { createFileReferences } from "../fileReferences";
import { EventRowView, type EventRowViewProps } from "../eventRows";
import { NoticesBell, NoticesSheet } from "../notices";
import { usePinsAway } from "../messagePins";
import { createPairing, DesktopConnection, InScroller, PairDesktop, PairedDesktops } from "../pairing";
import { Body } from "../pairing/bits";
import type { Parts } from "../parts";
import { AutoCompactPage, createAutoCompact } from "../autoCompact";
import { AgentPage, LinkRow, ProfilesPage } from "../profiles";
import { createGitLevels, GitLevelPage, type GitTarget } from "../gitLevels";
import { createLimits, LimitPage } from "../limitRecovery";
import { MarkdownText } from "../projectDocs";
import { DesktopPanel, nameOf, WorktreeChoice } from "../projects";
import { ReleaseNotesPage, useReleaseNotes } from "../releaseNotes";
import { blocksOf } from "../../../shared/sessions/index.ts";
import type { Snapshot } from "../../../shared/sessions/index.ts";
import { createDesk, createTeamClient, type Ask, type TeamClient } from "../../../shared/team/index.ts";
import { ChatBody, Markdown, SessionsProvider, useChatSession, type ChatExtras } from "../sessions";
import { CopyMovePage, createCopyMove } from "../chatCopyMove";
import { ArchivedPage, ChatSteps, createManagement, Go, withStars } from "../chatManagement";
import { DETAIL_TABS, Group, HOME, Label, toPrefs, useSidebarNav, type KeptStart, type NavState, type SidebarPrefs } from "../sidebar";
import { AgentPanels, RoleRow, ToolsRow, useAgentPanels } from "./Agents";
import { ButlerTab, readBoard } from "./Butler";
import { ButlerLine, ButlerShell, DocsTab, FoundMessage, Hosted, ProjectTab, SentLine, SessionTab, WithReports, WorktreeNote } from "./Chat";
import { createAutos } from "./autos";
import { AutomationsTab } from "./Autos";
import { createFlows } from "./flowHub";
import { FlowsTab, StartNote } from "./Flows";
import { createLatch } from "./latch";
import { LessonsTab } from "./Lessons";
import { JobsSheet, JobsWays, TasksTab } from "./Rivendell";
import { createRivendell } from "./rivendell";
import { confirmStart } from "./confirm";
import { followAccess, whileLetIn } from "./figures";
import { QueueOf, WithLimit } from "./Limits";
import { WithNamedFiles } from "./Named";
import { ComputerTab, DevServerLine, DevServersTab, MachineLoad, TerminalsTab } from "./Panels";
import { UsageTab } from "./UsageTab";
import { createUsageBook } from "../usage";
import { accessAt, type AccessNow } from "./latest";
import { DetailWithPins, Suggestions, WithAside, WithPins } from "./ChatTools";
import { createTeamShares, ReviewShareRow, TeamSharesPage, TeamSharesRow, type OwnChat } from "../teamShares";
import { anyHold, folderCheck, pressStop } from "./team";
import { TeamTab } from "./TeamTab";
import { FilesTab, GitTab } from "./Work";
import { useFonts } from "./fonts";
import { toLook, worn, type LookPrefs } from "./look";
import { SettingsHub, type SettingsStart } from "../settings";
import { createAgentTools } from "../tools";
import { createProvidersBook } from "../../../shared/providers/index.ts";
import { EffectsGroup, EffectsLayer, ThemeEffects } from "../themeEffects";
import { shield } from "./shield";
import { shutOut } from "./work";
import { watchStanding } from "./standing";
import { createWaits, keepArrivals } from "./waits";

/** How often the lists are read while the app is in front. */
const EVERY_MS = 10_000;
const DOCS_TAB = "docs", TASKS_TAB = "rivendell", TEAM_TAB = "team";
/** The right panel's tabs that are built. */
const TABS = [...DETAIL_TABS.filter((t) => ["session", "files", "terminals", "git", "project", "flows", TASKS_TAB, DOCS_TAB, "lessons", "devServers", "computer", "automations", "usage"].includes(t.key)), { key: TEAM_TAB, icon: "puzzle" as const, label: "Agents" }];

/** A report's text, by the docs' own reader. Nothing in it can be pressed. */
const drawText: RenderText = (text) => <MarkdownText text={text} />;
/** Made once: a new one would draw every row again. The row is #89's own; the button goes under it. */
const EVENTS: NonNullable<ChatExtras["events"]> = {
  detail: recordDetail,
  slots: { background: ({ row, event, open, onOpen }) => <><EventRowView row={row} open={open} onOpen={onOpen} /><ManageHere row={row} event={event} /></> } satisfies EventRowViewProps["slots"],
};

/** `useChatSession` shares the chat's one session: nothing is read twice. */
function WithBackground({ client, desktop, chatId, children }: { client: BackgroundClient; desktop: string; chatId: string; children: ReactNode }) {
  const now = useChatSession(client.nodeId, chatId), s = now.session ? now.now : null;
  return <BackgroundControls client={client} desktop={desktop} chatId={chatId} project={s?.project ?? null} may={s?.access === "drive"} news={s ? `${s.turn.id}/${s.turn.state}/${s.turn.lingering}` : ""}>{children}</BackgroundControls>;
}

export function createApp({ node, streams, storage, picker, tools, unreleased }: Parts) {
  // One wrapped connection under everything: nothing below keeps `node.link` itself, or a prompt
  // could leave without its chat's folder being looked at.
  // `checks` listens right on the native link, so a request the app itself refuses isn't news of a desktop.
  const checks = createAppChecks();
  const quiet = quietLink(checks.watch(node.link), !!unreleased), placed = withholdReceived(quiet), pins = pinWorktrees(placed, storage), link = ruleless(pins.link), base = createMystical({ link, pairing: node.pairing });
  /** For the pages that review a profile, and nothing else: its answers have the deny rules in them. */
  const whole = createMystical({ link: pins.link, pairing: node.pairing });
  const holds = openHolds({ storage, machines: async () => (await base.machines()).map((m) => m.id) });
  /** Flows and offered reviews whose answer never came: their chats stay held over a restart. */
  const starts = openHolds({ storage, machines: async () => (await base.machines()).map((m) => m.id), key: STARTS_KEY });
  const reports = createReports({ link }), reviews = new Map<string, ProfilesClient>();
  const controls = createPhoneControls({ app: base, picker, holds, starts, queueTarget: queueTargetFrom(pins), stopRoute: (id, chatId) => teamOn(id).stopRoute({ chatId }), lists: placed.rows, seen: (id, chat) => desktops.sessions.seen(id, chat), chatThere: (id, chat) => profilesOn(id).chat(chat) });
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
      deviceId: async () => (await app.device()).deviceId, folder: pins.mayQueue, held: controls.unsettled, store: storage,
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
  /** Flows, reviews, goals and work lists. Prompts leave through `controls.begin`, and nothing that a desktop starts for them passes its holds. */
  const flows = createFlows({ link, over: (l, id) => createMystical({ link: l, pairing: node.pairing }).desktop(id), contact: desktops.contact, pins, begin: controls.begin, starting: controls.starting, blocked: controls.blocked, staged: (n, c) => controls.trays.of(n, c).get().files.length });
  /** Where a chat's lessons are, for a press. The lessons themselves are never asked for. */
  const lessons = createLessons(link), learnLatch = createLatch(desktops.contact);
  /** A desktop's Rivendell jobs, read only while their sheet is open, and a project's tasks, read only for a press. Both shut as soon as anything here hears that this phone may see less there. */
  const rivendell = createRivendell({ link, over: (l, id) => createMystical({ link: l, pairing: node.pairing }).desktop(id), contact: desktops.contact, onLost: () => void desktops.refresh() });
  /** Each desktop's bell, as it was last read. In memory, and the only thing here that reads or marks notices. */
  const notices = createNoticesBook(link);
  /** Why this phone may not see that desktop's bell, by what anything here last heard of it. Silence after a refusal doesn't lift it. */
  const barred: (id: string) => NoticeProblem | null = access.barred;
  /** Words to agents and what was sent to them without an answer yet, in memory. One for the app; the clients are one for each desktop. */
  const teamDesk = createDesk(), teams = new Map<string, TeamClient>(), teamAges = new Map<string, number>();
  /** Everything that holds a prompt of a chat, or of all of that desktop, holds what makes its agents work: a change of agent, and a flow or review whose start had no answer yet. */
  const teamHold = anyHold(controls.blocked, (nodeId) => controls.blocked(nodeId));
  const teamOn = (id: string): TeamClient => {
    let c = teams.get(id);
    // The link with the rules in it: the client keeps only the tools' names.
    if (!c) teams.set(id, c = createTeamClient({ link: pins.link, desktop: app.desktop(id), guard: teamHold, folder: folderCheck(pins, id), carry: (chatIds, act) => controls.carrying(id, chatIds, act) }));
    return c;
  };
  /** Nothing prepared before this leaves any more, and a page made of it is another one. */
  const endTeam = (id: string) => { teams.get(id)?.end(); teams.delete(id); teamAges.set(id, (teamAges.get(id) ?? 0) + 1); };
  /** The chat whose Agents tab the words in `teamDesk` were typed in. */
  let teamAt: { machine: string; id: string } | null = null;
  /** What teammates sent, read on a press and never sent from here. Its own narrow link: everything else is kept from a teammate's words. */
  const shares = createTeamShares({ link: sharesLink(quiet, link) });
  /** Words that are nowhere but in this phone's memory. */
  const wordsLost = (id: string): string | null => [
    desktops.data().projects.some((p) => p.machine === id && edits.unsaved(id, p.id).length) && "Changes to files that you haven't saved there are lost.",
    autos.desk.drafts(id).length && "Automations you were writing for it are lost.",
    flows.desk.count(id) && "What you were writing for its flows and lists is lost, and so is what was sent there and not answered yet.",
    teamDesk.count(id) > 0 && "Messages to its agents that you haven't sent, or that had no answer yet, are lost.",
  ].filter(Boolean).join(" ") || null;
  /** What a login's change, or an answer to a limit, that isn't settled holds elsewhere. */
  const arrivals = keepArrivals(holds), waits = createWaits({ held: controls.unsettled, blocked: controls.blocked, act: (id) => providers.act(id), arriving: arrivals.may, answering: (n, c) => limits.at(n).pending(c) });
  /** Making Butlers, and ordinary chats of them again. It asks and changes through the same guarded link. */
  const setups = createButlerSetups({ app, link, sessions, files: (n, c) => controls.trays.of(n, c).get(), blocked: waits.role,
    born: (n, chat, askedAt) => { controls.born(n, chat, askedAt); return sessions.remember(n, chat); } });
  /** Commands, paths and names for the message being typed. It keeps nothing, and asks only on a press. */
  const suggestions = createComposerSuggestions({ link });
  /** Pinned messages. Without their words, in memory, and only of chats that are open. */
  const marks = createPinBoards({ link, desktop: (id) => app.desktop(id) });
  /** One passage of an answer, explained or translated by its desktop. Nothing of it is kept past its page. */
  const aside = createChatAside({ link, blocksOf });
  /** What was read before a desktop took access away, lowered it or stopped being the paired one counts for nothing. */
  const reach = new Map<string, AccessNow>(), endTools = (id: string, may: AccessNow) => { aside.forget(id); suggestions.forget(id); endTeam(id); teamDesk.leave(id); if (may === "ended") marks.suspend(id); };
  const levels = new Map<string, Level | null>();
  desktops.subscribe(() => {
    for (const { id } of desktops.data().machines) { const now = desktops.level(id); if (levels.get(id) !== now) { levels.set(id, now); docs.saw(id, now); setups.saw(id, now); }
      const may = accessAt(desktops, id);
      if (reach.get(id) !== may) { reach.set(id, may); endTools(id, may); }
      autos.saw(id);
      flows.saw(id);
      rivendell.saw(id);
      // Here every look is a press already, so a desktop that is back needs no other one.
      learnLatch.saw(id);
      if (learnLatch.state(id) === "shut") lessons.forget(id); else learnLatch.enter(id);
      const bar = barred(id);
      if (bar) notices.shut(id, bar);
      // Off its list, or lowered: words about its files go. Another machine at its address only hides them (work.ts).
      const { problem } = desktops.contact(id);
      if (now === "run" || (problem && endsAccess(problem) && desktops.data().machines.find((m) => m.id === id)?.state === "removed")) { edits.forget(id); gitMemory.dropAccess(id); }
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
  /** Servers, skills and rules. It keeps one time for each desktop on the phone: until when a change without an answer may still arrive. */
  const agentTools = createAgentTools({ link, desktop: (id) => app.desktop(id), storage });
  /** Each desktop's accounts, in memory only. They are read once a person agreed, and what they have left isn't here. Only that a change may still arrive is stored. */
  const providers = createProvidersBook(link, undefined, arrivals);
  watchStanding(desktops, (id, problem) => { settings.deny(id, problem); gitLevels.deny(id, problem); agentTools.deny(id, problem); providers.deny(id, problem); setups.deny(id, problem); });
  /** What each desktop said of its usage, in memory. Its providers are asked only from a tap on the button that says so. */
  const usage = createUsageBook(whileLetIn(link, (id) => access.locked(id)));
  const shareGate = (id: string) => { const may = accessAt(desktops, id); return may === "unknown" ? null : may; };
  desktops.subscribe(() => shares.sync(desktops.data().machines, shareGate));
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
  const limits = createLimits({ link, locked: access.locked, barred: access.barred, folder: pins.mayRun, held: waits.limit, store: storage });
  const fresh = (id: string | null) => {
    if (id === null) notices.forgetAll(); else notices.forget(id);
    setups.clear(id);
    placed.forget(id);
    checks.clear(id);
    computers.forget(id);
    loads.forget(id);
    compact.clear(id);
    if (id === null) usage.forgetAll(); else usage.forget(id);
    lessons.forget(id);
    copyMove.clear(id);
    reports.forget(id);
    refs.forget(id);
    if (id === null) settings.forgetAll(); else settings.forget(id);
    gitLevels.clear(id);
    aside.forget(id);
    suggestions.forget(id);
    marks.forget(id);
    agentTools.clear(id);
    if (id === null) providers.forgetAll(); else providers.forget(id);
    void manage.clear(id);
    for (const x of id === null ? desktops.data().machines.map((m) => m.id) : [id]) { controls.clear(x); reviews.delete(x); butlers.forget(x); docs.forget(x); autos.forget(x); flows.forget(x); rivendell.forget(x); learnLatch.forget(x); levels.delete(x); reach.delete(x); edits.forget(x); void gitMemory.forget(x); works.delete(x); terminals.delete(x); commands.get(x)?.forget(); commands.delete(x); limits.forget(x); endTeam(x); teamDesk.forget(x); shares.allow(x, null); void pins.forget(x); }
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

  /** That chat's Rivendell tab is what a person looks at, at this very moment: asked again after every wait. */
  const tasksHere = (machine: string, id: string): boolean => last.chat?.machine === machine && last.chat.id === id && last.detail === TASKS_TAB && !last.sheets.length && AppState.currentState === "active";

  return function App() {
    const [prefs, setPrefs] = useKept<SidebarPrefs>("sidebar", toPrefs), [look, setLook] = useKept<LookPrefs>("look", toLook), [effects, setEffects] = useKept<Effects>("effects", toEffects);
    const light = useColorScheme() === "light", theme = worn(look ?? toLook(null), light);
    const fonts = useFonts(theme), nav = useSidebarNav(last, (now) => { last = now; });
    const data = useSyncExternalStore(desktops.subscribe, desktops.data);
    useSyncExternalStore(places.subscribe, () => picks);
    usePinsAway(marks);
    const found = useTranscripts(controls, data), notes = useReleaseNotes(data.machines);
    // A review is one chat's or one desktop's; `on` false keeps it while it slides away.
    const [agent, setAgent] = useState<{ nodeId: string; chatId: string; start: { id: string | null } | null; on: boolean } | null>(null);
    const [profiles, setProfiles] = useState<{ nodeId: string; on: boolean } | null>(null);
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
    const [sharing, setSharing] = useState<{ nodeId: string; review: OwnChat | null; on: boolean } | null>(null);
    // As the pages above: a desktop that is paired again opens none by itself.
    useEffect(() => { if (sharing && !data.loading && !data.machines.some((m) => m.id === sharing.nodeId)) setSharing(null); }, [sharing, data]);
    const panels = useAgentPanels(data.machines);
    useSyncExternalStore(manage.stars.subscribe, manage.stars.version);
    const [checking, setChecking] = useState(false), net = phoneNet(useNetworkState());
    const lets = (id: string) => { const { problem } = desktops.contact(id); return !problem || !endsAccess(problem); };
    /** Full access by the lists, and nothing heard since that ends it: silence after a refusal doesn't bring it back. */
    const full = (id: string) => desktops.level(id) === "admin" && !access.barred(id);
    const nameAt = (id: string) => data.machines.find((m) => m.id === id)?.name ?? "That desktop";
    /** A Stop that is looked at first: its review opens in the Agents tab of that very chat, if that is still the one that is open. */
    const [stopping, setStopping] = useState<{ chat: string; ask: Ask } | null>(null), begun = useCallback(() => setStopping(null), []);
    const extras = useMemo<ChatExtras & { review: (now: Snapshot, job: string) => void }>(() => {
      const helper = (now: Snapshot) => (now.chat?.origin === "helper" ? now.title || "This helper" : null);
      const review = (now: Snapshot) => (ask: Ask) => { const open = last.chat; if (open?.machine === now.nodeId && open.id === now.chatId) { nav.openDetail(TEAM_TAB); setStopping({ chat: `${now.nodeId}/${now.chatId}`, ask }); } };
      const queued = (now: Snapshot, job: string) => review(now)({ do: "stop", who: { id: now.chatId, name: helper(now) ?? "main" }, job });
      const own = chatExtras(controls, { onReviewStop: queued, onReviewAgent: ({ nodeId, chatId, to }) => setAgent({ nodeId, chatId, start: to === undefined ? null : { id: to }, on: true }) });
      return { ...own, review: queued, stop: async (now, plain) => { if (now.turn.id) await pressStop(teamOn(now.nodeId), { chatId: now.chatId, job: now.turn.id, helper: helper(now) }, plain, review(now)); }, events: EVENTS, above: (now) => <SentLine controls={controls} now={now} desktop={now.desktop?.info.name ?? "that desktop"} />,
        hosted: (now) => <Hosted desktops={desktops} lists={placed.rows} now={now} />, options: (now, session) => <><StartNote controls={controls} nodeId={now.nodeId} chatId={now.chatId} /><WorktreeNote pins={pins} now={now} desktop={now.desktop?.info.name ?? "that desktop"} />{own.options?.(now, session)}</>,
        suggest: (now, session, box) => <Suggestions key={`${now.nodeId}/${now.chatId}`} engine={suggestions} desktops={desktops} now={now} session={session} box={box} /> };
    }, []);
    /** One exact file that Git or an answer named, for the very chat it was named in. Closing it leads back to where it was named; any other way out forgets it. */
    const [asked, setAsked] = useState<{ chat: string; file: FileTarget; from: "git" | "answer" } | null>(null);
    const askedFor = nav.state.chat && nav.state.detail === "files" ? `${nav.state.chat.machine}/${nav.state.chat.id}` : null;
    useEffect(() => { if (asked && asked.chat !== askedFor) setAsked(null); }, [asked, askedFor]);
    const teamFor = nav.state.chat && nav.state.detail === TEAM_TAB ? `${nav.state.chat.machine}/${nav.state.chat.id}` : null;
    useEffect(() => { if (stopping && stopping.chat !== teamFor) setStopping(null); }, [stopping, teamFor]);
    // Words to one chat's agents go when you leave it. Kept out here, so a screen that is built anew loses nothing.
    const openAt = nav.state.chat;
    useEffect(() => {
      if (teamAt && (teamAt.machine !== openAt?.machine || teamAt.id !== openAt.id)) teamDesk.leave(teamAt.machine);
      teamAt = openAt && { machine: openAt.machine, id: openAt.id };
    }, [openAt?.machine, openAt?.id]); // eslint-disable-line react-hooks/exhaustive-deps
    const [pulled, setPulled] = useState(false);

    useEffect(() => {
      let timer: ReturnType<typeof setInterval> | undefined, net = "";
      const run = (state: string | null | undefined) => {
        clearInterval(timer);
        // The provider below has told the chats already: its listener is the older one.
        if (state === "background") notices.rest();
        if (state === "background") lessons.suspend();
        if (state === "background") rivendell.tasks.book.suspend();
        if (state === "background") checks.cut();
        if (state === "background") void node.disconnect?.().catch(() => {});
        if (state !== "active") return;
        void desktops.refresh();
        timer = setInterval(() => void desktops.refresh(), EVERY_MS);
      };
      run(AppState.currentState);
      const sub = AppState.addEventListener("change", run);
      const way = addNetworkStateListener(({ type, isConnected }) => {
        const now = `${type}/${isConnected}`, moved = net !== "" && net !== now;
        net = now;
        if (moved && AppState.currentState === "active") void reconnect();
      });
      return () => { clearInterval(timer); sub.remove(); way.remove(); };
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
    const pair = () => nav.openSheet({ k: "pairing" }), connection = (id: string) => nav.openSheet({ k: "machine", id });
    const family = themeOf(look.theme).family, top = nav.state.sheets.at(-1)?.k;
    /** AURORA comes with its effects; another of its colours keeps the switches as they are. */
    const wear = (l: LookPrefs) => {
      const next = afterPick(effects, family, themeOf(l.theme).family);
      if (next !== effects) setEffects(next);
      setLook(l);
    };
    /** Codes, keys, access, reviews and rules are read without anything over them. */
    const plain = vault === "broken" || top === "pairing" || top === "machine" || !!agent?.on || !!profiles?.on || !!managing || !!copying || archived || !!git || notes.on || checking || !!compacts || !!limit || !!sharing?.on || panels.on || top === "notifications";
    return (
      <SafeAreaProvider>
        <SessionsProvider sessions={sessions}><ButlersProvider butlers={butlers}>
          <ThemeEffects theme={theme} effects={effects} plain={plain} covered={!!top}>
          <ButlerShell controls={controls} nav={nav} theme={theme} fonts={fonts} data={{ ...data, chats: withStars(data.chats, manage.stars) }} prefs={prefs} onPrefs={setPrefs} details={TABS}
            onSearch={found.onSearch} transcripts={found.transcripts} kept={start}
            placeOf={(m, p) => { const c = places.get(m, p); return c && { name: nameOf(c), main: c.main }; }}
            over={<>
              <EffectsLayer />
              {agent && paired(agent.nodeId) && <AgentPage client={profilesOn(agent.nodeId)} desktop={nameAt(agent.nodeId)} chatId={agent.chatId} start={agent.start} open={agent.on} onClose={() => { setAgent({ ...agent, on: false }); setLimitSeq((n) => n + 1); }}
                onNewChat={() => nav.openSheet({ k: "new", machine: agent.nodeId })} onProfiles={() => setProfiles({ nodeId: agent.nodeId, on: true })} />}
              {profiles && paired(profiles.nodeId) && <ProfilesPage client={profilesOn(profiles.nodeId)} desktop={nameAt(profiles.nodeId)} open={profiles.on} onClose={() => setProfiles({ ...profiles, on: false })} />}
              {managing && paired(managing.nodeId) && <ChatSteps key={`${managing.nodeId}/${managing.chatId}`} open manage={manage} {...managing} desktop={nameAt(managing.nodeId)} onClose={() => setManaging(null)} onCopyMove={() => { setCopying(managing); setManaging(null); }} {...steps} />}
              {copying && paired(copying.nodeId) && <CopyMovePage key={`${copying.nodeId}/${copying.chatId}`} open copyMove={copyMove} manage={manage} {...copying} desktop={nameAt(copying.nodeId)}
                onBack={() => { setManaging(copying); setCopying(null); }} onClose={() => setCopying(null)}
                // The chat may be open below, and it isn't read again by itself: Files and Git would go on in its old folder.
                onChanged={() => { sessions.retry(copying.nodeId); steps.onChanged(); }}
                onOpen={(c) => { setCopying(null); nav.openChat({ machine: c.nodeId, id: c.chatId, project: c.project, title: c.title }); }} />}
              <AppChecksPage checks={checks} machines={data.machines} loading={data.loading} vault={vault} desktop={app.desktop} net={net} version={build.expo.version} open={checking}
                onClose={() => setChecking(false)} onConnection={(id) => { setChecking(false); connection(id); }} />
              {git && paired(git.nodeId) && <GitLevelPage key={git.nodeId} levels={gitLevels} {...git} desktop={nameAt(git.nodeId)} onClose={() => setGit(null)}
                onDesktopLevel={(id) => { setGit(null); settingsAt(id, "git"); }} />}
              {notes.machine && <ReleaseNotesPage link={link} machine={notes.machine} level={desktops.level(notes.machine.id)} open={notes.on} onClose={notes.close} />}
              {compacts && paired(compacts.nodeId) && <AutoCompactPage compact={compact} {...compacts} desktop={nameAt(compacts.nodeId)} barred={access.barred(compacts.nodeId)} onClose={() => setCompacts(null)} />}
              {limit && isOpen(limit) && paired(limit.nodeId) && <LimitPage limits={limits} {...limit} desktop={nameAt(limit.nodeId)} barred={access.locked(limit.nodeId)} onClose={() => setLimit(null)}
                links={{ onReviewLogin: (c) => setAgent({ ...c, start: null, on: true }), onQueue: setQueueOf, onUsage: () => nav.openDetail("usage"),
                  ...(full(limit.nodeId) ? { onProviders: (id: string) => panels.open({ k: "providers", nodeId: id }), onWaits: () => nav.openDetail("automations") } : {}) }} />}
              {queueOf && isOpen(queueOf) && paired(queueOf.nodeId) && <QueueOf controls={controls} {...queueOf} desktop={nameAt(queueOf.nodeId)} onClose={closeQueue}
                onReviewStop={(now, job) => { setQueueOf(null); setLimit(null); extras.review(now, job); }} />}
              {sharing && paired(sharing.nodeId) && <TeamSharesPage key={sharing.nodeId} shares={shares} nodeId={sharing.nodeId} desktop={nameAt(sharing.nodeId)} open={sharing.on} review={sharing.review} onClose={() => setSharing({ ...sharing, on: false })} />}
              <AgentPanels panels={panels} tools={agentTools} providers={providers} setups={setups} machines={data.machines} nameAt={nameAt} onProfiles={(id) => setProfiles({ nodeId: id, on: true })}
                usageAt={nav.state.chat?.machine ?? null} onUsage={(id) => { if (last.chat?.machine === id) { nav.closeSheets(); nav.openDetail("usage"); } }}
                onLogins={(id) => { if (last.chat?.machine === id) setLimitSeq((n) => n + 1); }}
                onMade={(m) => { nav.closeSheets(); nav.openChat({ machine: m.nodeId, id: m.chatId, project: m.project, title: m.title }); }} onLists={() => void desktops.refresh()}
                onRole={(c) => { sessions.retry(c.nodeId); void desktops.refresh(); if (paired(c.nodeId) && !access.locked(c.nodeId)) void readBoard(butlers, c); }} />
              {archived && <ArchivedPage open manage={manage} desktops={data.machines.filter((m) => m.state === "online")} start={null} onClose={() => setArchived(false)} {...steps} />}
            </>}
            onStart={(q) => desktops.start(q, confirmStart)} onRetry={desktops.retry}
            refreshing={pulled} onRefresh={() => { setPulled(true); void desktops.refresh().finally(() => setPulled(false)); }}
            slots={{
              chat: (at) => (
                <WithBackground key={`${at.ref.machine}/${at.ref.id}`} client={commandsOn(at.ref.machine)} desktop={nameAt(at.ref.machine)} chatId={at.ref.id}>
                  <ButlerLine controls={controls} at={at} onOpenBoard={() => nav.openDetail(BUTLER_TAB.key)} onOpenChat={nav.openChat} />
                  <WithNamedFiles refs={refs} at={at} desktop={nameAt(at.ref.machine)} lets={lets(at.ref.machine)} onBrowse={() => { setAsked(null); nav.openDetail("files"); }}
                    onOpen={(file) => { setAsked({ chat: `${at.ref.machine}/${at.ref.id}`, file, from: "answer" }); nav.openDetail("files"); }}
                    onTakenBack={() => setAsked((a) => (a?.from === "answer" && a.chat === `${at.ref.machine}/${at.ref.id}` ? null : a))}>
                  <WithReports reports={reports} at={at} desktop={nameAt(at.ref.machine)} renderText={drawText}>
                  <WithLimit limits={limits} desktops={desktops} access={access} at={at} desktop={nameAt(at.ref.machine)} paging={limit?.nodeId === at.ref.machine && limit.chatId === at.ref.id} seq={limitSeq}
                    onOpen={() => openLimit(at.ref.machine, at.ref.id)} extras={extras}>{(extras) => (
                  <WithPins boards={marks} desktops={desktops} at={at} desktop={nameAt(at.ref.machine)}>
                  <WithAside aside={aside} desktops={desktops} at={at} desktop={nameAt(at.ref.machine)}>
                  <ChatBody nodeId={at.ref.machine} chatId={at.ref.id} machineName={at.machine?.name} extras={extras} lists={{ seen: data.loading ? undefined : data.machines.find((m) => m.id === at.ref.machine) ?? null, listed: data.chats }}
                    onOpenChat={(to) => nav.openChat({ machine: to.nodeId, id: to.chatId, project: to.project, title: to.title || undefined })} />
                  </WithAside>
                  </WithPins>
                  )}</WithLimit>
                  </WithReports>
                  </WithNamedFiles>
                  <FoundMessage controls={controls} at={at} desktop={nameAt(at.ref.machine)} />
                </WithBackground>
              ),
              detail: (tab, at) => (tab === BUTLER_TAB.key
                ? <ButlerTab may={full(at.ref.machine)} onRole={(c, to) => panels.open({ k: "role", ...c, to })} nodeId={at.ref.machine} chatId={at.ref.id} machineName={at.machine?.name} onOpenChat={nav.openChat} markdown={(text) => <Markdown text={text} />} />
                : tab === DOCS_TAB
                ? <DocsTab on={nav.state.detail === DOCS_TAB && !nav.state.sheets.length} at={at} book={docs} trays={controls.trays} onDrafted={nav.back} />
                : tab === TASKS_TAB
                ? <TasksTab on={nav.state.detail === TASKS_TAB && !nav.state.sheets.length} at={at} rivendell={rivendell} controls={controls} here={() => tasksHere(at.ref.machine, at.ref.id)}
                    onDrafted={() => { if (tasksHere(at.ref.machine, at.ref.id)) nav.back(); }}
                    onOpenChat={(chatId, nodeId) => { if (nodeId === at.ref.machine && tasksHere(nodeId, at.ref.id) && rivendell.tasks.state(nodeId) === "open") nav.openChat({ machine: nodeId, id: chatId }); }} />
                : tab === TEAM_TAB
                ? <TeamTab key={`${at.ref.machine}/${at.ref.id}/${teamAges.get(at.ref.machine) ?? 0}`} on={nav.state.detail === TEAM_TAB && !nav.state.sheets.length} at={at} desktops={desktops} client={teamOn(at.ref.machine)} desk={teamDesk} begin={stopping?.chat === `${at.ref.machine}/${at.ref.id}` ? stopping.ask : null} onBegun={begun}
                    onOpenChat={(id) => (id === at.ref.id ? nav.back() : nav.openChat({ machine: at.ref.machine, id, project: at.project?.id }))} />
                : tab === "files"
                ? <FilesTab at={at} desktops={desktops} controls={controls} client={worksOn(at.ref.machine).files} edits={edits} asked={asked?.chat === `${at.ref.machine}/${at.ref.id}` ? asked.file : null}
                    onAskedGone={(file) => setAsked((a) => (a?.file === file ? null : a))}
                    onAskedClosed={() => { setAsked(null); if (asked?.from === "git") nav.openDetail("git"); else nav.back(); }} />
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
                : tab === "flows"
                ? <FlowsTab at={at} flows={flows} onOpenChat={nav.openChat} />
                : tab === "lessons"
                ? <LessonsTab at={at} book={lessons} latch={learnLatch} level={desktops.level(at.ref.machine)} />
                : tab === "project"
                ? <ProjectTab at={at} client={desktops.projects(at.ref.machine)} level={desktops.level(at.ref.machine)} pins={pins}
                    workspace={at.machine?.workspaces.find((w) => w.id === at.project?.workspace)?.name} onNewChat={(c) => { places.pick(c); newIn(c.nodeId, c.project); }} />
                : tab === "usage"
                ? <UsageTab at={at} book={usage} access={access} level={desktops.level(at.ref.machine)} names={Object.fromEntries(data.projects.filter((p) => p.machine === at.ref.machine).map((p) => [p.id, p.name]))} onLimit={() => openLimit(at.ref.machine, at.ref.id)}
                    {...(full(at.ref.machine) ? { onProviders: () => panels.open({ k: "providers", nodeId: at.ref.machine }) } : {})} />
                : <SessionTab at={at} above={(chat) => <View style={{ gap: 10 }}><Group><Go first icon="star" label="Manage chat" sub="Star, rename, archive, copy or move" onPress={() => setManaging({ nodeId: at.ref.machine, chatId: at.ref.id })} />
                      <Go icon="git-branch" label="May agents commit and push?" sub="Git access of this chat, its project and this desktop" onPress={() => setGit({ nodeId: at.ref.machine, target: { scope: "chat", chatId: at.ref.id } })} />
                      <Go icon="gauge" label="When does this chat compact?" sub="The point where it sums itself up to make room" onPress={() => setCompacts({ nodeId: at.ref.machine, chatId: at.ref.id })} />
                      <Go icon="history" label="What happens at a usage limit?" sub="What its desktop does by itself, and what you can answer" onPress={() => openLimit(at.ref.machine, at.ref.id)} />
                      <DevServerLine at={at} onPress={() => nav.openDetail("devServers")} />
                      {full(at.ref.machine) && <ToolsRow at={at} controls={controls} onOpen={panels.open} />}
                      {full(at.ref.machine) && <RoleRow at={at} controls={controls} onOpen={panels.open} />}</Group>
                    <ReviewShareRow chat={chat} onPress={() => setSharing({ nodeId: at.ref.machine, review: { id: at.ref.id, title: chat?.title ?? at.chat?.title ?? "" }, on: true })} /></View>}
                    of={<DetailWithPins boards={marks} desktops={desktops} at={at} desktop={nameAt(at.ref.machine)} onGo={nav.back} />} />),
              runOptions: (m, p) => {
                const level = m && desktops.level(m.id);
                if (!m || !p || !level) return null;
                const picked = places.get(m.id, p.id);
                return (
                  <View style={{ alignItems: "flex-start", gap: 6 }}>
                    <WorktreeChoice client={desktops.projects(m.id)} level={level} desktop={m.name} project={p} places={places} />
                    {!access.locked(m.id) && <NewButlerButton onPress={() => panels.open({ k: "newButler", nodeId: m.id, project: p.id, worktree: picked && !picked.main ? nameOf(picked) : null })} />}
                  </View>
                );
              },
              machine: (m) => {
                const link = <DesktopConnection pairing={pairing} nodeId={m.id} name={m.name} shield={shield} onPair={pair} loses={wordsLost(m.id)} />, level = desktops.level(m.id);
                const load = <MachineLoad checks={checks} loads={loads} machine={m} />;
                return m.state === "online" && level
                  ? <DesktopPanel client={desktops.projects(m.id)} level={level} desktop={m.name} onChoose={(p) => newIn(m.id, p.key)} onChanged={() => void desktops.refresh()}>{load}<InScroller>{link}</InScroller></DesktopPanel>
                  : <Body><InScroller>{link}</InScroller>{load}</Body>;
              },
              bell: (of, open) => <NoticesBell book={notices} of={of.filter((id) => desktops.level(id) === "admin" && !barred(id))} onPress={() => { if (!last.sheets.length) open(); }} />,
              notifications: () => <NoticesSheet book={notices} machines={data.machines} start={nav.state.detail === "automations" ? nav.state.chat?.machine : prefs.machine} barred={barred}
                // Its chat was looked up after the press: by now the sheet may be closed, or the desktop shut.
                onOpenChat={(c) => { if (last.sheets.at(-1)?.k === "notifications" && !barred(c.machine)) nav.openChat(c); }}
                onSettings={(id) => settingsAt(id, "notify")}
                onAttention={() => { nav.closeSheets(); if (nav.state.chat) nav.leave(nav.state.chat.machine); setPrefs({ ...prefs, tab: "attention" }); }} />,
              plugins: (of) => <JobsWays of={of} onOpen={(id) => { rivendell.jobs.enter(id); nav.openSheet({ k: "jobs", id }); }} />,
              jobs: (m) => <JobsSheet key={m.id} machine={m} rivendell={rivendell}
                // Looked up after the press: by now the sheet may be closed, or that desktop shut.
                onOpenChat={(chatId, nodeId) => { const top = last.sheets.at(-1); if (nodeId === m.id && top?.k === "jobs" && top.id === m.id && rivendell.jobs.state(m.id) === "open") nav.openChat({ machine: nodeId, id: chatId }); }} />,
              pairing: () => <PairDesktop pairing={pairing} shield={shield} onDone={nav.closeSheets} onOpen={connection} />,
              settings: () => <SettingsHub look={look} onLook={wear} effects={<EffectsGroup family={family} effects={effects} onEffects={setEffects} />} machines={data.machines} book={settings} tools={tools?.()} start={there} onStarted={() => setThere(null)}
                links={{ connection, profiles: (id) => setProfiles({ nodeId: id, on: true }), more: [
                  { key: "tools", label: "Agent Tools", sub: "Servers, skills, rules", onOpen: (id) => panels.open({ k: "tools", nodeId: id }) },
                  { key: "plugins", label: "Plugins", sub: "Only on the desktop", onOpen: (id) => panels.open({ k: "plugins", nodeId: id }) },
                  { key: "providers", label: "Providers and accounts", sub: "Logins, and turning one off", onOpen: (id) => panels.open({ k: "providers", nodeId: id }) },
                ] }}
                desktops={<>
                  <PairedDesktops pairing={pairing} machines={data.machines} onOpen={connection} onPair={pair} />
                  <View style={{ height: 10 }} />
                  <Group><LinkRow first label="Check the app" sub="Connections, versions, access and what to do" onPress={() => setChecking(true)} /></Group>
                  {data.machines.some((m) => m.state === "online") && <><Label>Chats</Label><Group><Go first icon="history" label="Archived chats" onPress={() => setArchived(true)} /></Group>
                    <Label>Release notes</Label>
                    <Group>{data.machines.filter((m) => m.state === "online").map((m, i) => <LinkRow key={m.id} first={!i} label={`What changed on ${m.name}`} onPress={() => notes.open(m.id)} />)}</Group>
                    <Label>Team shares</Label>
                    <Group>{data.machines.filter((m) => m.state === "online").map((m, i) => <TeamSharesRow key={m.id} first={!i} shares={shares} nodeId={m.id} desktop={m.name} onPress={() => setSharing({ nodeId: m.id, review: null, on: true })} />)}</Group></>}
                </>} />,
            }} />
          </ThemeEffects>
        </ButlersProvider></SessionsProvider>
      </SafeAreaProvider>
    );
  };
}
