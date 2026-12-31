/**
 * DEVELOPMENT ONLY. The app over contract/'s pretend desktops, with switches for what can go
 * wrong. index.ts is the only file that may load this; the real client runs unchanged on top.
 * It proves nothing about TLS, pins or Keystore: that is the native module's part.
 *
 * The pretend desktops forget everything on a reload, so what is kept of their chats lives in
 * memory too; the sidebar and the theme persist, apart from the real app's.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import { pictureClipboard, type PictureBoxProps } from "../../modules/picture-paste/index.ts";
import { useState } from "react";
import { LogBox, View } from "react-native";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS, type DemoName } from "../../../contract/mock/index.ts";
import { addAutomations, demoAutomations } from "../../../contract/automations/mock.ts";
import { CARDS } from "../../../contract/cardDetails/fixtures.ts";
import { COMPACT_CHATS, demoAutoCompact } from "../../../contract/autoCompact/mock.ts";
import { sameFigures } from "../../../contract/autoCompact/withUsage.ts";
import { addCardDetails } from "../../../contract/cardDetails/mock.ts";
import { addBackground, demoBackground } from "../../../contract/backgroundControls/mock.ts";
import { addBrowsers, isStateRead } from "../../../contract/browserView/mock.ts";
import { addAttempts } from "../../../contract/butler/attempts.ts";
import { withButlers } from "../../../contract/butler/index.ts";
import { addButlerSetup } from "../../../contract/butlerSetup/mock.ts";
import { actBetween, BUTLER_CHATS, withButlerActivity } from "../../../contract/butlerActivity/mock.ts";
import { MockSuggestions } from "../../../contract/composerSuggestions/mock.ts";
import { ASIDE, asideChats, MockAside } from "../../../contract/chatAside/mock.ts";
import { demoCopyMove } from "../../../contract/chatCopyMove/mock.ts";
import { demoChatManagement } from "../../../contract/chatManagement/mock.ts";
import { addLimits, LIMIT_CHATS, limitChats, stopLimitChats } from "../../../contract/limitRecovery/mock.ts";
import { addReports } from "../../../contract/chatReports/mock.ts";
import { addDeviceRuns, RUNS } from "../../../contract/deviceRuns/mock.ts";
import { withEvents } from "../../../contract/eventRows/mock.ts";
import { addLessons } from "../../../contract/lessons/mock.ts";
import { addBoards, TASK_DESIGNS, withBoards } from "../../../contract/designBoards/mock.ts";
import { addDesignSystems } from "../../../contract/designSystems/mock.ts";
import { addGallery } from "../../../contract/gallery/mock.ts";
import { samplePng } from "../../../contract/gallery/samples.ts";
import { addHookWarning, hasHookWarning, HOOK_TITLE } from "../../../contract/mock/hookWarning.ts";
import { addReceived, TEAM_CHAT } from "../../../contract/mock/received.ts";
import { addNextSteps, rawStep } from "../../../contract/nextSteps/mock.ts";
import { MockNamedFiles, NAMED, namedChats } from "../../../contract/fileReferences/mock.ts";
import { addViews, withViews } from "../../../contract/views/mock.ts";
import { withEndings } from "../../../contract/turnOutcomes/mock.ts";
import { addNotices } from "../../../contract/notices/mock.ts";
import { addFlows } from "../../../contract/flows/mock.ts";
import { addFiles, demoFiles } from "../../../contract/files/mock.ts";
import { demoGitLevels, GIT_CHATS } from "../../../contract/gitLevels/mock.ts";
import { addGit, demoGit, PROPOSED, repoOf as gitRepoOf } from "../../../contract/git/mock.ts";
import { addComputers } from "../../../contract/computerStatus/mock.ts";
import { addLoads, NO_PSUTIL, SAMPLE } from "../../../contract/desktopLoad/mock.ts";
import { addDictation, MockMic, MockSocket, stateOf } from "../../../contract/dictation/mock.ts";
import { phoneMic, type PhoneMic } from "../../modules/voice-mic/src/index.ts";
import { addWeather, NONE, PARTIAL, SAMPLE as WEATHER } from "../../../contract/desktopWeather/mock.ts";
import { LOUD } from "../../../contract/devServers/mock.ts";
import { addTerminals } from "../../../contract/terminals/mock.ts";
import { addAppearance } from "../../../contract/projectAppearance/mock.ts";
import { addProfiles } from "../../../contract/profiles/mock.ts";
import { addDocs, withDocs } from "../../../contract/projectDocs/mock.ts";
import { addMaps } from "../../../contract/projectMap/world.ts";
import { addProjects, demoProjects, repoOf, treeOf } from "../../../contract/projects/mock.ts";
import { addSendTargets } from "../../../contract/projects/sendMock.ts";
import { addReleaseNotes } from "../../../contract/releaseNotes/mock.ts";
import { addSettings } from "../../../contract/settings/mock.ts";
import { addUsage } from "../../../contract/usage/mock.ts";
import { addRivendellJobs, demoRivendellJobs, JOBS } from "../../../contract/rivendellJobs/mock.ts";
import { addTasks, TASK_BRANCH, TASK_CHATS, withTasks } from "../../../contract/rivendellTasks/mock.ts";
import { addPins, withPins } from "../../../contract/messagePins/mock.ts";
import { addShares } from "../../../contract/teamShares/mock.ts";
import { addTeam, STUDIO } from "../../../contract/team/mock.ts";
import { addProviders } from "../../../contract/providers/mock.ts";
import { addTools, furnish } from "../../../contract/tools/mock.ts";
import type { Level, NodeLink } from "../../../shared/node/index.ts";
import type { KeyValue } from "../../../shared/sessions/index.ts";
import { picker } from "../data/picker";
import type { Parts } from "../parts";
import { useStore } from "../controls";
import { Group, Label, PickRow, Txt, useLook } from "../sidebar";
import { createOwnClipboard } from "./ownClipboard.ts";

LogBox.ignoreAllLogs();      // its banner covers the composer; the lines are still in logcat

const specs = withViews(withPins(withDocs(withEndings(withButlerActivity(withEvents(withBoards(withTasks(demoDesktops())))))))), wake = withButlers(specs);
/** The same chat id on two desktops, as after a copied state folder: they must stay apart. */
const twin = specs.find((d) => d.id === IDS.laptop)!.chats[0]!;
twin.chat.id = IDS.shortChat;
/** As on a real desktop: no mode is stored for a chat that only an editor has run. */
specs.find((d) => d.id === IDS.studio)!.chats.find((c) => c.chat.id === IDS.editorChat)!.chat.permission_mode = null;
/** A chat on a profile, and that profile's twin on another Claude login: the same mode, somebody else's account. */
const studioSpec = specs.find((d) => d.id === IDS.studio)!, careful = studioSpec.profiles!.find((p) => p.id === "p_careful")!;
studioSpec.profiles = [...studioSpec.profiles!, { ...careful, id: "p_second", name: "Careful, second login", account: "2" }];
Object.assign(studioSpec.chats.find((c) => c.chat.id === IDS.shortChat)!.chat, { profile_id: "p_careful", permission_mode: null });
studioSpec.chats.push(...namedChats(Date.now() / 1000), ...limitChats(Date.now() / 1000));
/** Its agent ran the project with a command that has a made-up password in it. */
const loud = studioSpec.chats.find((c) => c.chat.id === NAMED.main)!, { turn_id, at } = loud.events[0]!;
loud.events = [{ type: "tool", id: "loud", name: "mcp__verify__Run", summary: LOUD, turn_id, at, seq: 0 }, { type: "tool_done", id: "loud", stat: "3 lines", turn_id, at, seq: 1 }, ...loud.events.map((e) => ({ ...e, seq: e.seq + 2 }))];
/** Two chats of teammates at Studio, and an ordinary one on Laptop with the id of one of them. */
addReceived(studioSpec);
const laptopSpec = specs.find((d) => d.id === IDS.laptop)!;
laptopSpec.chats.push({ ...twin, chat: { ...twin.chat, id: TEAM_CHAT, title: "Glaze for the kiln door" } });
/** The same answers on two desktops, under one chat id: a passage must reach the one it was picked on. */
for (const s of [studioSpec, laptopSpec]) s.chats.push(...asideChats(Date.now() / 1000));
/** Studio: everything. Laptop: reads all, drives its own. Attic server: a guest there. Old tower isn't paired. */
const world = createMockWorld(specs, { latencyMs: 80 });
for (const name of Object.keys(DEMO_PAIRING) as DemoName[]) {
  const { grant, code } = DEMO_PAIRING[name];
  world.desktop(IDS[name]).openCode(grant, code, true);
  if (name !== "tower") world.pairNow(IDS[name], grant);
}
// Each stands in front of the one before it, so projects come first.
const places = demoProjects(), git = demoGit();
/** Works where Git has changed files. */
const rounding = places[IDS.studio]!.cwd![RUNS.asked] = git[IDS.studio]!["/shop"]!.trees[0]!.path;
places[IDS.studio]!.cwd![LIMIT_CHATS.asks] = places[IDS.studio]!.cwd![NAMED.tree] = "/home/you/work/.worktrees/shop/wt-checkout";
/** The branch of "Bigger baskets" is one of the shop's checkouts, and that chat works in it. */
const basket = treeOf("/shop", TASK_BRANCH), shop = places[IDS.studio]!.repos!["/shop"]!;
shop.trees.push(basket); shop.branches.push(basket.branch);
places[IDS.studio]!.cwd![TASK_CHATS.worktree] = basket.path;
for (const [id, d] of world.desktops) places[id] ??= { repos: Object.fromEntries(d.spec.projects.map((p) => [p, repoOf(p)])) };
const projects = addProjects(world, places), profiles = addProfiles(world), cards = addCardDetails(world), woke = wake(world), butler = woke.studio, background = addBackground(world), looks = addAppearance(world), systems = addDesignSystems(world), boards = addBoards(world), next = addNextSteps(world).get(IDS.studio)!;
for (const t of addTools(world).values()) furnish(t);
addProviders(world);
butler.task(1).designs = TASK_DESIGNS;
/** Studio's reading list gets a turn with one of everything the gallery knows. */
const gallery = addGallery(world).get(IDS.studio)!;
addDocs(world);
addReports(world);
const browsers = addBrowsers(world).get(IDS.studio)!;
const maps = addMaps(world, projects).get(IDS.studio)!;
const kept = addViews(world).get(IDS.studio)!;
demoChatManagement(world);
demoCopyMove(world, projects);
addDeviceRuns(world);
for (const [id, d] of world.desktops) git[id] ??= Object.fromEntries(d.spec.projects.map((p) => [p, gitRepoOf(p)]));
const gits = addGit(world, git), files = addFiles(world, demoFiles({ saves: true })), named = new MockNamedFiles(world.desktop(IDS.studio));
/** Studio's and Laptop's have one id. The folders are those of the projects' mock, so its switches count here too. */
const autos = addAutomations(world, Object.fromEntries(Object.entries(demoAutomations()).map(([id, d]) => [id, { ...d, cwds: {}, trees: {} }])));
const studioAutos = autos.get(IDS.studio)!;
addReleaseNotes(world);
/** After every part that has a board of its own, and before the chats of Git's: its Butler has a task, so it stays one. */
const setup = addButlerSetup(world, { boards: { [IDS.studio]: [woke.studio], [IDS.laptop]: [woke.laptop] } }).get(IDS.studio)!;
/** Studio names the attempt of each task, as a desktop from 8c6129dc on. Laptop is from before that. */
addAttempts(world, IDS.studio);
setup.elevateThere(GIT_CHATS.butler); setup.tasks.set(GIT_CHATS.butler, [{ id: "seeds", seq: 1, state: "running" }]);
setup.rows.set(GIT_CHATS.kimi, { agent: "kimi" });
/** After the automations, whose quiet hours it goes on from. A Butler made by another part is one here too, and Git's own mock answers every read of a level by itself. */
const extras = addSettings(world), levels = demoGitLevels(world, extras).get(IDS.studio)!;
/** Studio has flows, a review, a goal and work lists under way. */
const flows = addFlows(world)(IDS.studio);
/** Last: the automations' and the settings' mocks answer this route too. Its teammate's chat and hosted run are the ones Studio lists already. */
const bell = addNotices(world, undefined, { team: TEAM_CHAT, hosted: RUNS.done }).get(IDS.studio)!;
/** After every other mock that has a chat's brief: theirs stands, and only what lessons need is filled in. */
const lessons = addLessons(world).get(IDS.studio)!;
/** Studio has one of each; Laptop shows only the jobs that have a chat. */
const jobs = addRivendellJobs(world, demoRivendellJobs()).get(IDS.studio)!;
/** What Studio's Rivendell answers about a project's tasks. */
const tasks = addTasks(world).get(IDS.studio)!, shopBoard = tasks.boards["sample/shop"]!;
addPins(world);
/** After projects and files: folders, worktrees and the tree are theirs. */
for (const d of world.desktops.values()) new MockSuggestions(d);
/** After the settings, whose switches it goes by. */
const aside = new MockAside(world.desktop(IDS.studio));
new MockAside(world.desktop(IDS.laptop));
const sharing = addShares(world).get(IDS.studio)!;
/** Last: it keeps what the others say of a chat. */
const team = addTeam(world, { [IDS.studio]: { ...STUDIO, chats: { ...STUDIO.chats, [IDS.longChat]: { ...STUDIO.chats![IDS.longChat], git: undefined } } } });
/** Said by the Git levels' own mock, so a level set in the app is what the team's reviews read too. */
levels.chats.set(IDS.longChat, "off");
/** The mock's own turn of "One file it named", whose row changes without a new event. */
const oneNamed = world.desktop(IDS.studio)["chats"].get("f11e0003".padEnd(32, "c"))!.turns[0]!;
/** One is open at Studio already, in a window there. The first of each desktop has the same id. */
const terms = addTerminals(world), shells = terms.terminals.get(IDS.studio)!;
shells.openThere({ path: "/home/you/work/shop", project: "/shop", branch: "main" }).wire.attached = 1;
const computer = addComputers(world).get(IDS.studio)!, load = addLoads(world).get(IDS.studio)!;
/** What Studio says of its load, one after the other. */
const LOADS = { "an ordinary load": SAMPLE, "a high load": { ...SAMPLE, cpu: 97, mem_pct: 91 }, "0 for its processor": { ...SAMPLE, cpu: 0 }, "no memory": { ...SAMPLE, mem_total: 0, mem_pct: 0 }, "that it can't measure": NO_PSUTIL, "something unreadable": { available: "?" } };
let says: keyof typeof LOADS = "an ordinary load";
/** What the desktops say of the weather, all invented, and the next answer slow enough to turn to another desktop. */
const voices = addDictation(world), voiced = voices.get(IDS.studio)!, pretend = new MockMic(true), VOICES = {
  "live, as it starts out": stateOf(), "after the end, as one piece": stateOf({ live: false }), "with clean-up and auto-send": stateOf({ clean_up: true, auto_send: true }),
  "with voice on cards": stateOf({ voice_questions: true, voice_permissions: true }), "without a key": stateOf({}, { key_set: false }), "off": stateOf({ enabled: false }),
} as const;
/** Studio alone has a key to start with, and Laptop none: a chat there runs on Studio's. */
voices.get(IDS.laptop)!.state = stateOf({}, { key_set: false });
/** The pretend microphone, until somebody switches to this phone's own: to see its notification and what a call does. What is heard is made up either way. */
let ownMic = false;
const ear: PhoneMic = {
  has: () => (ownMic ? phoneMic! : pretend).has(), allowed: () => (ownMic ? phoneMic! : pretend).allowed(), ask: () => (ownMic ? phoneMic! : pretend).ask(), open: (hear, gone) => (ownMic ? phoneMic! : pretend).open(hear, gone),
  keep: () => (ownMic ? phoneMic! : pretend).keep(), after: (ms, fn) => (ownMic ? phoneMic! : pretend).after(ms, fn),
  get onFinish() { return (ownMic ? phoneMic! : pretend).onFinish; }, set onFinish(f) { (ownMic ? phoneMic! : pretend).onFinish = f; },
};
const weather = addWeather(world), WEATHERS = { "overcast and 11 °C": WEATHER, "that its service failed": NONE, "nothing of what it is like now": PARTIAL } as const;
/** The next suggestion of a command takes this long to be told: time to go back or lose access. */
let slowRoute = false, dropRoute = false;
/** Studio's next answer to what a chat runs with, which a Send waits for, comes after 50 seconds. Meanwhile this phone loses its access there and gets it back. */
let holdSend: "work" | "pair" | null = null, sendHeld = "nothing";
async function holdLook(how: "work" | "pair") {
  const studio = world.desktop(IDS.studio), wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
  holdSend = null; sendHeld = "held";
  await wait(1_000);
  if (how === "work") studio.setLevel("work"); else studio.removeDevice();
  sendHeld = "held, access lowered"; await wait(24_000);
  if (how === "work") studio.setLevel("admin"); else world.pairNow(IDS.studio, DEMO_PAIRING.studio.grant);
  sendHeld = "held, access lowered, given back"; await wait(25_000);
  sendHeld = "held, access lowered, given back, answered";
}
let slowWeather = false;
weather.get(IDS.studio)!.body = WEATHER;
/** Studio lets this phone in, and the part with its chats doesn't answer: as while it starts, or after it failed. */
let down = false;
const limits = addLimits(world);
stopLimitChats(limits, Date.now() / 1000);
// The last of all, after the bell too, whose route the answers to a limit share. Both read the chats as the others left them.
const usage = addUsage(world), compacts = demoAutoCompact(world);
// In front of every route that takes a prompt: a message to an open chat goes where the phone said it would.
addSendTargets(world);
sameFigures(world, usage, compacts);        // reads the list as all the others left it
/** Two commands of the reading list run at Studio, and its turn waits for them. */
let waitsIn: string | null = null;

