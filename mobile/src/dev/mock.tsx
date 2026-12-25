/**
 * DEVELOPMENT ONLY. The app over contract/'s pretend desktops, with switches for what can go
 * wrong. index.ts is the only file that may load this; the real client runs unchanged on top.
 * It proves nothing about TLS, pins or Keystore: that is the native module's part.
 *
 * The pretend desktops forget everything on a reload, so what is kept of their chats lives in
 * memory too; the sidebar and the theme persist, apart from the real app's.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useState } from "react";
import { LogBox } from "react-native";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS, type DemoName } from "../../../contract/mock/index.ts";
import { addAutomations, demoAutomations } from "../../../contract/automations/mock.ts";
import { CARDS } from "../../../contract/cardDetails/fixtures.ts";
import { addCardDetails } from "../../../contract/cardDetails/mock.ts";
import { addBackground, demoBackground } from "../../../contract/backgroundControls/mock.ts";
import { withButlers } from "../../../contract/butler/index.ts";
import { actBetween, BUTLER_CHATS, withButlerActivity } from "../../../contract/butlerActivity/mock.ts";
import { demoCopyMove } from "../../../contract/chatCopyMove/mock.ts";
import { demoChatManagement } from "../../../contract/chatManagement/mock.ts";
import { addReports } from "../../../contract/chatReports/mock.ts";
import { addDeviceRuns, RUNS } from "../../../contract/deviceRuns/mock.ts";
import { withEvents } from "../../../contract/eventRows/mock.ts";
import { addLessons } from "../../../contract/lessons/mock.ts";
import { addReceived, TEAM_CHAT } from "../../../contract/mock/received.ts";
import { MockNamedFiles, NAMED, namedChats } from "../../../contract/fileReferences/mock.ts";
import { withEndings } from "../../../contract/turnOutcomes/mock.ts";
import { addNotices } from "../../../contract/notices/mock.ts";
import { addFlows } from "../../../contract/flows/mock.ts";
import { addFiles, demoFiles } from "../../../contract/files/mock.ts";
import { addGit, demoGit, PROPOSED, repoOf as gitRepoOf } from "../../../contract/git/mock.ts";
import { addRivendellJobs, demoRivendellJobs, JOBS } from "../../../contract/rivendellJobs/mock.ts";
import { addTasks, TASK_BRANCH, TASK_CHATS, withTasks } from "../../../contract/rivendellTasks/mock.ts";
import { addProfiles } from "../../../contract/profiles/mock.ts";
import { addDocs, withDocs } from "../../../contract/projectDocs/mock.ts";
import { addProjects, demoProjects, repoOf, treeOf } from "../../../contract/projects/mock.ts";
import type { Level, NodeLink } from "../../../shared/node/index.ts";
import type { KeyValue } from "../../../shared/sessions/index.ts";
import { picker } from "../data/picker";
import type { Parts } from "../parts";
import { Group, Label, PickRow, Txt, useLook } from "../sidebar";

LogBox.ignoreAllLogs();      // its banner covers the composer; the lines are still in logcat

const specs = withDocs(withEndings(withButlerActivity(withEvents(withTasks(demoDesktops()))))), wake = withButlers(specs);
/** The same chat id on two desktops, as after a copied state folder: they must stay apart. */
const twin = specs.find((d) => d.id === IDS.laptop)!.chats[0]!;
twin.chat.id = IDS.shortChat;
/** As on a real desktop: no mode is stored for a chat that only an editor has run. */
specs.find((d) => d.id === IDS.studio)!.chats.find((c) => c.chat.id === IDS.editorChat)!.chat.permission_mode = null;
/** A chat on a profile, and that profile's twin on another Claude login: the same mode, somebody else's account. */
const studioSpec = specs.find((d) => d.id === IDS.studio)!, careful = studioSpec.profiles!.find((p) => p.id === "p_careful")!;
studioSpec.profiles = [...studioSpec.profiles!, { ...careful, id: "p_second", name: "Careful, second login", account: "2" }];
Object.assign(studioSpec.chats.find((c) => c.chat.id === IDS.shortChat)!.chat, { profile_id: "p_careful", permission_mode: null });
studioSpec.chats.push(...namedChats(Date.now() / 1000));
/** Two chats of teammates at Studio, and an ordinary one on Laptop with the id of one of them. */
addReceived(studioSpec);
const laptopSpec = specs.find((d) => d.id === IDS.laptop)!;
laptopSpec.chats.push({ ...twin, chat: { ...twin.chat, id: TEAM_CHAT, title: "Glaze for the kiln door" } });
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
places[IDS.studio]!.cwd![NAMED.tree] = "/home/you/work/.worktrees/shop/wt-checkout";
/** The branch of "Bigger baskets" is one of the shop's checkouts, and that chat works in it. */
const basket = treeOf("/shop", TASK_BRANCH), shop = places[IDS.studio]!.repos!["/shop"]!;
shop.trees.push(basket); shop.branches.push(basket.branch);
places[IDS.studio]!.cwd![TASK_CHATS.worktree] = basket.path;
for (const [id, d] of world.desktops) places[id] ??= { repos: Object.fromEntries(d.spec.projects.map((p) => [p, repoOf(p)])) };
const projects = addProjects(world, places), profiles = addProfiles(world), cards = addCardDetails(world), butler = wake(world).studio, background = addBackground(world);
addDocs(world);
addReports(world);
demoChatManagement(world);
demoCopyMove(world, projects);
addDeviceRuns(world);
for (const [id, d] of world.desktops) git[id] ??= Object.fromEntries(d.spec.projects.map((p) => [p, gitRepoOf(p)]));
const gits = addGit(world, git), files = addFiles(world, demoFiles({ saves: true })), named = new MockNamedFiles(world.desktop(IDS.studio));
/** Studio's and Laptop's have one id. The folders are those of the projects' mock, so its switches count here too. */
const autos = addAutomations(world, Object.fromEntries(Object.entries(demoAutomations()).map(([id, d]) => [id, { ...d, cwds: {}, trees: {} }])));
const studioAutos = autos.get(IDS.studio)!;
/** Studio has flows, a review, a goal and work lists under way. The Git level is the Git mock's. */
const flows = addFlows(world)(IDS.studio);
/** Last: the automations' mock answers this route too. Its teammate's chat and hosted run are the ones Studio lists already. */
const bell = addNotices(world, undefined, { team: TEAM_CHAT, hosted: RUNS.done }).get(IDS.studio)!;
/** After every other mock that has a chat's brief: theirs stands, and only what lessons need is filled in. */
const lessons = addLessons(world).get(IDS.studio)!;
/** Studio has one of each; Laptop shows only the jobs that have a chat. */
const jobs = addRivendellJobs(world, demoRivendellJobs()).get(IDS.studio)!;
/** What Studio's Rivendell answers about a project's tasks. */
const tasks = addTasks(world).get(IDS.studio)!, shopBoard = tasks.boards["sample/shop"]!;
/** The mock's own turn of "One file it named", whose row changes without a new event. */
const oneNamed = world.desktop(IDS.studio)["chats"].get("f11e0003".padEnd(32, "c"))!.turns[0]!;
/** Two commands of the reading list run at Studio, and its turn waits for them. */
let waitsIn: string | null = null;

