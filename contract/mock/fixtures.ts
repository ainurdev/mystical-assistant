/**
 * Invented desktops and chats, made by code so a 2,600-event chat costs no bytes here.
 * Names, paths, hosts (example.com, private ranges) and codes belong to nobody.
 */
import type { Profile } from "../../shared/node/controls.ts";
import type { Feature } from "../../shared/node/proposed.ts";
import type { RunEvent, StoredEvent, Turn } from "../../shared/node/wire.ts";
import type { DesktopSpec, Grant, MockChat } from "./desktop.ts";
import { addSendTargets } from "../projects/sendMock.ts";
import { createMockWorld, type MockWorld, type MockWorldOptions } from "./world.ts";

/** Seconds since the epoch: 25 December 2026, 08:00 UTC. */
const T0 = Date.UTC(2026, 11, 25, 8) / 1000;
const hex = (n: number) => n.toString(16).padStart(32, "c");

function chat(n: number, project: string, title: string, origin: string, turns: { prompt: string; events: RunEvent[] }[], ago: number): MockChat {
  const id = hex(n), started = T0 - ago;
  const rows: Turn[] = [], events: StoredEvent[] = [];
  turns.forEach((t, i) => {
    const tid = hex(n * 0x10000 + i + 1), at = started + i * 60;
    rows.push({ id: tid, seq: i, prompt: t.prompt, status: "done", started: at, elapsed: 30, cost: 0, sent_by: null, attachments: [] });
    t.events.forEach((e, k) => events.push({ ...e, seq: events.length, turn_id: tid, at: at + k }));
  });
  const last = started + turns.length * 60;
  return { chat: { id, title, project, origin, created: started, updated: last, asked: last - 60, archived: 0, branch: "main", agent: "claude", account: "", profile_id: null, node: "", missing: false, model: null, permission_mode: "auto", effort: null, overrides: [] }, turns: rows, events };
}

const answer = (result: string): RunEvent => ({ type: "result", result, cost: 0, elapsed: 30, is_error: false });
const short = (prompt: string, result: string): { prompt: string; events: RunEvent[] } => ({ prompt, events: [{ type: "text", text: "Looking at it now." }, answer(result)] });

/** 130 turns of 20 events: 2,600, the size the plan measures with. */
const longTurns = () => Array.from({ length: 130 }, (_, i) => ({
  prompt: `Part ${i + 1}: move the next group of basket rules`,
  events: [
    { type: "thinking", ms: 1200, text: `Which rules belong to group ${i + 1}?` },
    { type: "text", text: `Group ${i + 1} holds the rules for discounts, rounding and stock.` },
    ...Array.from({ length: 8 }, (_, k): RunEvent[] => [
      { type: "tool", id: `t${k}`, name: k % 2 ? "Edit" : "Bash", summary: k % 2 ? `src/rules/${i}-${k}.ts` : `npm test -- rules/${i}-${k}` },
      k % 2 ? { type: "tool_done", id: `t${k}`, ms: 30, patch: ["@@ -1,2 +1,2 @@", "-const round = Math.floor;", "+const round = Math.round;"] }
        : { type: "tool_done", id: `t${k}`, ms: 900, is_error: false, output: `ok rules/${i}-${k}\n`.repeat(60) },
    ]).flat(),
    { type: "text", text: "The tests pass with the new files.\n\n- One rule per file\n- No change in totals" },
    answer(`Moved group ${i + 1}. All tests pass.`),
  ] as RunEvent[],
}));

export const IDS = {
  studio: "5d10aaaa".padEnd(32, "1"), laptop: "1ab0bbbb".padEnd(32, "2"), attic: "a771cccc".padEnd(32, "3"), tower: "70e2dddd".padEnd(32, "4"),
  longChat: hex(1), shortChat: hex(2), editorChat: hex(3), mirrorChat: hex(4), laptopChat: hex(5), towerChat: hex(6), archivedChat: hex(7),
} as const;

const profile = (id: string, name: string, mode: string, agent = "claude"): Profile => ({ id, name, agent, account: "", model: "", mode, effort: "" });
/** On Studio nothing uses them until picked. Laptop starts its new chats in /shop on the first. */
const PROFILES = [profile("p_careful", "Careful", "default"), profile("p_plain", "No mode of its own", ""), profile("p_free", "Hands off", "bypassPermissions"), profile("p_codex", "Codex", "ask", "codex")];