/** The next change of agent or profile takes this long: time to go back, leave or close the app. */
let slow = false;
/** The next answer to a limit takes this long to be told: time to close the app while it is on its way. */
let slowLimit = false;
const isLimit = /api\/notices$|\/policy$/;
/** The next look for a suggestion takes this long: time to type on, leave or change the chat. */
let slowLook = false;
/** The next explanation takes this long: time to press again, go back or leave the app. */
let slowAside = false;
const link: NodeLink = { ...world.link, async request(r) {
  if (down && r.nodeId === IDS.studio && r.path.startsWith("/node/api/")) return { status: 502, body: { error: "this node's dashboard isn't answering: made up" } };
  if (slow && r.method === "POST" && /session\/profile$|api\/profiles$/.test(r.path)) { slow = false; await new Promise((ok) => setTimeout(ok, 20_000)); }
  if (slowLook && /api\/(files\/tree|commands)/.test(r.path)) { slowLook = false; await new Promise((ok) => setTimeout(ok, 8_000)); }
  if (slowAside && r.method === "POST" && /\/chat\/(?:explain|translate)$/.test(r.path)) { slowAside = false; await new Promise((ok) => setTimeout(ok, 15_000)); }
  const got = await world.link.request(r);
  if (holdSend && r.nodeId === IDS.studio && /session\/settings/.test(r.path)) await holdLook(holdSend);
  if (dropRoute && r.path === "/node/api/route") { dropRoute = false; setTimeout(() => world.desktop(IDS.studio).setLevel("work"), 1_000); await new Promise((ok) => setTimeout(ok, 25_000)); }
  if (slowRoute && r.path === "/node/api/route") { slowRoute = false; await new Promise((ok) => setTimeout(ok, 20_000)); }
  if (slowWeather && r.path === "/node/api/weather") { slowWeather = false; await new Promise((ok) => setTimeout(ok, 20_000)); }
  if (slowLimit && r.method === "POST" && isLimit.test(r.path)) { slowLimit = false; await new Promise((ok) => setTimeout(ok, 20_000)); }
  return got;
} };

