/**
 * Pinned messages for the mock desktops of contract/mock. DEVELOPMENT AND TESTS ONLY.
 *
 * `withPins(specs)` gives Studio four chats before a world is made of them. `addPins(world)` stands in front
 * of each desktop's `handle` and answers GET and POST message-pins as bridge/message_pins.py does at
 * 89bc66d1, words and file paths included: answers.json, which the real handlers wrote, holds it to that.
 * PRIVATE marks what may never be in the pins on the phone. All content is invented.
 */
import type { Level, RunEvent, StoredEvent, Turn } from "../../shared/node/wire.ts";
import type { DesktopSpec, MockChat, MockDesktop, Reply } from "../mock/desktop.ts";
import { IDS } from "../mock/fixtures.ts";
import type { MockWorld } from "../mock/world.ts";

/** Of its own: the sample Butlers have the ids of only `a`s. */
const id = (n: number) => `b1de${n.toString(16).padStart(28, "0")}`;
export const PIN_CHATS = { mixed: id(1), long: id(2), adopted: id(3), telegram: id(4) } as const;
export const PRIVATE = "PRIVATE-PIN /home/kim/shop --token=abc";
/** A title no real desktop has: in a bundle it shows that the mock is in it. */
export const PIN_TITLE = "Pins of every kind";
export const turnOf = (chat: number, n: number): string => `b1d7${(chat * 0x1000 + n).toString(16).padStart(28, "0")}`;

const T0 = Date.UTC(2026, 11, 25, 8) / 1000;
const said = (text: string): RunEvent => ({ type: "text", text });
const result = (r: string, is_error?: unknown): RunEvent => ({ type: "result", result: r, cost: 0, elapsed: 3, ...(is_error === undefined ? {} : { is_error }) }) as RunEvent;
type Made = { prompt: string; events: RunEvent[] } & Partial<Turn>;
export function pinChat(n: number, title: string, turns: Made[], origin: string | null = "dashboard"): MockChat {
  const rows: Turn[] = [], events: StoredEvent[] = [];
  turns.forEach(({ events: es, ...t }, i) => {
    const turn: Turn = { id: turnOf(n, i + 1), seq: i, status: "done", started: T0 + i * 60, elapsed: 9, cost: 0, sent_by: null, attachments: [], ...t };
    rows.push(turn);
    es.forEach((e, k) => events.push({ ...e, seq: events.length, turn_id: turn.id, at: turn.started + k + 1 }));
  });
  return { chat: { id: id(n), title, project: "/shop", origin, created: T0, updated: T0 + turns.length * 60, asked: T0, archived: 0, agent: "claude", account: "", profile_id: null, node: "", permission_mode: "default", model: null, effort: null, overrides: [], ...({ device: null, team: null } as object) }, turns: rows, events };
}
/** By turn: 1 plain; 2 a question and an added message; 3 the same words twice; 4 to 7 no proven answer; 8 a device run's report; 9 a result nobody said before; 10 done, with a reason for failing beside it. */
export const MIXED: Made[] = [
  { prompt: `Sort the shelf ${PRIVATE}`, attachments: [`/srv/${PRIVATE}.png`], events: [said("I looked at the shelf."), { type: "tool", name: "Bash", summary: "ls", id: "t1" }, { type: "tool_done", id: "t1", ms: 3 }, said("The shelf is sorted."), result("The shelf is sorted.", false)] },
  { prompt: "Which jars?", events: [{ type: "question", request_id: "q1", questions: [{ header: "Jars", question: "Which jars go first?", options: [{ label: "Tall" }, { label: "Short" }] }] }, { type: "question_answered", request_id: "q1", answers: [{ header: "Jars", labels: ["Tall"] }] }, { type: "steer", text: "Leave the lids" }, said("Tall jars are first."), result("Tall jars are first.", false)] },
  { prompt: "Check twice", events: [said("Checked."), { type: "tool", name: "Bash", summary: "ls", id: "t2" }, { type: "tool_done", id: "t2" }, said("Checked."), result("Checked.", false)] },
  { prompt: "Fail plainly", status: "error", events: [said(`API Error ${PRIVATE}`), result(`API Error ${PRIVATE}`, true)] },
  { prompt: "Fail as an old desktop kept it", events: [said(`Broke ${PRIVATE}`), result(`Broke ${PRIVATE}`)] },
  { prompt: "Fail as delivered", status: "error", ...({ outcome: { code: "delivered", label: PRIVATE, detail: PRIVATE } } as object), events: [said(`Unknown ${PRIVATE}`), result(`Unknown ${PRIVATE}`, true)] },
  { prompt: "Stop halfway", events: [said("I began."), result("I began.", false), { type: "stopped" }] },
  { prompt: `The device run you sent finished ${PRIVATE}`, sent_by: "mystical:device", events: [said("I read it."), result("I read it.", false)] },
  { prompt: "Only a result", events: [result("Nobody said this before.", false)] },
  { prompt: "Done and failed", ...({ outcome: { code: "crashed", label: PRIVATE, detail: PRIVATE } } as object), events: [said("It holds."), result("It holds.", false)] },
];

