/**
 * Chats whose turns ended in every way, for the mock desktops of contract/mock. DEVELOPMENT AND TESTS
 * ONLY. `withEndings(specs)` gives Studio four chats before a world is made of them, and adds a first word
 * to the mock's scripts. All content is invented; PRIVATE marks what may never be on a screen.
 *
 * The mock sends no reason for a turn that fails while you watch, as a desktop from before outcomes.py.
 */
import type { RunEvent, StoredEvent, Turn } from "../../shared/node/wire.ts";
import type { DesktopSpec } from "../mock/desktop.ts";
import { IDS } from "../mock/fixtures.ts";
import { SCRIPTS } from "../mock/scripts.ts";

const id = (n: number) => n.toString(16).padStart(32, "f");
export const ENDING_CHATS = { every: id(1), signIn: id(2), phone: id(3), odd: id(4) } as const;
export const PRIVATE = "PRIVATE-WORDS /home/kim/shop --token=abc";

type Ended = { prompt: string; status?: Turn["status"]; events?: RunEvent[]; outcome?: unknown; runtime?: string; sent_by?: string };
const text = (t: string): RunEvent => ({ type: "text", text: t });
const error: RunEvent = { type: "error", message: PRIVATE };
const failed = (code: string, more: Partial<Ended> = {}): Ended => ({ prompt: `End as ${code}`, status: "error", events: [text("I read the basket first."), error], outcome: { code, label: PRIVATE, detail: PRIVATE }, ...more });

const EVERY: Ended[] = [
  ...["timeout", "auth", "credits", "overloaded", "context", "outdated", "silent", "failed", "interrupted", "stopped"].map((c) => failed(c)),
  failed("agent_login", { runtime: "acp:codex", outcome: { code: "agent_login", label: PRIVATE, detail: PRIVATE, agent: "codex" } }),
  failed("delivered", { events: [text("Here is the whole list of rules."), { type: "result", result: "Here is the whole list of rules.", cost: 0, elapsed: 4, is_error: false }] }),
  failed("empty", { events: [{ type: "background", id: "b1", state: "running", kind: "command", text: PRIVATE, command: PRIVATE }, { type: "question", request_id: "q1", questions: [{ question: "Which basket?", header: "Basket", options: [] }] }] }),
  failed("restarted"), { prompt: "Go on after the restart", sent_by: "mystical:resume", events: [text("I went on.")] },
  { prompt: "Stop halfway", events: [text("I began."), { type: "stopped" }] },
  failed("limit"),
];
const ODD: Ended[] = [
  failed("melted"), failed("crashed", { status: "done" }), failed("x", { outcome: "crashed" }), failed("x", { outcome: { code: 7 } }), failed("x", { outcome: ["crashed"] }),
  { prompt: "A word for a row that is new", status: "paused" as Turn["status"], events: [text("I began.")] }, failed("toString"),
  // The desktop calls any result it has no pattern for "delivered". The program says such an error as the agent's message too.
  failed("delivered", { events: [text("I looked at the prices."), text(PRIVATE), { type: "result", result: PRIVATE, cost: 0, elapsed: 4, is_error: true }] }),
  failed("delivered", { events: [text("I read the basket first."), { type: "result", result: PRIVATE, cost: 0, elapsed: 4, is_error: true }] }),
  failed("overloaded", { events: [text(`API Error: 529 Overloaded ${PRIVATE}`), { type: "result", result: `API Error: 529 Overloaded ${PRIVATE}` } as RunEvent] }),
];

export function withEndings(specs: DesktopSpec[]): DesktopSpec[] {
  SCRIPTS.broken = { about: "A turn that fails with a question open and a command in the background", steps: () => [
    { after: 400, emit: text("Starting.") }, { after: 300, emit: { type: "background", id: "b1", state: "running", kind: "command", text: "Build", command: "npm run build" } },
    { after: 3000, emit: error }, { after: 0, end: "error" }] };
  const started = Date.UTC(2026, 11, 25, 7) / 1000;
  const chat = (cid: string, title: string, turns: Ended[], origin = "dashboard"): DesktopSpec["chats"][number] => {
    const rows: Turn[] = [], events: StoredEvent[] = [];
    turns.forEach((t, i) => {
      const tid = cid.slice(0, 24) + (i + 1).toString(16).padStart(8, "0"), at = started + i * 60;
      rows.push({ id: tid, seq: i, prompt: t.prompt, status: t.status ?? "done", started: at, elapsed: 30, cost: 0, sent_by: t.sent_by ?? null, attachments: [],
        ...{ runtime: t.runtime ?? "claude:1", ...(t.outcome === undefined ? {} : { outcome: t.outcome }) } } as Turn);
      for (const e of t.events ?? []) events.push({ ...e, seq: events.length, turn_id: tid, at });
    });
    return { chat: { id: cid, title, project: "/shop", origin, created: started, updated: started + turns.length * 60, asked: started, archived: 0, branch: "main", agent: "claude", account: "", profile_id: null, node: "", missing: false, model: null, permission_mode: "default", effort: null }, turns: rows, events };
  };
  specs.find((d) => d.id === IDS.studio)?.chats.push(chat(ENDING_CHATS.every, "Turns that ended every way", EVERY), chat(ENDING_CHATS.signIn, "Ended: signed out", [failed("auth")]),
    chat(ENDING_CHATS.phone, "Ended: a crash, made on another phone", [failed("crashed")], `node:${"9".repeat(32)}`), chat(ENDING_CHATS.odd, "Ends that make no sense", ODD));
  return specs;
}