/** The sample desktops begin anew with the app, so by default what the phone keeps of their chats does too: drafts,
 *  its own chats and folders. The app itself keeps them (AsyncStorage). The switch does as well, to try a restart. */
const chats = new Map<string, string>(), ours = (k: string) => k.startsWith("mystical.sessions") || k.startsWith("mystical.pins") || k.startsWith("mystical.starts");
const KEEP = "mock-keep-chats";
let keeps = false;
const asked = AsyncStorage.getItem(KEEP).then((x) => { keeps = x === "1"; });
/** What this phone can't read at its next start, once: its note of flows it started, that of login changes, or that one and the paired desktops. */
const UNREAD = "mock-unreadable", UNREADS = { starts: "its note of started flows", holds: "its note of login changes", both: "that note and its paired desktops" } as const;
let unread: string | null = null, nextUnread: string | null = null;
const began = Date.now(), unreadAsked = AsyncStorage.getItem(UNREAD).then((x) => { unread = x; if (x) void AsyncStorage.removeItem(UNREAD); });
/** Stored and there, as on a phone whose storage fails: nothing is changed by it. */
async function readable(k: string): Promise<void> { await unreadAsked; if (k.startsWith("mystical.starts") ? unread === "starts" : k.startsWith("mystical.holds") && (unread === "holds" || unread === "both")) throw new Error("made up: storage failed"); }
const phones: typeof world.pairing = { ...world.pairing, async list() { await unreadAsked; if (unread === "both" && Date.now() - began < 5000) throw new Error("made up: storage failed"); return world.pairing.list(); } };
const memory = (k: string) => ours(k) && !keeps;
const storage: KeyValue = {
  async getItem(k) { await asked; await readable(k); return memory(k) ? chats.get(k) ?? null : AsyncStorage.getItem(`mock.${k}`); },
  async setItem(k, v) { await asked; if (memory(k)) chats.set(k, v); else await AsyncStorage.setItem(`mock.${k}`, v); },
  async removeItem(k) { await asked; if (memory(k)) chats.delete(k); else await AsyncStorage.removeItem(`mock.${k}`); },
  async getAllKeys() { await asked; return keeps ? (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith("mock.")).map((k) => k.slice(5)) : [...chats.keys()]; },
};
/** On, what is in memory is written down first, so nothing typed before is lost by it. Off removes it. */
async function keepChats(on: boolean): Promise<void> {
  if (on) for (const [k, v] of chats) await AsyncStorage.setItem(`mock.${k}`, v);
  else for (const k of await AsyncStorage.getAllKeys()) if (k.startsWith("mock.") && ours(k.slice(5))) await AsyncStorage.removeItem(k);
  await AsyncStorage.setItem(KEEP, on ? "1" : "0");
  keeps = on;
}

