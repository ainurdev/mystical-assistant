/**
 * The demo desktops of contract/mock, with a Butler on Studio (this phone manages it) and
 * one on Laptop (this phone only reads there). Everything here is invented.
 */
import type { FollowUp, Rec, RetroItem, Update } from "../../shared/butler/wire.ts";
import { DEMO_PAIRING, demoDesktops, IDS, createMockWorld, realClock, type DemoName, type DesktopSpec, type MockChat, type MockWorld, type MockWorldOptions } from "../mock/index.ts";
import type { Feature } from "../../shared/node/proposed.ts";
import { attachButlers, type ButlerSeed, type MockButler } from "./mock.ts";

const hex = (n: number) => n.toString(16).padStart(32, "b");
/** `butler` is Studio's, `laptopButler` Laptop's. `taskChats` are Studio's tasks #1 to #6, without #4. */
export const BUTLER_IDS = {
  butler: hex(1), laptopButler: hex(2), publish: hex(0x11), basket: hex(0x12), notes: hex(0x13), prices: hex(0x15), images: hex(0x16), laptopTask: hex(0x21),
} as const;

function chatRow(id: string, project: string, title: string, at: number, origin = "dashboard"): MockChat {
  return { chat: { id, title, project, origin, created: at, updated: at, asked: null, archived: 0, branch: "main", agent: "claude", account: "", profile_id: null, node: "", missing: false, model: null,
    permission_mode: "auto", effort: null, overrides: [] }, turns: [], events: [] };
}

function studio(at: number): ButlerSeed {
  const update = (id: number, task: number, session: string, kind: string, heading: string, body: string, read = false): Update =>
    ({ id, seq: id, session, turn: hex(0x1000 + id), task, at: at - 4000 + id * 60, title: ["", "Publish the spring page", "Settle the empty basket", "Read the old notes", "", "Round the prices", "Shrink the images"][task]!, kind, heading, body, read });
  const rec = (id: string, title: string, why: string, brief: string): Rec => ({ id, title, why, brief, flow: "", project: "/shop", node_name: "", after: "", state: "open", sources: [], origin: null, note: "", note_rev: 0, task: null });
  const follow = (id: string, owes: "you" | "agent", kind: string, title: string, why: string, seq: number, session: string): FollowUp => ({
    id, kind, owes, state: "open", title, why, until: null, at: at - 1800, raised: at - 1800, result: null, again: false, back: false, in_retro: false,
    task: { seq, title, session, archived: false }, asks: [{ session, turn: hex(0x1003), seq: 3, quote: title, at: at - 1800, task: seq, by: "agent" }], changed: [] });
  const item = (id: string, kind: string, title: string, body: string, labels: string[], ref: RetroItem["ref"] = {}): RetroItem => ({ id, retro: "retro-3", section: "choices", kind, title, body, why: "", ref,
    presets: labels.map((label, i) => ({ label, description: "", recommended: i === 0 })), state: "open", picks: [], none: false, reply: "", images: [], updated: at - 900 });
  return {
    id: BUTLER_IDS.butler, name: "Harbor release", title: "Get the harbor release out", project: "/shop", pinned: true,
    tasks: [
      { id: "task-publish", seq: 1, title: "Publish the spring page", brief: "Run the tests, then publish the spring page.", project: "/shop", state: "running", session: BUTLER_IDS.publish, updated: at - 60, branch: "feat/spring-page",
        steps: [["Write the page", "completed", { note: "The winter page is kept in old/winter." }], ["Run the tests", "in_progress", { substeps: [["The shop's own", "completed"], ["The payment page", "in_progress"]] }], ["Publish it", "pending"]] },
      { id: "task-basket", seq: 2, title: "Settle the empty basket", brief: "Decide what an empty basket shows and build it.", project: "/shop", state: "running", session: BUTLER_IDS.basket, updated: at - 50, branch: "fix/empty-basket" },
      { id: "task-notes", seq: 3, title: "Read the old notes", brief: "Read all sixty notes and list what still holds.", project: "/notes", state: "running", session: BUTLER_IDS.notes, updated: at - 40,
        steps: [["Read the notes", "in_progress"], ["List what holds", "pending"]] },
      { id: "task-guide", seq: 4, title: "Write the harbor guide", brief: "Turn the notes that hold into one guide.", project: "/notes", state: "waiting", session: null, after: "task-notes", updated: at - 40, note: "Starts after #3" },
      { id: "task-prices", seq: 5, title: "Round the prices", brief: "Round every price to cents.", project: "/shop", state: "done", session: BUTLER_IDS.prices, updated: at - 3000, branch: "fix/round-prices", line: "All totals match the old ones.",
        pr: { number: 12, url: "https://example.com/shop/pull/12", state: "open", draft: false, checks: { passed: 8, failed: 0, pending: 0 } } },
      { id: "task-images", seq: 6, title: "Shrink the images", brief: "Halve the size of the shop's pictures.", project: "/shop", state: "failed", session: BUTLER_IDS.images, updated: at - 2000, line: "The converter isn't installed." },
    ],
    updates: [
      update(1, 5, BUTLER_IDS.prices, "report", "Finding: two totals were a cent off", "The old page rounded each line, the new one rounds the total. Two of 400 baskets differed.\n\nBoth now round the total.", true),
      update(2, 6, BUTLER_IDS.images, "finding", "The image converter is missing", "Nothing was changed. Install it on Studio, or let me use the one the browser has."),
      update(3, 3, BUTLER_IDS.notes, "note", "Twelve notes read", "Nine still hold. Three talk about the pier that closed."),
      update(4, 1, BUTLER_IDS.publish, "finding", "Finding: the page has no way back", "Publishing replaces the winter page. A copy of it is kept in `old/winter`, so it can be put back by hand."),
    ],
    recs: [
      rec("rec-hours", "Show the opening hours on the page", "Three visitors asked for them last week.", "Add the harbor's opening hours under the map."),
      rec("rec-links", "Check the page for dead links", "The pier's page is gone.", "Open every link on the spring page and list the ones that fail."),
    ],
    followups: [
      follow("follow-converter", "you", "handoff", "Install the image converter on Studio", "Task #6 can't go on without it.", 6, BUTLER_IDS.images),
      follow("follow-photos", "agent", "promise", "Send the list of photos without a caption", "", 3, BUTLER_IDS.notes),
    ],
    retro: { retro: { id: "retro-3", seq: 3, state: "ready", can_stop: false, lede: "One page is about to go out. Two choices are yours.", note: "" }, handled: 0, total: 3, sections: [{ id: "choices", word: "Your choices" }],
      items: [
        item("item-winter", "choice", "Keep the winter page?", "It takes no room to speak of.", ["Keep it for a year", "Remove it"]),
        item("item-words", "text", "What should the guide be called?", "It goes on the harbor's front page.", []),
        item("item-card", "permission", "Task #1 waits for your OK", "It wants to run its tests.", [], { task: "task-publish", seq: 1, session: BUTLER_IDS.publish, request_id: "req-1" }),
      ] },
    limits: { unenforced: [], locks: [{ name: "tests", limit: 1, note: "One test run at a time", used: 1, over: 0, lost: [],
      held: [{ id: 1, session: BUTLER_IDS.publish, seq: 1, title: "Publish the spring page", label: "npm test", node_name: "", state: "held", granted: at - 120 }],
      waiting: [{ id: 2, session: BUTLER_IDS.basket, seq: 2, title: "Settle the empty basket", label: "npm test", node_name: "", state: "waiting", since: at - 60, position: 1 }] }] },
    overlap: [{ tasks: [1, 2], files: ["src/basket.ts", "src/page.ts"] }],
  };
}

