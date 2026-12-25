/**
 * Background commands for the mock desktops of contract/mock.
 *
 * DEVELOPMENT AND TESTS ONLY, as the rest of contract/. `addBackground(world)` stands in front of each
 * desktop's `handle`, so contract/mock stays as it is: who is let in, whose chat it is and every fault of
 * `world.lose` are the mock desktop's own. No command exists anywhere: they are words in a list, and
 * "stopping" one adds an event. backgroundControls.check.ts holds the answers to answers.json, which the
 * desktop's own code wrote.
 *
 * What runs is read from the turn's own list, so another part's `background` events count here too.
 */
import type { MockDesktop, Reply } from "../mock/desktop.ts";
import { IDS } from "../mock/fixtures.ts";
import type { MockWorld } from "../mock/world.ts";
import type { RunEvent } from "../../shared/node/wire.ts";

interface Task { id: string; text: string; command: string; notify: boolean }
type Job = NonNullable<ReturnType<MockDesktop["jobs"]["get"]>>;
export interface MockCommand { id: string; kind?: "command" | "monitor"; text?: string; command?: string }

/** How long a stop takes, and how long a turn with nothing left stays (runner.BG_SHELL_GRACE). */
export const STOP_MS = 600, GRACE_MS = 15_000;
const CAP_S = 7200;

export class MockBackground {
  /** Every answer about a command it took, in order. */
  readonly taken: string[] = [];
  /** Runs right after such an answer was taken in, before its reply: what else happens there meanwhile. */
  meanwhile: (() => void) | null = null;
  /** The agent's program takes nothing any more, as when it is just ending. */
  deaf = false;
  private readonly desktop: MockDesktop;
  private readonly due: { at: number; job: string; id: string }[] = [];

  constructor(desktop: MockDesktop) {
    this.desktop = desktop;
    const inner = desktop.handle.bind(desktop);
    desktop.handle = (from, method, path, sent) => {
      this.catchUp();
      const sub = path.split("?", 1)[0]!.replace("/node/api/", ""), body = (typeof sent === "object" && sent !== null ? sent : {}) as Record<string, unknown>;
      // A new prompt ends a wait (runner.end_bg_wait). The desktop looks at who asks first.
      if (method === "POST" && sub === "run" && desktop.device?.id === from.deviceId) this.newPrompt(String(body.session_id ?? ""));
      const got = inner(from, method, path, sent), job = desktop["jobs"].get(/^run\/([0-9a-f]+)/.exec(sub)?.[1] ?? ""), rid = String(body.request_id ?? "").trim();
      // The mock desktop has let it in and knows no such card: now it is this file's to answer.
      if (job && method === "POST" && sub.endsWith("/respond") && rid.startsWith("bg:") && got.status === 409) return this.answer(job, rid.slice(3), body);
      return job && got.status === 200 && typeof got.body === "object" ? { ...got, body: { ...got.body, waiting: this.waits(job) } } : got;
    };
  }
  private now(): number { return this.desktop["clock"].now(); }
  private live(chatId: string): Job | undefined { return [...this.desktop["jobs"].values()].find((j) => j.chat.chat.id === chatId && !j.exited); }
  private say(j: Job, e: RunEvent, at = this.now()): void { this.desktop["emit"](j, e, at / 1000); }
  private tasks(j: Job): Task[] {
    const open = new Map<string, Task>();
    for (const e of j.events as unknown as Record<string, unknown>[]) {
      const id = String(e.id ?? "");
      if (e.type === "background") open.set(id, { id, text: String(e.text), command: String(e.command), notify: false });
      if (e.type === "background_done") open.delete(id);
      if (e.type === "background_set" && open.has(id)) open.get(id)!.notify = e.notify === true;
    }
    return [...open.values()];
  }
  private waits(j: Job): boolean { return j.status !== "running" && !j.exited && this.tasks(j).length > 0; }
  private capMs(j: Job): number {
    const set = (j.events as unknown as Record<string, unknown>[]).filter((e) => e.type === "background_set" && typeof e.cap === "number").at(-1);
    return 1000 * Math.min(CAP_S, Number(set?.cap ?? CAP_S));
  }
  /** When its last event came. */
  private quietSince(j: Job): number { return 1000 * (j.chat.events.filter((e) => e.turn_id === j.id).at(-1)?.at ?? j.turn.started); }