/** Stands in for the phone's clipboard: a new invented picture at each press, or none. Only with `own` switched on is this
 *  phone's read, which is for an emulator whose clipboard isn't shared with its computer. */
let pasted = 0, empty = false;
const own = createOwnClipboard({ async picture() { if (empty) return null; const n = ++pasted, base64 = samplePng(640, 420, 20 + n); return { name: `pasted-${n}.png`, mime: "image/png", read: () => base64 }; } }, pictureClipboard);
const NativeBox = pictureClipboard?.Box;
/** Parts of a screen that can't be drawn, for src/screenRecovery: the box round the message, and for a while this part of Settings. */
const faults = { box: false, tools: 0 };
/** Off, the native box isn't there at all, so nothing of it can look at the clipboard. */
function OwnBox({ on, onPicture, style, children }: PictureBoxProps) {
  if (faults.box) throw new Error("made up: the message box can't be drawn");
  return useStore(own.on) && NativeBox ? <NativeBox on={on} style={style} onPicture={(from) => onPicture(own.only(from))}>{children}</NativeBox> : <View style={style}>{children}</View>;
}
const clipboard: NonNullable<Parts["clipboard"]> = { picture: own.picture, Box: OwnBox };

/** Stands in for the phone's share menu: what it got, and nothing opens. */
const handed: string[] = [];
let shareFails = false;
const share = (text: string): Promise<void> => { handed.push(text); return shareFails ? Promise.reject(new Error("made up: no share menu")) : Promise.resolve(); };

/** Replies to lose, once each. */
const armed = new Set<string>();
/** Asks for a chat's mode, for the next times of a schedule, a board or a design system; nothing is saved by it. */
const onlyReads = (r: { method: string; path: string; body?: unknown }) => isStateRead(r) || /chat\/design(-boards|-version|-system)?$|chat\/views$|automations\/preview$/.test(r.path) || (r.path.endsWith("session/settings") && Object.keys(r.body as object).length === 1);