/** The next change of agent or profile takes this long: time to go back, leave or close the app. */
let slow = false;
const link: NodeLink = { ...world.link, async request(r) {
  if (slow && r.method === "POST" && /session\/profile$|api\/profiles$/.test(r.path)) { slow = false; await new Promise((ok) => setTimeout(ok, 20_000)); }
  return world.link.request(r);
} };

/** The sample desktops begin anew with the app, so by default what the phone keeps of their chats does too: drafts,
 *  its own chats and folders. The app itself keeps them (AsyncStorage). The switch does as well, to try a restart. */
const chats = new Map<string, string>(), ours = (k: string) => k.startsWith("mystical.sessions") || k.startsWith("mystical.pins") || k.startsWith("mystical.starts");
const KEEP = "mock-keep-chats";
let keeps = false;
const asked = AsyncStorage.getItem(KEEP).then((x) => { keeps = x === "1"; });
const memory = (k: string) => ours(k) && !keeps;
const storage: KeyValue = {
  async getItem(k) { await asked; return memory(k) ? chats.get(k) ?? null : AsyncStorage.getItem(`mock.${k}`); },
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

/** Replies to lose, once each. */
const armed = new Set<string>();
/** Asks for a chat's mode, or for the next times of a schedule; nothing is saved by it. */
const onlyReads = (r: { path: string; body?: unknown }) => r.path.endsWith("automations/preview") || r.path.endsWith("session/settings") && Object.keys(r.body as object).length === 1;

function Tools() {
  const { c } = useLook();
  const [, again] = useState(0);
  const act = (f: () => void) => () => { f(); again((n) => n + 1); };
  const flip = <T,>(set: Set<T>, x: T) => act(() => { if (!set.delete(x)) set.add(x); });
  const studio = world.desktop(IDS.studio), attic = world.desktop(IDS.attic), level = studio.device?.level ?? null;
  const sends = world.traffic.filter((r) => r.method === "POST" && !onlyReads(r)).map((r) => `${world.desktop(r.nodeId).spec.name} ${r.path.replace("/node/api/", "").replace(/[0-9a-f]{32}/, "…")}`);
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
        <PickRow kind="switch" label="Laptop doesn't answer" on={world.down.has("tailscale")} onPress={flip(world.down, "tailscale")} />
        <PickRow kind="switch" label="Attic server doesn't answer" on={world.down.has("cloudflare")} onPress={flip(world.down, "cloudflare")} />
        <PickRow kind="switch" label="Another machine answers for Laptop" on={world.impostors.has(IDS.laptop)} onPress={flip(world.impostors, IDS.laptop)} />
        <PickRow kind="switch" label="Studio has this phone on its list" on={!!level}
          onPress={act(() => { if (level) studio.removeDevice(); else world.pairNow(IDS.studio, DEMO_PAIRING.studio.grant); })} />
        <PickRow kind="switch" label="Laptop lets this phone do everything" on={world.desktop(IDS.laptop).device?.level === "admin"} onPress={act(() => world.desktop(IDS.laptop).setLevel(world.desktop(IDS.laptop).device?.level === "admin" ? "work" : "admin"))} />
        <PickRow kind="switch" label="Studio has lessons switched on" on={lessons.on} onPress={act(() => { lessons.on = !lessons.on; })} />
        <PickRow kind="switch" label="Attic server can't say a chat's mode" on={attic.lacks.has("session")} onPress={flip(attic.lacks, "session")} />
        {lose("Lose the reply to the next new chat", /api\/sessions$/)}
        {lose("Lose the reply to the next message", /api\/run$/)}
        {lose("Lose the reply to the next answer", /\/respond$/)}
        {lose("Lose the reply to the next pairing", "pair")}
        {lose("Lose the reply to the next change of agent or profile", /session\/profile$|api\/profiles$/)}
        {lose("Lose the reply to the next change of a chat's name, place or archive", /sessions\/[^/]+\/(retitle|lifecycle|move|duplicate)$/)}
        {lose("Lose the reply to the next change on a Butler's board", /api\/butler\//)}
        <PickRow kind="switch" label="Studio has its Experimental features on" on={studio.experimental} onPress={act(() => { studio.experimental = !studio.experimental; })} />
        <PickRow kind="switch" label="In 15 seconds, answer the Butler's first request at Studio" on={false} onPress={() => { setTimeout(() => studio.answerThere(butler.task(1).session!, "deny"), 15_000); }} />
        {lose("Lose the reply to the next queued prompt", /queue\/enqueue$/)}
        <PickRow kind="switch" label="The next change of agent or profile takes 20 seconds" on={slow} onPress={act(() => { slow = !slow; })} />
        <PickRow kind="switch" label="In 15 seconds, put the reading list on the second login" on={false} onPress={() => { setTimeout(() => Object.assign(studio["chats"].get(IDS.shortChat)!.chat, { profile_id: "p_second", permission_mode: null }), 15_000); }} />
        <PickRow kind="switch" label="In 15 seconds, remove the basket rules' worktree" on={false} onPress={() => { setTimeout(() => { const r = projects.get(IDS.studio)!.repos.get("/shop")!; r.trees = r.trees.filter((t) => t.branch !== "wt/checkout"); }, 15_000); }} />
        <PickRow kind="switch" label="Move the basket rules to the main checkout" on={false} onPress={act(() => projects.get(IDS.studio)!.moveChat(IDS.longChat, "/home/you/work/shop"))} />
        <PickRow kind="switch" label="Queue a prompt at Studio, in the reading list" on={false} onPress={act(() => { studio.queueThere(IDS.shortChat, "Queued at the desktop"); })} />
        <PickRow kind="switch" label="Queue a Butler update at Studio, in the reading list" on={false} onPress={act(() => { studio.queueThere(IDS.shortChat, "A helper finished", true); })} />
        {(["work", "run"] as const).map((to) => (
          <PickRow key={to} kind="switch" label={`In 30 seconds, lower Studio to ${to === "work" ? "Work" : "Run"}`} on={false} onPress={() => { setTimeout(() => studio.setLevel(to), 30_000); }} />
        ))}
        <PickRow kind="switch" label="In 30 seconds, take this phone off Studio's list" on={false} onPress={() => { setTimeout(() => studio.removeDevice(), 30_000); }} />
        <PickRow kind="switch" label="Keep drafts over a restart of the app" on={keeps} onPress={() => void keepChats(!keeps).then(() => again((n) => n + 1))} />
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
        <PickRow kind="switch" label="In 10 seconds, a new notice comes at Studio" on={false} onPress={() => { setTimeout(() => bell.add("done", IDS.editorChat), 10_000); }} />
        <PickRow kind="switch" label="In 15 seconds, the chat of the job 'Show the stock on the product page' is another job's" on={false} onPress={() => { setTimeout(() => jobs.refile(JOBS.sent, { request: "another" }), 15_000); }} />
        <PickRow kind="switch" label="A Rivendell project links the shop" on={tasks.boards["sample/shop"] === shopBoard} onPress={act(() => { tasks.boards["sample/shop"] = tasks.boards["sample/shop"] === shopBoard ? { projects: [], tasks: [] } : shopBoard; })} />
        <PickRow kind="switch" label="As the tasks are read next, the shop's link goes away" on={false} onPress={() => tasks.before("rivendell/tasks", () => { tasks.boards["sample/shop"] = { projects: [], tasks: [] }; })} />
        <PickRow kind="switch" label="Restart Studio" on={false} onPress={act(() => studio.restart())} />
        <PickRow kind="switch" label="Restart Attic server" on={false} onPress={act(() => attic.restart())} />
      </Group>
      <Label>What Studio lets this phone do</Label>
      <Group radio label="What Studio lets this phone do">
        {levels.map(([key, label], i) => <PickRow key={key} first={!i} label={label} on={level === key} disabled={!level} onPress={act(() => studio.setLevel(key))} />)}
      </Group>
      <Label>Files that were read</Label>
      <Txt size={13} color={c.txm} testID="mock-reads">{`Contents of files asked for: ${world.traffic.filter((r) => r.path.startsWith("/node/api/files/read")).length}`}</Txt>
      <Label>Agents that automations started at Studio</Label>
      <Txt size={13} color={c.txm} testID="mock-started">{studioAutos.started.length ? studioAutos.started.map((s) => `${s.by}, in ${s.folder}`).join("\n") : "None"}</Txt>
      <Label>Work that flows, reviews, goals and lists started at Studio</Label>
      <Txt size={13} color={c.txm} testID="mock-flows">{flows.started.length ? flows.started.map((s) => `${s.by}, ${s.mode ?? "mode not said"}`).join("\n") : "None"}</Txt>
      <Label>What was asked of Rivendell's jobs at Studio, but reading</Label>
      <Txt size={13} color={c.txm} testID="mock-jobs">{jobs.asked.length ? jobs.asked.join("\n") : "None"}</Txt>
      <Label>What Studio asked Rivendell about tasks</Label>
      <Txt size={13} color={c.txm} testID="mock-tasks">{[...tasks.asked, ...tasks.writes.map((w) => `Not a read: ${w}`)].join("\n") || "Nothing"}</Txt>
      <Label>Writes that left this phone</Label>
      <Txt size={13} color={c.txm} testID="mock-writes">{sends.length ? sends.join("\n") : "None"}</Txt>
    </>
  );
}

void profiles;
export const mock: Parts = { node: { link, pairing: world.pairing }, storage, picker, tools: () => <Tools />, unreleased: { git: PROPOSED } };