export function withPins(specs: DesktopSpec[]): DesktopSpec[] {
  const long = Array.from({ length: 60 }, (_, i): Made => ({ prompt: `Shelf ${i + 1}`, events: [said(`Shelf ${i + 1} is done.`), result(`Shelf ${i + 1} is done.`, false)] }));
  specs.find((d) => d.id === IDS.studio)!.chats.push(pinChat(1, PIN_TITLE, MIXED), pinChat(2, "Sixty shelves", long),
    pinChat(3, "Begun in an editor", [{ id: "11111111-2222-3333-4444-555555555555", ...MIXED[1]! }, MIXED[2]!], "bridge"), pinChat(4, "Begun in Telegram", [MIXED[1]!], null));
  return specs;
}

const LEVELS: Level[] = ["run", "work", "admin"];
const no = (status: number, error: string): Reply => ({ status, body: { error } });
type Saved = { chat: string; turn: string; seq: number | null; n: number };

export class MockPins {
  /** Oldest first. A pin stays when its message goes, and isn't listed then. */
  saved: Saved[] = [];
  /** Runs once, right before the next POST is looked at: somebody else is faster. */
  beforeWrite: (() => void) | null = null;
  /** Sent in place of the next list, as it is. */
  odd: unknown = undefined;
  private n = 0;
  readonly desktop: MockDesktop;

  constructor(desktop: MockDesktop) {
    this.desktop = desktop;
    const inner = desktop.handle.bind(desktop);
    desktop.handle = (from, method, path, sent) => {
      const got = inner(from, method, path, sent), [bare = "", search = ""] = path.split("?", 2);
      if (got.status !== 501 || bare !== "/node/api/message-pins") return got; // whoever isn't let in heard that already
      const { level } = desktop.device!, body = (sent ?? {}) as Record<string, unknown>;
      if (LEVELS.indexOf(level) < 2) return no(403, `this device's access (${level}) doesn't include that`);
      if (desktop.lacks.has("message-pins")) return no(404, "not found");
      const c = this.chat(method === "GET" ? /(?:^|&)session=([^&]*)/.exec(search)?.[1] ?? "" : String(body.session_id ?? ""));
      if (!c || desktop.device!.kind !== "mine" || c.chat.origin?.startsWith("mirror:")) return no(404, "not found");
      if (method === "GET") { const { odd } = this; this.odd = undefined; return { status: 200, body: odd === undefined ? this.list(c) : odd }; }
      this.beforeWrite?.();
      this.beforeWrite = null;
      const { turn, seq, pinned } = body;
      if (typeof turn !== "string" || !turn || typeof pinned !== "boolean" || !("seq" in body) || (seq !== null && !(Number.isInteger(seq) && (seq as number) >= 0))) return no(400, "expected turn, event sequence or null, and pinned");
      return this.set(c.chat.id, turn, seq as number | null, pinned) ? { status: 200, body: { ok: true } } : no(404, "message not found");
    };
  }
  chat(chatId: string): MockChat | undefined { return (this.desktop["chats"] as Map<string, MockChat>).get(chatId); }
  /** As the POST does, or as somebody at the desktop. */
  set(chat: string, turn: string, seq: number | null, pinned: boolean): boolean {
    const c = this.chat(chat), at = this.saved.findIndex((p) => p.chat === chat && p.turn === turn && p.seq === seq);
    if (pinned && (!c || !message(c, turn, seq))) return false;
    if (pinned && at < 0) this.saved.push({ chat, turn, seq, n: ++this.n });
    if (!pinned && at >= 0) this.saved.splice(at, 1);
    return true;
  }
  private list(c: MockChat): object[] {
    return this.saved.filter((p) => p.chat === c.chat.id).sort((a, b) => b.n - a.n).flatMap((p) => message(c, p.turn, p.seq) ?? []);
  }
}
/** message_pins._resolve, without a Butler's quiet marker. */
function message(c: MockChat, turn: string, seq: number | null): object | null {
  if (seq === null) { const t = c.turns.find((x) => x.id === turn); return t ? { turn, seq, kind: "prompt", text: t.prompt, at: t.started, attachments: t.attachments ?? [] } : null; }
  const e = c.events.find((x) => x.seq === seq && x.turn_id === turn) as (StoredEvent & Record<string, any>) | undefined;
  if (!e || !["steer", "text", "result", "question"].includes(e.type)) return null;
  let text = e.type === "result" ? e.result : e.text, images: string[] = e.type === "steer" ? e.images ?? [] : [];
  if (e.type === "question") {
    const reply = c.events.find((x) => x.type === "question_answered" && x.turn_id === turn && x.request_id === e.request_id) as Record<string, any> | undefined, left = [...(reply?.answers ?? [])];
    text = e.questions.map((q: Record<string, any>) => {
      const lines = [q.question || q.header || "", ...(q.options ?? []).map((o: Record<string, any>) => `- ${[o.label, o.description].filter(Boolean).join(" — ")}`)];
      const i = left.findIndex((a) => a.header === q.header), a = i < 0 ? null : left.splice(i, 1)[0], words = a ? [(a.labels ?? []).join(", "), a.notes].filter(Boolean).join(" — ") : "";
      return [...lines, ...(words ? [`\n**Your answer**  \n${words}`] : [])].join("\n");
    }).join("\n\n");
    images = reply?.images ?? [];
  }
  return text || images.length ? { turn, seq, kind: e.type, text: text ?? "", at: e.at, attachments: images } : null;
}
export const addPins = (world: MockWorld): Map<string, MockPins> => new Map([...world.desktops].map(([key, d]) => [key, new MockPins(d)]));