function Tools() {
  if (Date.now() < faults.tools) throw new Error("made up: this page can't be drawn");
  const { c } = useLook();
  const [, again] = useState(0);
  const act = (f: () => void) => () => { f(); again((n) => n + 1); };
  const flip = <T,>(set: Set<T>, x: T) => act(() => { if (!set.delete(x)) set.add(x); });
  const studio = world.desktop(IDS.studio), attic = world.desktop(IDS.attic), level = studio.device?.level ?? null;
  const sends = world.traffic.filter((r) => r.method === "POST" && !onlyReads(r)).map((r) => `${world.desktop(r.nodeId).spec.name} ${r.path.replace("/node/api/", "").replace(/[0-9a-f]{32}/, "…")}`);
  const looked = world.traffic.filter(isStateRead).map((r) => `${world.desktop(r.nodeId).spec.name} state of …${(r.body as { session_id: string }).session_id.slice(-4)}`);
  const count = (path: RegExp) => world.traffic.filter((r) => path.test(r.path.split("?")[0]!)).length;
  const lose = (label: string, path: RegExp | "pair") => (
    <PickRow label={label} on={armed.has(label)} kind="switch" onPress={act(() => {
      if (armed.delete(label)) return;
      armed.add(label);
      if (path === "pair") world.lose("reply", "pair");
      else world.lose("reply", (r) => r.method === "POST" && path.test(r.path) && armed.delete(label));
    })} />
  );
  const levels: [Level, string][] = [["admin", "Everything"], ["work", "Work"], ["run", "Run"]];
  return (
    <>
      <Label>Sample desktops, development only</Label>
      <Group>
        <PickRow first kind="switch" label="Studio doesn't answer" on={world.down.has("lan")} onPress={flip(world.down, "lan")} />
        <PickRow kind="switch" label="Studio answers, but its chats don't" on={down} onPress={act(() => { down = !down; })} />
        <PickRow kind="switch" label="In 15 seconds, another machine answers for Studio, for 30 seconds" on={false} onPress={() => { setTimeout(() => world.impostors.add(IDS.studio), 15_000); setTimeout(() => world.impostors.delete(IDS.studio), 45_000); }} />
        <PickRow kind="switch" label="In 60 seconds, another machine answers for Studio, for 45 seconds" on={false} onPress={() => { setTimeout(() => world.impostors.add(IDS.studio), 60_000); setTimeout(() => world.impostors.delete(IDS.studio), 105_000); }} />
        <PickRow kind="switch" label="Laptop doesn't answer" on={world.down.has("tailscale")} onPress={flip(world.down, "tailscale")} />
        <PickRow kind="switch" label="Attic server doesn't answer" on={world.down.has("cloudflare")} onPress={flip(world.down, "cloudflare")} />
        <PickRow kind="switch" label="Another machine answers for Laptop" on={world.impostors.has(IDS.laptop)} onPress={flip(world.impostors, IDS.laptop)} />
        <PickRow kind="switch" label="Studio has this phone on its list" on={!!level}
          onPress={act(() => { if (level) studio.removeDevice(); else world.pairNow(IDS.studio, DEMO_PAIRING.studio.grant); })} />
        <PickRow kind="switch" label="Laptop lets this phone do everything" on={world.desktop(IDS.laptop).device?.level === "admin"} onPress={act(() => world.desktop(IDS.laptop).setLevel(world.desktop(IDS.laptop).device?.level === "admin" ? "work" : "admin"))} />
        <PickRow kind="switch" label="Studio has lessons switched on" on={lessons.on} onPress={act(() => { lessons.on = !lessons.on; })} />
        <PickRow kind="switch" label="Attic server can't say a chat's mode" on={attic.lacks.has("session")} onPress={flip(attic.lacks, "session")} />
        <PickRow kind="switch" label="Studio is too old for release notes" on={studio.lacks.has("changelog")} onPress={flip(studio.lacks, "changelog")} />
        {lose("Lose the reply to the next new chat", /api\/sessions$/)}
        {lose("Lose the reply to the next message", /api\/run$/)}
        {lose("Lose the reply to the next answer", /\/respond$/)}
        {lose("Lose the reply to the next pairing", "pair")}
        {lose("Lose the reply to the next change of agent or profile", /session\/profile$|api\/profiles$/)}
        {lose("Lose the reply to the next change of a chat's name, place or archive", /sessions\/[^/]+\/(retitle|lifecycle|move|duplicate)$/)}
        {lose("Lose the reply to the next change on a Butler's board", /api\/butler\//)}
        <PickRow kind="switch" label="Studio has its Experimental features on" on={studio.experimental} onPress={act(() => { studio.experimental = !studio.experimental; })} />
        <PickRow kind="switch" label="Laptop has its Experimental features on" on={world.desktop(IDS.laptop).experimental} onPress={act(() => { const d = world.desktop(IDS.laptop); d.experimental = !d.experimental; })} />
        {(["explain", "translate"] as const).map((k) => <PickRow key={k} kind="switch" label={`Studio has ${k} on`} on={aside.on[k]} onPress={act(() => { aside.on[k] = !aside.on[k]; extras.get(IDS.studio)!.on.set(k, aside.on[k]); })} />)}
        <PickRow kind="switch" label="The first passage answer's turn says done and failed" on={aside.turns.has(ASIDE.good)} onPress={act(() => { if (!aside.turns.delete(ASIDE.good)) aside.turns.set(ASIDE.good, { outcome: { code: "crashed" } }); })} />
        <PickRow kind="switch" label="The next explanation takes 15 seconds" on={slowAside} onPress={act(() => { slowAside = !slowAside; })} />
        {lose("Lose the reply to the next explanation", /\/chat\/(?:explain|translate)$/)}
        <PickRow kind="switch" label="In 15 seconds, answer the Butler's first request at Studio" on={false} onPress={() => { setTimeout(() => studio.answerThere(butler.task(1).session!, "deny"), 15_000); }} />
        {lose("Lose the reply to the next change of a desktop's setting", /api\/(notices|aifeatures|savers)$/)}
        {lose("Lose the reply to the next compact point", /\/autocompact$/)}
        <PickRow kind="switch" label="In 15 seconds, set the button drawer to compact at 500,000" on={false} onPress={() => { setTimeout(() => compacts.get(IDS.studio)!.points.set(COMPACT_CHATS.full, "500000"), 15_000); }} />
        {lose("Lose the reply to the next answer to a limit", isLimit)}
        <PickRow kind="switch" label="The next answer to a limit takes 20 seconds" on={slowLimit} onPress={act(() => { slowLimit = !slowLimit; })} />
        <PickRow kind="switch" label="In 15 seconds, the early apples reach a newer limit" on={false} onPress={() => { setTimeout(() => limits.get(IDS.studio)!.stop(LIMIT_CHATS.asks, { slot: 2, since: Date.now() / 1000, at: Date.now() / 1000 + 9000, offer: [{ slot: 3, label: "Account 3 (80% left)" }] }), 15_000); }} />
        <PickRow kind="switch" label="In 15 seconds, the limit of the early apples is over" on={false} onPress={() => { setTimeout(() => limits.get(IDS.studio)!.reset(LIMIT_CHATS.asks), 15_000); }} />
        <PickRow kind="switch" label="Queue a prompt at Studio, behind the early apples" on={false} onPress={act(() => { studio.pauseQueue(LIMIT_CHATS.asks, true); studio.queueThere(LIMIT_CHATS.asks, "Then the pears"); })} />
        <PickRow kind="switch" label="In 15 seconds, remove the worktree of the early apples" on={false} onPress={() => { setTimeout(() => { const r = projects.get(IDS.studio)!.repos.get("/shop")!; r.trees = r.trees.filter((t) => t.branch !== "wt/checkout"); }, 15_000); }} />
        {lose("Lose the reply to the next login turned off or on", /api\/accounts$/)}
        {lose("Lose the reply to the next change of agent tools", /api\/(tool-policy|mcp-share|skill-share|rules)$/)}
        {lose("Lose the reply to the next change of a kept view", /view-save$|saved-views\/delete$/)}
        <Txt testID="mock-views" size={13} color={c.txm} style={{ paddingHorizontal: 14, paddingVertical: 8 }}>{`Kept views Studio wrote or removed: ${kept.writes.length}`}</Txt>
        <PickRow kind="switch" label="In 15 seconds, the basket rules' worktree is on another branch" on={false} onPress={() => { setTimeout(() => { const t = projects.get(IDS.studio)!.repos.get("/shop")!.trees.find((x) => x.branch === "wt/checkout"); if (t) t.branch = "wt/other"; }, 15_000); }} />
        <Txt testID="mock-maps" size={13} color={c.txm} style={{ paddingHorizontal: 14, paddingVertical: 8 }}>{`Code map requests that aren't reads: ${maps.others.length}`}</Txt>
        <PickRow kind="switch" label="The reading list is a helper of the basket rules" on={browsers.helpers.has(IDS.shortChat)} onPress={act(() => { if (!browsers.helpers.delete(IDS.shortChat)) browsers.helpers.set(IDS.shortChat, IDS.longChat); })} />
        <PickRow kind="switch" label="Open another tab in the basket rules' browser at Studio" on={false} onPress={act(() => browsers.openThere(IDS.longChat, "https://new.example.com/", "Pretend new page"))} />
        <Txt testID="mock-browsers" size={13} color={c.txm} style={{ paddingHorizontal: 14, paddingVertical: 8 }}>{`Asked of a shared browser beyond its state: ${browsers.effects.length}`}</Txt>
        {lose("Lose the reply to the next queued prompt", /queue\/enqueue$/)}
        {lose("Lose the reply to the next pin", /message-pins$/)}
        <PickRow kind="switch" label="The next change of agent or profile takes 20 seconds" on={slow} onPress={act(() => { slow = !slow; })} />
        <PickRow kind="switch" label="The next look for a suggestion takes 8 seconds" on={slowLook} onPress={act(() => { slowLook = !slowLook; })} />
        <PickRow kind="switch" label="In 15 seconds, put the reading list on the second login" on={false} onPress={() => { setTimeout(() => Object.assign(studio["chats"].get(IDS.shortChat)!.chat, { profile_id: "p_second", permission_mode: null }), 15_000); }} />
        <PickRow kind="switch" label="In 15 seconds, remove the basket rules' worktree" on={false} onPress={() => { setTimeout(() => { const r = projects.get(IDS.studio)!.repos.get("/shop")!; r.trees = r.trees.filter((t) => t.branch !== "wt/checkout"); }, 15_000); }} />
        <PickRow kind="switch" label="Move the basket rules to the main checkout" on={false} onPress={act(() => projects.get(IDS.studio)!.moveChat(IDS.longChat, "/home/you/work/shop"))} />
        <PickRow kind="switch" label="Queue a prompt at Studio, in the reading list" on={false} onPress={act(() => { studio.queueThere(IDS.shortChat, "Queued at the desktop"); })} />
        <PickRow kind="switch" label="Queue a Butler update at Studio, in the reading list" on={false} onPress={act(() => { studio.queueThere(IDS.shortChat, "A helper finished", true); })} />
        {(["work", "run"] as const).map((to) => (
          <PickRow key={to} kind="switch" label={`In 30 seconds, lower Studio to ${to === "work" ? "Work" : "Run"}`} on={false} onPress={() => { setTimeout(() => studio.setLevel(to), 30_000); }} />
        ))}
        {(["work", "run"] as const).map((to) => (
          <PickRow key={to} kind="switch" label={`In 150 seconds, lower Studio to ${to === "work" ? "Work" : "Run"}`} on={false} onPress={() => { setTimeout(() => studio.setLevel(to), 150_000); }} />
        ))}
        <PickRow kind="switch" label="In 30 seconds, take this phone off Studio's list" on={false} onPress={() => { setTimeout(() => studio.removeDevice(), 30_000); }} />
        <PickRow kind="switch" label="Keep drafts over a restart of the app" on={keeps} onPress={() => void keepChats(!keeps).then(() => again((n) => n + 1))} />
        {(Object.keys(UNREADS) as (keyof typeof UNREADS)[]).map((k) => <PickRow key={k} kind="switch" label={`At the next start, this phone can't read ${UNREADS[k]}`} on={nextUnread === k} onPress={act(() => { nextUnread = nextUnread === k ? null : k; void (nextUnread ? AsyncStorage.setItem(UNREAD, nextUnread) : AsyncStorage.removeItem(UNREAD)); })} />)}
        <PickRow kind="switch" label="Explanations of commands never come" on={cards.stuck} onPress={act(() => { cards.stuck = !cards.stuck; })} />
        <PickRow kind="switch" label="In 15 seconds, the waiting command is another one" on={false} onPress={() => { setTimeout(() => cards.replace(IDS.studio, CARDS.tidy.request_id, CARDS.plain), 15_000); }} />
        <PickRow kind="switch" label="In 15 seconds, the sample Butler sends a message between turns" on={false} onPress={() => { setTimeout(() => actBetween(studio, BUTLER_CHATS.butler, Date.now() / 1000), 15_000); }} />
        <PickRow kind="switch" label="The reading list's agent starts two background commands" on={false} onPress={act(() => { waitsIn = demoBackground(background); })} />
        <PickRow kind="switch" label="In 15 seconds, one of them ends by itself" on={false} onPress={() => { setTimeout(() => waitsIn && background.get(IDS.studio)!.finish(waitsIn, "demo1"), 15_000); }} />
        <PickRow kind="switch" label="In 15 seconds, one of them is stopped at the desktop" on={false} onPress={() => { setTimeout(() => waitsIn && background.get(IDS.studio)!.there(waitsIn, "demo1", "stop"), 15_000); }} />
        <PickRow kind="switch" label="Studio takes Git changes that are checked there" on={gits.get(IDS.studio)!.checked} onPress={act(() => { const g = gits.get(IDS.studio)!; g.checked = !g.checked; })} />
        {lose("Lose the reply to the next Git change or save", /git\/checked$|files\/save$|git\/fetch$/)}
        <PickRow kind="switch" label="In 15 seconds, change the basket's file where rounding is fixed" on={false} onPress={() => { setTimeout(() => files.get(IDS.studio)!.writeThere(rounding, "src/basket.ts", "// Newer, by somebody at the desktop\n"), 15_000); }} />
        <PickRow kind="switch" label="In 15 seconds, remove the worktree where rounding is fixed" on={false} onPress={() => { setTimeout(() => { const r = projects.get(IDS.studio)!.repos.get("/shop")!; r.trees = r.trees.filter((t) => t.path !== rounding); }, 15_000); }} />
        <PickRow kind="switch" label="In 15 seconds, move 'Files it named, in a worktree' to fix/rounding" on={false} onPress={() => { setTimeout(() => projects.get(IDS.studio)!.moveChat(NAMED.tree, rounding), 15_000); }} />
        <PickRow kind="switch" label="The agent of 'Files it named' went on in wt/checkout" on={named.rows.has(NAMED.main)} onPress={act(() => { if (!named.rows.delete(NAMED.main)) named.rows.set(NAMED.main, { work_cwd: "/home/you/work/.worktrees/shop/wt-checkout" }); })} />
        <PickRow kind="switch" label="In 15 seconds, the turn of 'One file it named' failed after all" on={false} onPress={() => { setTimeout(() => Object.assign(oneNamed, { status: "error", outcome: { code: "restarted" } }), 15_000); }} />
        {lose("Lose the reply to the next new terminal", /api\/terminals$/)}
        {lose("Lose the reply to the next end of a terminal", /terminals\/[^/]+\/close$/)}
        <PickRow kind="switch" label="The next keys drop the terminal's connection, after they arrived" on={false} onPress={() => terms.dropOnKeys("after")} />
        <PickRow kind="switch" label="In 20 seconds, drop every terminal's connection to Studio" on={false} onPress={() => { setTimeout(() => shells.drop(), 20_000); }} />
        <PickRow kind="switch" label="The next new terminal starts in another folder" on={shells.strays !== null} onPress={act(() => { shells.strays = shells.strays === null ? "/srv/bridge" : null; })} />
        <PickRow kind="switch" label="In 20 seconds, move the basket rules to the main checkout" on={false} onPress={() => { setTimeout(() => projects.get(IDS.studio)!.moveChat(IDS.longChat, "/home/you/work/shop"), 20_000); }} />
        <PickRow kind="switch" label="Mystical.app on Studio is quiet" on={!computer.appOnline} onPress={act(() => { computer.appOnline = !computer.appOnline; })} />
        <PickRow kind="switch" label="The basket rules drive Studio" on={computer.holder?.chatId === IDS.longChat} onPress={act(() => { if (computer.holder) computer.turnEnds(); else { computer.allow(IDS.longChat, ["Pretend Sheets"]); computer.drive(IDS.longChat, "Split the basket rules"); } })} />
        <PickRow kind="switch" label="Press Esc at Studio" on={false} onPress={act(() => computer.stopThere())} />
        <PickRow kind="switch" label="Studio refuses to tell its load" on={load.status === 403} onPress={act(() => { load.status = load.status === 403 ? 200 : 403; })} />
        {lose("Lose the reply to the next change of an automation or a wait", /automations\/(save|toggle|delete|run|try|test|script)$|sessions\/[^/]+\/wait$/)}
        <PickRow kind="switch" label="In 15 seconds, someone changes 'Morning look' at Studio" on={false} onPress={() => { setTimeout(() => studioAutos.change("a00000000001", { prompt: "Changed at the desktop." }), 15_000); }} />
        <PickRow kind="switch" label="The reading list waits for the basket rules" on={studioAutos.waits.some((w) => w.chat === IDS.shortChat && w.on)} onPress={act(() => studioAutos.waitOn(IDS.shortChat, IDS.longChat, "Split the basket rules", "merge the list"))} />
        {lose("Lose the reply to the next change of a flow, review, goal or list", /api\/(flows|flow\/|council\/|tickets\/|worklist\/|spinoffs\/)|\/goal(\/act)?$/)}
        <PickRow kind="switch" label="Studio's flows go off as the next one starts" on={flows.offMidStart} onPress={act(() => { flows.offMidStart = !flows.offMidStart; })} />
        <PickRow kind="switch" label="Studio's flows are on" on={flows.settings.on} onPress={act(() => { flows.settings.on = !flows.settings.on; })} />
        <PickRow kind="switch" label="In 15 seconds, the basket rules' flow is another one" on={false} onPress={() => { setTimeout(() => flows.replaceFlow(IDS.longChat), 15_000); }} />
        {lose("Lose the reply to the next notices marked read", /api\/notices$/)}
        <PickRow kind="switch" label="Someone reads Studio's bell" on={false} onPress={act(() => bell.mark(null))} />
        <PickRow kind="switch" label="In 10 seconds, someone reads Studio's bell" on={false} onPress={() => { setTimeout(() => bell.mark(null), 10_000); }} />
        <PickRow kind="switch" label="An editor at Studio was just active in 'Fix the wind arrow'" on={studio.native.has(IDS.editorChat)} onPress={act(() => { if (!studio.native.delete(IDS.editorChat)) studio.native.set(IDS.editorChat, "live"); })} />
        <PickRow kind="switch" label="In 15 seconds, an editor at Studio works in 'Fix the wind arrow'" on={false} onPress={() => { setTimeout(() => studio.native.set(IDS.editorChat, "working"), 15_000); }} />
        <PickRow kind="switch" label="In 10 seconds, a new notice comes at Studio" on={false} onPress={() => { setTimeout(() => bell.add("done", IDS.editorChat), 10_000); }} />
        <PickRow kind="switch" label="In 15 seconds, the chat of the job 'Show the stock on the product page' is another job's" on={false} onPress={() => { setTimeout(() => jobs.refile(JOBS.sent, { request: "another" }), 15_000); }} />
        <PickRow kind="switch" label="A Rivendell project links the shop" on={tasks.boards["sample/shop"] === shopBoard} onPress={act(() => { tasks.boards["sample/shop"] = tasks.boards["sample/shop"] === shopBoard ? { projects: [], tasks: [] } : shopBoard; })} />
        <PickRow kind="switch" label="As the tasks are read next, the shop's link goes away" on={false} onPress={() => tasks.before("rivendell/tasks", () => { tasks.boards["sample/shop"] = { projects: [], tasks: [] }; })} />
        {lose("Lose the reply to the next change among the agents", /api\/(channel\/|chat\/config)/)}
        <PickRow kind="switch" label="In 15 seconds, the helper Tests ends" on={false} onPress={() => { setTimeout(() => { const t = team(IDS.studio); if (t.helper(IDS.longChat, "Tests").job) t.finish(IDS.longChat, "Tests"); }, 15_000); }} />
        <PickRow kind="switch" label="In 15 seconds, Tables says one more thing" on={false} onPress={() => { setTimeout(() => team(IDS.studio).agentSays(IDS.shortChat, "Tables", "main", "One author has no year."), 15_000); }} />
        <PickRow kind="switch" label="Studio can't ask Rivendell" on={sharing.cutOff} onPress={act(() => { sharing.cutOff = !sharing.cutOff; })} />
        <PickRow kind="switch" label="Rivendell isn't set up on Studio" on={!sharing.installed} onPress={act(() => { sharing.installed = !sharing.installed; })} />
        <PickRow kind="switch" label="In 15 seconds, replace the kiln share" on={false} onPress={() => { setTimeout(() => sharing.replaceKiln(), 15_000); }} />
        <PickRow kind="switch" label="Let the kiln share run out" on={sharing.ranOut.has("s-kiln")} onPress={act(() => { sharing.ranOut.add("s-kiln"); })} />
        {lose("Lose the reply to the next change of a project", /project\/settings$/)}
        <PickRow kind="switch" label="Rename Shop at Studio" on={false} onPress={act(() => { looks.get(IDS.studio)!.names["/shop"] = "Shop, renamed there"; })} />
        <PickRow kind="switch" label="Studio has Next up switched on" on={next.on} onPress={act(() => { next.on = !next.on; })} />
        <PickRow kind="switch" label="Studio looks at Shop for 15 seconds, as if started there" on={false} onPress={() => { next.looking.add("/shop"); setTimeout(() => next.finish("/shop", [rawStep("/shop", 0, "Invented newer step", "It came after the look.", "main")], Date.now() / 1000), 15_000); }} />
        {lose("Lose the reply to the next change of a design's comments", /design-comments$/)}
        <PickRow kind="switch" label="In 15 seconds, the checkout's basket page is drawn anew" on={false} onPress={() => { setTimeout(() => boards.get(IDS.studio)!.nextBasket(), 15_000); }} />
        {lose("Lose the reply to the next unlink", /design-system-unlink$/)}
        <PickRow kind="switch" label="Link Market kit again at Studio" on={false} onPress={act(() => { const { links } = systems.get(IDS.studio)!.systems["/shop"]!, was = links.findIndex((l) => l.name === "Market kit"); if (was >= 0) links.splice(was, 1); links.push({ id: "00000000000000c1", name: "Market kit", source: "/home/you/work/market-kit", url: false, at: Date.now() / 1000 }); })} />
        <PickRow kind="switch" label="Studio puts pasted pictures in the text" on={gallery.mode === "inline"} onPress={act(() => { gallery.mode = gallery.mode === "inline" ? "attachment" : "inline"; })} />
        <PickRow kind="switch" label="The message box can't be drawn" on={faults.box} onPress={act(() => { faults.box = !faults.box; })} />
        <PickRow kind="switch" label="For 20 seconds, this page can't be drawn" on={false} onPress={act(() => { faults.tools = Date.now() + 20_000; })} />
        <PickRow kind="switch" label="The clipboard holds no picture" on={empty} onPress={act(() => { empty = !empty; })} />
        <PickRow kind="switch" label="Paste from this emulator's own clipboard" on={own.on.get()} onPress={act(() => own.on.set(!own.on.get()))} />
        {lose("Lose the reply to the next picture put in the text", /chat-images\/upload$/)}
        <PickRow kind="switch" label="The reading list gets one more screenshot" on={false} onPress={act(() => { gallery.another(IDS.shortChat); })} />
        <PickRow kind="switch" label="Restart Studio" on={false} onPress={act(() => studio.restart())} />
        <PickRow kind="switch" label="Restart Attic server" on={false} onPress={act(() => attic.restart())} />
      </Group>
      <Label>What Studio says of its load</Label>
      <Group radio label="What Studio says of its load">
        {(Object.keys(LOADS) as (keyof typeof LOADS)[]).map((k, i) => <PickRow key={k} first={!i} label={k} on={says === k} onPress={act(() => { says = k; load.body = LOADS[k]; })} />)}
      </Group>
      <Label>What Studio lets this phone do</Label>
      <Group radio label="What Studio lets this phone do">
        {levels.map(([key, label], i) => <PickRow key={key} first={!i} label={label} on={level === key} disabled={!level} onPress={act(() => studio.setLevel(key))} />)}
      </Group>
      <Label>Files that were read</Label>
      <Txt size={13} color={c.txm} testID="mock-reads">{`Contents of files asked for: ${world.traffic.filter((r) => r.path.startsWith("/node/api/files/read")).length}`}</Txt>
      <Label>What this phone asked of loads, computer use and terminals</Label>
      <Txt size={13} color={c.txm} testID="mock-looks">{`Loads ${count(/\/sysinfo$/)}, computer use ${count(/\/computer$/)}, terminals attached ${terms.opens.length}, dev servers ${count(/api\/(servers?|logs|preview)\b/)}`}</Txt>
      <Label>Keys that reached Studio's terminals</Label>
      <Txt size={13} color={c.txm} testID="mock-keys">{[...shells.all.values()].filter((t) => t.keys.length).map((t) => `#${t.wire.id.slice(0, 4)} ${JSON.stringify(t.keys)} at ${t.sizes.map((x) => `${x.cols}x${x.rows}`).join(" ")}`).join("\n") || "None"}</Txt>
      <Label>Agents that automations started at Studio</Label>
      <Txt size={13} color={c.txm} testID="mock-started">{studioAutos.started.length ? studioAutos.started.map((s) => `${s.by}, in ${s.folder}`).join("\n") : "None"}</Txt>
      <Label>Provider accounts Studio asked</Label>
      <Txt size={13} color={c.txm} testID="mock-provider-reads">{`For their limits: ${usage.get(IDS.studio)!.providerReads.length}`}</Txt>
      <Label>Work that flows, reviews, goals and lists started at Studio</Label>
      <Txt size={13} color={c.txm} testID="mock-flows">{flows.started.length ? flows.started.map((s) => `${s.by}, ${s.mode ?? "mode not said"}`).join("\n") : "None"}</Txt>
      <Label>What was asked of Rivendell's jobs at Studio, but reading</Label>
      <Txt size={13} color={c.txm} testID="mock-jobs">{jobs.asked.length ? jobs.asked.join("\n") : "None"}</Txt>
      <Label>What Studio asked Rivendell about tasks</Label>
      <Txt size={13} color={c.txm} testID="mock-tasks">{[...tasks.asked, ...tasks.writes.map((w) => `Not a read: ${w}`)].join("\n") || "Nothing"}</Txt>
      <Txt size={13} color={c.txm} testID="mock-pictures">{`Pictures asked for: ${gallery.asked.length}`}</Txt>
      <Label>Shared browsers that were asked for their tabs</Label>
      <Txt size={13} color={c.txm} testID="mock-browser-reads">{looked.length ? looked.join("\n") : "None"}</Txt>
      <Label>Writes that left this phone</Label>
      <Txt size={13} color={c.txm} testID="mock-writes">{sends.length ? sends.join("\n") : "None"}</Txt>
      {/* Below all that the smoke test scrolls to, so nothing it looks for moves down. */}
      <Label>A turn without Mystical's hooks</Label>
      <Group>
        <PickRow first kind="switch" label={`Studio lists '${HOOK_TITLE}'`} on={hasHookWarning(studio)} onPress={act(() => addHookWarning(studio, Date.now() / 1000))} />
        {/* The phone archives no job's chat, so an archived one comes only from the desktop. */}
        <PickRow kind="switch" label="Studio archives the job 'Client health' itself" on={!!studio["chats"].get(JOBS.outside)?.chat.archived} onPress={act(() => { const c = studio["chats"].get(JOBS.outside)?.chat; if (c) c.archived = c.archived ? 0 : 1; })} />
        {lose("Lose the reply to the next critique", /design-critique$/)}
        <PickRow kind="switch" label="Studio forgets its critiques, as after a restart" on={false} onPress={act(() => boards.get(IDS.studio)!.restart())} />
        {lose("Lose the reply to the next question for a command", /api\/route$/)}
        <PickRow kind="switch" label="From 20 seconds on, hold a Send while Studio is lowered to Work and back" on={holdSend === "work"} onPress={() => { setTimeout(() => { holdSend = "work"; }, 20_000); }} />
        <PickRow kind="switch" label="From 20 seconds on, hold a Send while Studio is unpaired and paired again" on={holdSend === "pair"} onPress={() => { setTimeout(() => { holdSend = "pair"; }, 20_000); }} />
        <PickRow kind="switch" label="The next question for a command takes 20 seconds" on={slowRoute} onPress={act(() => { slowRoute = !slowRoute; })} />
        <PickRow kind="switch" label="Lower Studio to Work while the next question for a command is out" on={dropRoute} onPress={act(() => { dropRoute = !dropRoute; })} />
        <PickRow kind="switch" label="The next weather takes 20 seconds" on={slowWeather} onPress={act(() => { slowWeather = !slowWeather; })} />
        <PickRow kind="switch" label="The share stand-in fails" on={shareFails} onPress={act(() => { shareFails = !shareFails; })} />
      </Group>
      <Txt size={13} color={c.txm} testID="mock-critiques">{`Critique runs Studio started: ${boards.get(IDS.studio)!.runs.length}`}</Txt>
      <Label>What Studio says of the weather</Label>
      <Group radio label="What Studio says of the weather">
        {(Object.keys(WEATHERS) as (keyof typeof WEATHERS)[]).map((k, i) => <PickRow key={k} first={!i} label={k} on={weather.get(IDS.studio)!.body === WEATHERS[k]} onPress={act(() => { weather.get(IDS.studio)!.body = WEATHERS[k]; })} />)}
      </Group>
      <Label>Voice input at Studio</Label>
      <Group radio label="Voice input at Studio">
        {(Object.keys(VOICES) as (keyof typeof VOICES)[]).map((k, i) => <PickRow key={k} first={!i} label={k} on={voiced.state === VOICES[k]} onPress={act(() => { voiced.state = VOICES[k]; })} />)}
      </Group>
      <Group>
        <PickRow first kind="switch" label="Its limit for today is used up" on={voiced.refuse !== null} onPress={act(() => { voiced.refuse = voiced.refuse ? null : { code: "limit", limit: "daily" }; })} />
        <PickRow kind="switch" label="It can't write out a recording" on={voiced.down} onPress={act(() => { voiced.down = !voiced.down; })} />
        <PickRow kind="switch" label="The microphone hasn't been asked for" on={pretend.answer === "asks"} onPress={act(() => { pretend.answer = pretend.answer === "asks" ? "allowed" : "asks"; })} />
        <PickRow kind="switch" label="The answer to that is no" on={!pretend.yes} onPress={act(() => { pretend.yes = !pretend.yes; })} />
        {!!phoneMic && <PickRow kind="switch" label="Use this phone's own microphone" on={ownMic} onPress={act(() => { ownMic = !ownMic; })} />}
      </Group>
      <Txt size={13} color={c.txm} testID="mock-voice">{`Recordings let in ${voiced.starts.length}, ended ${voiced.finished.length}, sent whole ${voiced.heard.length}`}</Txt>
      <Txt size={13} color={c.txm} testID="mock-held">{`A Send's last look: ${sendHeld}`}</Txt>
      <Txt size={13} color={c.txm} testID="mock-weather">{`Weather asked of Studio ${weather.get(IDS.studio)!.asked}, of Laptop ${weather.get(IDS.laptop)!.asked}`}</Txt>
      <Label>Texts the share stand-in got</Label>
      <Txt size={13} color={c.txm} testID="mock-shared">{`Handed over: ${handed.length}${handed.length ? `\n${handed.at(-1)}` : ""}`}</Txt>
    </>
  );
}

void profiles;
export const mock: Parts = { node: { link, pairing: phones }, streams: terms.streams, storage, picker, clipboard, voice: { mic: ear, socket: (url) => new MockSocket(url) }, share, tools: () => <Tools />, unreleased: { git: PROPOSED } };