export type DemoName = "studio" | "laptop" | "attic" | "tower";

/** What to type in the pairing screen. The demo's codes work again and again; real ones don't. */
export const DEMO_PAIRING: Record<DemoName, { address: string; code: string; grant: Grant }> = {
  studio: { address: "192.168.1.20", code: "STUD-ABCD-EFGH-JKLM", grant: { network: "both", level: "admin", kind: "mine" } },
  laptop: { address: "100.101.4.7", code: "LAPT-ABCD-EFGH-JKLM", grant: { network: "tailscale", level: "work", kind: "mine" } },
  attic: { address: `https://attic.example.com/node/cf#${"mock-route-token".padEnd(43, "_")}`, code: "ATTC-ABCD-EFGH-JKLM", grant: { network: "cloudflare", level: "run", kind: "guest" } },
  tower: { address: "192.168.1.31", code: "TWER-ABCD-EFGH-JKLM", grant: { network: "lan", level: "admin", kind: "mine" } },
};

export function demoDesktops(proposed?: Feature[]): DesktopSpec[] {
  const third = "9".repeat(32);
  const mirror = chat(4, "/shop", "Listed from another machine", `mirror:${third}`, [short("How is the build?", "It passes.")], 7200);
  mirror.chat.mirror = { node: third, origin: "dashboard", project: "/shop" };
  const old = chat(7, "/shop", "Compare the payment pages", "dashboard", [short("Which payment page is shorter?", "The one with the basket on the side.")], 900000);
  old.chat.archived = 1;
  return [
    { id: IDS.studio, name: "Studio", addresses: { lan: "192.168.1.20", tailscale: "100.101.4.2" }, ...(proposed ? { proposed } : {}),
      experimental: true, profiles: PROFILES,
      projects: ["/shop", "/notes", "/labs/weather"], names: { "/shop": "Shop" },
      chats: [
        chat(1, "/shop", "Split the basket rules", "dashboard", longTurns(), 9000),
        chat(2, "/notes", "Tidy the reading list", "dashboard", [short("Sort the reading list by author", "Sorted 41 entries.")], 3600),
        chat(3, "/labs/weather", "Fix the wind arrow", "vscode", [short("The arrow points the wrong way", "It showed where the wind goes. Now it shows where it comes from.")], 86400),
        mirror, old,
      ] },
    { id: IDS.laptop, name: "Laptop", addresses: { tailscale: "100.101.4.7" }, projects: ["/shop"], profiles: PROFILES, projectDefaults: { "/shop": "p_careful" },
      chats: [chat(5, "/shop", "Try the new checkout", "dashboard", [short("Start the checkout page", "It opens on port 5173.")], 1800)] },
    { id: IDS.attic, name: "Attic server", addresses: { cloudflare: DEMO_PAIRING.attic.address }, projects: ["/backups"], chats: [] },
    { id: IDS.tower, name: "Old tower", build: "baseline", addresses: { lan: "192.168.1.31" }, projects: ["/archive"],
      chats: [chat(6, "/archive", "List the old photos", "dashboard", [short("How many photos are there?", "There are 1,204.")], 500000)] },
  ];
}

/**
 * Four desktops: Studio (home network and Tailscale, manages), Laptop (Tailscale, reads the
 * owner's chats), Attic server (Cloudflare, as a guest) and Old tower (a desktop from before
 * per-device access). Studio and Laptop start out paired unless `paired` says otherwise.
 * `proposed` gives Studio the changes no real desktop has.
 */
export function createDemoWorld(o: MockWorldOptions & { paired?: DemoName[]; proposed?: Feature[] } = {}): MockWorld {
  const world = createMockWorld(demoDesktops(o.proposed), { latencyMs: 80, ...o });
  for (const n of Object.keys(DEMO_PAIRING) as DemoName[]) {
    const { grant, code } = DEMO_PAIRING[n];
    world.desktop(IDS[n]).openCode(grant, code, true);
    if ((o.paired ?? ["studio", "laptop"]).includes(n)) world.pairNow(IDS[n], grant);
  }
  addSendTargets(world);
  return world;
}