const laptop = (at: number): ButlerSeed => ({
  id: BUTLER_IDS.laptopButler, name: "Checkout", title: "Finish the checkout", project: "/shop", pinned: true, updates: [], recs: [], followups: [], retro: { retro: null, items: [] }, limits: null, overlap: [],
  tasks: [{ id: "task-pay", seq: 1, title: "Try the payment page", brief: "Pay for one basket.", project: "/shop", state: "running", session: BUTLER_IDS.laptopTask, updated: at }],
});

export interface ButlerDemo { world: MockWorld; studio: MockButler; laptop: MockButler }
export type ButlerDemoOptions = MockWorldOptions & {
  paired?: DemoName[]; proposed?: Feature[];
  /** The phone made Laptop's Butler itself, so it may act on it at any level. */
  ownLaptopButler?: boolean;
};

/** The two Butlers' chats for the demo desktops, before a world is made of them. What it returns brings the Butlers to life in that world. */
export function withButlers(specs: DesktopSpec[], o: Pick<ButlerDemoOptions, "clock" | "deviceId" | "ownLaptopButler"> = {}): (world: MockWorld) => Omit<ButlerDemo, "world"> {
  const clock = o.clock ?? realClock, at = Math.floor(clock.now() / 1000), deviceId = o.deviceId ?? "f0".repeat(16);
  const a = specs.find((s) => s.id === IDS.studio)!, b = specs.find((s) => s.id === IDS.laptop)!;
  const S = studio(at), L = laptop(at);
  a.chats.push(chatRow(S.id, S.project, S.name, at), ...S.tasks.flatMap((t) => (t.session ? [chatRow(t.session, t.project, t.title, at)] : [])));
  b.chats.push(chatRow(L.id, L.project, L.name, at, o.ownLaptopButler ? `node:${deviceId}` : "dashboard"), ...L.tasks.map((t) => chatRow(t.session!, t.project, t.title, at)));
  b.experimental = true;
  return (world) => {
    const [one] = attachButlers(world, IDS.studio, [S], clock), [two] = attachButlers(world, IDS.laptop, [L], clock);
    one!.start(1, "approve the tests and the page");
    one!.start(2, "question about the empty basket");
    one!.start(3, "long read of the notes");
    two!.start(1, "approve the payment");
    return { studio: one!, laptop: two! };
  };
}

/** createDemoWorld() of contract/mock with Butlers in it: the same options, the same desktops, codes and chats. */
export function createButlerDemo(o: ButlerDemoOptions = {}): ButlerDemo {
  const specs = demoDesktops(o.proposed), live = withButlers(specs, o);
  const world = createMockWorld(specs, { latencyMs: 80, ...o });
  for (const n of Object.keys(DEMO_PAIRING) as DemoName[]) {
    const { grant, code } = DEMO_PAIRING[n];
    world.desktop(IDS[n]).openCode(grant, code, true);
    if ((o.paired ?? ["studio", "laptop"]).includes(n)) world.pairNow(IDS[n], grant);
  }
  return { world, ...live(world) };
}
/** For an app that only wants the world, where createDemoWorld() stood. */
export const createButlerWorld = (o: ButlerDemoOptions = {}): MockWorld => createButlerDemo(o).world;