  private catchUp(): void {
    this.desktop.turnsOf("");                       // plays the turns up to now
    const now = this.now();
    for (const d of this.due.splice(0).sort((a, b) => a.at - b.at)) {
      if (d.at > now) { this.due.push(d); continue; }
      const j = this.desktop["jobs"].get(d.job);
      if (j && !j.exited && this.tasks(j).some((t) => t.id === d.id)) this.say(j, { type: "background_done", id: d.id, state: "stopped", text: "" }, d.at);
    }
    for (const j of [...this.desktop["jobs"].values()]) {
      if (j.exited || j.status === "running" || j.steps.length) continue;
      const open = this.tasks(j), over = this.quietSince(j) + (open.length ? this.capMs(j) : GRACE_MS);
      if (over > now) continue;
      for (const t of open) this.say(j, { type: "background_done", id: t.id, state: "expired", text: "" }, over);
      this.desktop["end"](j, "done", over / 1000);
      const asked = open.filter((t) => t.notify);
      if (asked.length) this.desktop.queueThere(j.chat.chat.id, `Mystical stopped what you were waiting on: nothing had finished after ${Math.round(this.capMs(j) / 60_000)} min of waiting.`, true);
    }
  }
  private newPrompt(chatId: string): void {
    const j = this.live(chatId);
    if (!j || !this.waits(j) || !this.desktop["owns"](j.chat)) return;
    for (const t of this.tasks(j)) this.say(j, { type: "background_done", id: t.id, state: "replaced", text: "" });
    this.desktop["end"](j, "done", this.now() / 1000);
  }
  /** runner.Job.background, by way of the route. */
  private answer(j: Job, id: string, body: Record<string, unknown>): Reply {
    const task = this.tasks(j).find((t) => t.id === id), stop = body.behavior === "deny";
    const pick = (Array.isArray(body.answers) ? body.answers as Record<string, unknown>[] : []).find((a) => a.header === "notify");
    if (!task || j.exited || (stop && !pick && this.deaf)) return { status: 409, body: { error: "no such pending request" } };
    if (pick) this.say(j, { type: "background_set", id, notify: ((pick.labels ?? []) as unknown[]).includes("on") });
    else if (stop) this.due.push({ at: this.now() + STOP_MS, job: j.id, id });
    this.taken.push(pick ? `notice ${((pick.labels ?? []) as unknown[]).includes("on") ? "on" : "off"} ${id}` : `${stop ? "stop" : "nothing"} ${id}`);
    const f = this.meanwhile; this.meanwhile = null; f?.();
    return { status: 200, body: { ...this.desktop["snapshot"](j, Number(body.cursor) || 0), waiting: this.waits(j), noted: false } };
  }

  // ── At the desktop ─────────────────────────────────────────────────────────

  /** A turn in this chat that starts these commands. `answered`: the agent has said its piece and the turn waits for them. Its id. */
  start(chatId: string, commands: readonly MockCommand[], o: { answered?: boolean; capS?: number } = {}): string {
    this.catchUp();
    const j = this.live(chatId) ?? this.desktop["jobs"].get(this.desktop.sendThere(chatId, "Build it in the background") ?? "");
    if (!j) throw new Error(`no chat ${chatId} here`);
    j.steps = [];                                   // it says no more by itself
    this.say(j, { type: "text", text: "I start it in the background." });
    for (const c of commands) this.say(j, { type: "background", id: c.id, state: "running", kind: c.kind ?? "command", text: c.text ?? "", command: c.command ?? "" });
    if (o.capS) this.say(j, { type: "background_set", cap: o.capS });
    if (o.answered) this.answered(j.id);
    return j.id;
  }
  /** The agent gives its answer. */
  answered(jobId: string): void {
    const j = this.desktop["jobs"].get(jobId)!;
    this.say(j, { type: "result", result: "I'll go on when it has ended.", cost: 0, elapsed: 4, is_error: false });
    j.status = j.turn.status = "done";
  }
  /** A command ends by itself. The agent wakes, so the turn is at work again. */
  finish(jobId: string, id: string, state: "completed" | "failed" = "completed"): void {
    const j = this.desktop["jobs"].get(jobId)!;
    this.say(j, { type: "background_done", id, state, text: state === "failed" ? "Exit code 1" : "Exit code 0" });
    j.status = j.turn.status = "running";
  }
  /** Somebody at the desktop ticks the line, or presses Stop. */
  there(jobId: string, id: string, what: "on" | "off" | "stop"): void {
    this.answer(this.desktop["jobs"].get(jobId)!, id, what === "stop" ? { behavior: "deny" } : { answers: [{ header: "notify", labels: what === "on" ? ["on"] : [] }] });
  }
}

/** Gives every desktop of a mock world its background commands. Call it once, after the parts that add turns. */
export function addBackground(world: MockWorld): ReadonlyMap<string, MockBackground> {
  return new Map([...world.desktops].map(([id, d]) => [id, new MockBackground(d)]));
}
/** Two that run at Studio, in the reading list: one with a name, one the agent gave none. */
export function demoBackground(there: ReadonlyMap<string, MockBackground>): string {
  return there.get(IDS.studio)!.start(IDS.shortChat, [{ id: "demo1", text: "Build the shop", command: "invented-build --all" }, { id: "demo2", kind: "monitor", text: "invented-watch /home/you/work", command: "invented-watch /home/you/work" }], { answered: true });
}
