/**
 * A pretend Butler on a pretend desktop, for development and checks.
 *
 * DEVELOPMENT AND TESTS ONLY, like contract/mock, which it extends without changing: it
 * wraps one MockDesktop's `handle`, so pairing, networks, lost replies and `traffic` stay
 * the world's own. What it doesn't know goes on to the desktop as before.
 *
 * A task's state is worked out from its chat's real mock turn, so a card answered on the
 * board, in the chat or "at the desktop" is one card. The refusals are the bridge's words
 * at 89bc66d1. As there, most board routes don't ask whose Butler it is (BUT-F2): the app
 * has to be stricter by itself, and a check can see whether it is.
 *
 * shortcut: a started recommendation or a requeued task becomes `queued` and stays there,
 * since no agent picks it up. Play it with `start()`.
 */
import type { Card, Turn } from "../../shared/node/wire.ts";
import type { Board, FollowUp, Pin, Rec, RetroItem, RetroView, Task, TaskState, Update } from "../../shared/butler/wire.ts";
import type { Clock } from "../mock/clock.ts";
import type { MockDesktop, Reply } from "../mock/desktop.ts";
import type { MockWorld } from "../mock/world.ts";

export interface MockTask {
  id: string; seq: number; title: string; brief: string; project: string; state: TaskState; session: string | null; after?: string; updated: number;
  steps?: [title: string, status: "completed" | "in_progress" | "pending", more?: { note?: string; substeps?: [title: string, status: "completed" | "in_progress" | "pending"][] }][];
  line?: string; note?: string; branch?: string; /** Its turn is over and it waits for these. */ wait?: { kind: "checks"; checks: { id: string; command: string; held_up?: "waiting" | "unreachable" }[]; then: string }; designs?: Record<string, unknown>[]; pr?: Task["pr"]; node_name?: string;
}
export interface ButlerSeed {
  /** The chat that is the Butler. It must be among the desktop's chats. */
  id: string; name: string; title: string; project: string; pinned: boolean;
  tasks: MockTask[]; updates: Update[]; recs: Rec[]; followups: FollowUp[]; retro: RetroView;
  /** Set aside in an earlier Retro, and due. */
  due?: { id: string; title: string }[];
  limits: Board["locks"]; overlap: { tasks: [seq: number, seq: number]; files: string[] }[];
}

/** The third machine of a Butler that runs elsewhere (`far`). A copy of its chat here has origin `mirror:` and this. */
export const ELSEWHERE = "e1".repeat(16);
const no = (status: number, error: string, more: object = {}): Reply => ({ status, body: { error, ...more } });
const ok = (body: unknown): Reply => ({ status: 200, body });
const over = (s: string) => s === "done" || s === "failed" || s === "cancelled";
const READS = /^butler(\/(updates|recs|followups|overlap|retro))?$/;
const WRITES = /^butler\/(task|read|recs\/(start|dismiss|note)|followup\/(save|resolve|defer|reopen)|retro\/(start|stop|item|send|drop)|pin)$/;

export class MockButler {
  readonly seed: ButlerSeed;
  private readonly d: MockDesktop;
  private readonly clock: Clock;
  private readonly plain: MockDesktop["handle"];
  /** The Butler's own machine doesn't answer: a Butler that lives on a third one. */
  away = false;
  /** Takes butler/retro/send and /drop, which name the very Retro. False: a desktop from before them. */
  exactRetro = true;
  /** Whether a sent Retro's message reaches the Butler. */
  tells = true;
  /** How far a sent Retro's message got, on its receipt and on the Retro. Undefined: a desktop that doesn't say. */
  delivery: unknown = undefined;
  private readonly over = new Map<string, RetroView>();
  /** How many pictures it sends with a Retro. Null: a desktop that doesn't say whether they would go. */
  pictureLimit: number | null = 8;
  /** What it says of a picture, by its path, when it isn't "ready". */
  readonly pictureStates: Record<string, string> = {};
  private readonly sent = new Map<string, { exact: string; body: Record<string, unknown> }>();
  /** Its chat is an ordinary one again. The board of its old tasks can still be read. */
  steppedDown = false;
  /** Its turns run on another machine: "new" before its first one, else the id it has there. */
  far: "new" | (string & {}) | null = null;

  constructor(d: MockDesktop, seed: ButlerSeed, clock: Clock, plain: MockDesktop["handle"]) {
    this.d = d; this.seed = seed; this.clock = clock; this.plain = plain;
  }

  // ── At the desktop ─────────────────────────────────────────────────────────

  task(seq: number): MockTask {
    const t = this.seed.tasks.find((x) => x.seq === seq);
    if (!t) throw new Error(`the mock Butler has no task #${seq}`);
    return t;
  }
  /** A task's agent gets a prompt; contract/mock/scripts.ts has what each first word does. */
  start(seq: number, prompt: string): string | null {
    const t = this.task(seq);
    if (!t.session) return null;
    this.change(seq, { state: "running" });
    return this.d.sendThere(t.session, prompt);
  }
  /** Someone at the desktop changes a task. */
  change(seq: number, to: Partial<MockTask>): void { Object.assign(this.task(seq), to, { updated: this.now() }); }

  // ── The port ───────────────────────────────────────────────────────────────

  private now(): number { return this.clock.now() / 1000; }
  /** A read with the desktop's own eyes: what its Butler sees whatever the phone may see. */
  private peek(path: string): { status: number; body: unknown } {
    const d = this.d, had = d.device, off = d.clockOff;
    d.device = { id: "the-desktop-itself", name: "", network: "both", level: "admin", kind: "mine" };
    d.clockOff = false;
    try { return this.plain({ deviceId: "the-desktop-itself", route: "lan" }, "GET", path, undefined); }
    finally { d.device = had; d.clockOff = off; }
  }
  private turn(t: MockTask): Turn | undefined { return t.session ? this.d.turnsOf(t.session).at(-1) : undefined; }
  private cards(t: MockTask): (Card & { job_id: string })[] {
    const turn = this.turn(t);
    if (over(t.state) || turn?.status !== "running") return [];
    const run = this.peek(`/node/api/run/${turn.id}?cursor=999999`);
    if (run.status !== 200) return [];
    return (run.body as { pending: Card[] }).pending.map(({ scopes: _s, detail: _d, ...c }) => ({ ...c, job_id: turn.id }));
  }

  private view(t: MockTask): object {
    const turn = this.turn(t), cards = this.cards(t);
    const live = t.state !== "running" ? t.state : cards.length ? "needs" : turn?.status === "running" ? "working" : t.wait ? "waiting" : "stopped";
    const steps = t.steps ?? [];
    return {
      id: t.id, seq: t.seq, title: t.title, brief: t.brief.slice(0, 400), project: t.project, project_name: t.project.split("/").pop(), node: "", node_name: t.node_name ?? "",
      after: t.after ?? null, state: t.state, live, session: t.session, session_title: t.title, note: t.note ?? "", created: t.updated - 600, started: t.session ? t.updated - 500 : null,
      label: ({ needs: "waits for you", working: "working…", stopped: "its turn ended", waiting: t.wait ? "Waiting for checks" : "waiting", queued: "starts when a slot frees" } as Record<string, string>)[live] ?? live,
      updated: Math.max(t.updated, turn?.started ?? 0), plan: steps.length ? { done: steps.filter((s) => s[1] === "completed").length, total: steps.length,
        steps: steps.map(([title, status, more], i) => ({ id: `s${i + 1}`, title, status, note: more?.note ?? "", substeps: (more?.substeps ?? []).map(([t2, s2]) => ({ title: t2, status: s2 })) })) } : null,
      cards, branch: t.branch ?? "", ahead: null, pr: t.pr ?? null, line: t.line ?? "", ...(t.wait && live === "waiting" ? { wait: t.wait } : {}), ...(t.designs ? { designs: t.designs } : {}),
    };
  }
  /** butler._stub_board: the same answer whatever was asked. */
  private stub(): object {
    return { butler: { id: this.seed.id, title: this.seed.title, since: null, by: null, busy: false, pinned: this.seed.pinned, name: this.seed.name }, tasks: [], counts: {}, needs: 0, max_running: 3, note: "It starts on its machine with your first message." };
  }
  private board(): object {
    const s = this.seed, open = s.followups.filter((f) => f.state === "open"), r = s.retro.retro;
    const lively = r && (r.state === "building" || r.state === "ready");
    const mine = open.find((f) => f.owes === "you");
    // butler_updates.summary: the newest unread one that isn't a plain message.
    const found = s.updates.filter((u) => !u.read && u.kind !== "note").sort((a, b) => b.id - a.id)[0];
    return {
      butler: { id: this.far ?? s.id, title: s.title, name: s.name, busy: false, pinned: s.pinned, since: this.steppedDown ? null : 1 }, counts: { working: 0, done: 0 }, tasks: s.tasks.map((t) => this.view(t)), max_running: 3,
      updates: { unread: new Set(s.updates.filter((u) => !u.read).map((u) => u.task)).size, ...(found ? { highlight: `#${found.task} · ${found.heading}` } : {}) },
      followups: this.owns() ? { yours: open.filter((f) => f.owes === "you").length, agents: open.filter((f) => f.owes === "agent").length, later: s.followups.filter((f) => f.state === "later").length, ...(mine ? { first: mine.title } : {}) } : null,
      locks: s.limits, retro: lively ? { id: r.id, seq: r.seq, state: r.state, total: s.retro.items.length, handled: s.retro.items.filter((i) => i.state !== "open").length, ...(s.due?.length ? { due: s.due } : {}) } : s.due?.length ? { due: s.due } : null,
      retro_off: "", health: { archived: 4 }, note: "",
    };
  }
  pin(): Pin {
    const s = this.seed, rows = s.tasks.map((t) => this.view(t) as { live: string });
    const n = (w: string) => rows.filter((r) => r.live === w).length, needs = n("needs");
    return { id: s.id, name: s.name, title: s.title, project: s.project, busy: false, remote: false, offline: this.away, working: n("working"), waiting: n("queued") + n("waiting"), needs,
      line: needs ? `${needs} waiting on you` : `${n("working")} working`, state: needs ? "ask" : n("working") ? "work" : "idle" };
  }
  /** _via_owns, for the parts that do ask it. */
  private owns(): boolean {
    const page = this.peek(`/node/api/sessions/${this.seed.id}?tail=1`).body as { session: { origin?: string } };
    const d = this.d.device, origin = page.session.origin ?? "";
    return !!d && (origin === `node:${d.id}` || (d.kind === "mine" && d.level === "admin" && !origin.startsWith("mirror:")));
  }

  read(sub: string, q: Map<string, string>): Reply {
    const s = this.seed;
    if (this.far === "new") return ok(this.stub());
    if ((sub === "butler/followups" || sub === "butler/overlap") && !this.owns()) return no(404, "not found");
    if (this.away) return no(503, "the Butler's machine doesn't answer", { offline: true });
    switch (sub) {
      case "butler": return ok(this.board());
      case "butler/updates": {
        const mode = q.get("mode"), words = (q.get("query") ?? "").toLowerCase(), before = Number(q.get("before")) || Infinity;
        const all = s.updates.filter((u) => u.id < before && (mode !== "unread" || !u.read) && (mode !== "reports" || u.kind === "report") && (mode !== "highlights" || (!u.read && u.kind !== "note"))
          && `${u.heading} ${u.body} ${u.title}`.toLowerCase().includes(words)).sort((a, b) => b.id - a.id);
        return ok({ items: all.slice(0, 24), ...(all.length > 24 ? { before: all[23]!.id } : {}) });
      }
      case "butler/recs": return ok(this.recs());
      case "butler/followups": {
        const skip = Number(q.get("skip")) || 0, done = s.followups.filter((f) => f.state === "resolved").sort((a, b) => b.at - a.at);
        return ok({ items: [...s.followups.filter((f) => f.state !== "resolved"), ...done.slice(skip, skip + 20)], resolved: done.length, skip, ...(done.length > skip + 20 ? { more: skip + 20 } : {}) });
      }
      case "butler/overlap": {
        const side = (seq: number) => { const t = this.task(seq); return { id: t.id, seq, title: t.title, state: t.state, session: t.session ?? "", node_name: "", branch: t.branch ?? "" }; };
        return ok({ pairs: s.overlap.map((o) => ({ tasks: o.tasks.map(side), count: o.files.length, same_checkout: false, notes: [], files: o.files.map((path) => ({ path })) })), unchecked: [] });
      }
      default: return ok(this.retro(q.get("retro") ?? ""));
    }
  }
  /** A short name for the Retro as it stands: any item, draft or its state makes it another. */
  private exact(): string {
    const { retro: r, items } = this.seed.retro;
    let h = 7;
    for (const ch of JSON.stringify([r?.id, r?.state, r?.lede, items.map(({ updated: _, ...i }) => i)])) h = (h * 31 + ch.charCodeAt(0)) % 4294967291;
    return `e${h}`;
  }
  private states(i: RetroItem): string[] { return Array.isArray(i.images) ? i.images.map((p) => this.pictureStates[p] ?? "ready") : []; }
  private pictures(): { count: number; limit: number; ready: boolean } | null {
    const limit = this.pictureLimit, all = this.seed.retro.items.flatMap((i) => this.states(i));
    return limit === null ? null : { count: all.length, limit, ready: all.length <= limit && all.every((x) => x === "ready") };
  }
  private retro(id = ""): RetroView {
    const { seed: s } = this, r = s.retro.retro;
    if (id && id !== r?.id) return this.over.has(id) ? { ...this.over.get(id)!, retro: this.told(this.over.get(id)!.retro!) } : { retro: null, items: [] };
    if (!r || !this.exactRetro) return s.retro;
    const pictures = this.pictures(), open = r.state === "building" || r.state === "ready", waits = (i: RetroItem) => !!s.tasks.find((t) => t.id === i.ref.task && (this.view(t) as { cards: { request_id: string }[] }).cards.some((c) => c.request_id === i.ref.request_id));
    return { ...s.retro, retro: { ...this.told(r), butler: this.far ?? s.id, ...(open && this.owns() ? { exact: this.exact(), ...(pictures ? { pictures } : {}) } : {}) },
      items: s.retro.items.map((i) => ({ ...i, ...(open && pictures && i.images?.length ? { pictures: this.states(i) } : {}), ...(i.ref.request_id ? { answerable: this.owns() && !this.far && waits(i), away: false } : {}) })) };
  }
  /** How far its message got, for one that is submitted, and only for a device that may send. */
  private told<T extends { state: string }>(r: T): T { return r.state === "submitted" && this.delivery !== undefined && this.owns() ? { ...r, delivery: this.delivery } : r; }
  private receipt(body: Record<string, unknown>): Record<string, unknown> {
    const at = (this.delivery as { state?: string } | null | undefined)?.state;
    return this.delivery === undefined ? body : { ...body, delivery: this.delivery, ...(at === "waiting" || at === "failed" ? { told: false, outcome: at === "waiting" ? "waiting" : "not_sent" } : {}) };
  }
  /** retro_replies.post, with the bridge's codes. Another machine's refusal is passed on without its code. */
  private end(what: string, b: Record<string, unknown>): Reply {
    const s = this.seed, r = s.retro.retro, refuse = (code: string, error: string, more: object = {}) => no(code === "nothing" ? 400 : 409, error, this.far ? {} : { code, ...more });
    if (!this.exactRetro) return no(403, "this device's access doesn't include that");
    if (!this.owns()) return no(404, "not found");
    if (![b.butler, b.retro, b.exact].every((x) => typeof x === "string" && x)) return no(400, "copy it from the Retro", { code: "invalid" });
    const had = this.sent.get(String(b.retro));
    if (had && what === "send") return had.exact === b.exact ? ok({ ...this.receipt(had.body), again: true }) : refuse("submitted", "already submitted, with other answers");
    if (had) return refuse("submitted", "already submitted");
    if (!r || r.id !== b.retro || b.butler !== (this.far ?? s.id)) return refuse("changed", "That retro was replaced by a newer one. Read it again.");
    if (r.state === "dismissed") return what === "drop" ? ok({ ok: true, again: true, retro: r.id }) : refuse("dismissed", "It was dismissed.");
    if (this.exact() !== b.exact) return refuse("changed", "This retro changed since you read it, so nothing was sent. Read it again.");
    if (what === "drop") { r.state = "dismissed"; return ok({ ok: true, retro: r.id }); }
    if (!s.retro.items.some((i) => i.state !== "open" || i.reply.trim())) return refuse("nothing", "Nothing to send yet.");
    const vague = s.retro.items.filter((i) => i.state === "answered" && !i.picks.length && !i.none && !i.reply.trim()).map((i) => i.id);
    if (vague.length) return refuse("undecided", "An item is marked answered with no clear answer in it.", { items: vague });
    const pictures = this.pictures(), had_ = s.retro.items.filter((i) => i.images?.length);
    if (pictures && pictures.count > pictures.limit) return refuse("picture_limit", "This machine sends at most so many pictures at once.", { items: had_.map((i) => i.id) });
    if (pictures && !pictures.ready) return refuse("pictures", "A picture is gone or isn't the one that was added.", { items: had_.filter((i) => this.states(i).some((x) => x !== "ready")).map((i) => i.id) });
    const body = { ok: true, retro: r.id, sent: "", cards: {}, missed: [], told: this.tells, ...(pictures ? { outcome: this.tells ? "sent" : "uncertain",
      pictures: { saved: pictures.count, sent: this.tells ? pictures.count : null, items: Object.fromEntries(had_.map((i) => [i.id, i.images!.length])) } } : {}) };
    this.sent.set(r.id, { exact: String(b.exact), body });
    r.state = "submitted";
    return ok(this.receipt(body));
  }
  private recs(): object { return { cards: [{ id: "card-1", rows: this.seed.recs }], can_start: true }; }

  write(sub: string, b: Record<string, unknown>): Reply {
    const s = this.seed, now = this.now(), id = String(b.id ?? "");
    if (sub.startsWith("butler/followup/") && !this.owns()) return no(404, "not found");
    if (this.away) return no(503, "the Butler's machine doesn't answer", { offline: true });
    if (this.far === "new" && sub !== "butler/pin") return no(409, "Send it a first message: it starts on its machine then.");
    const rec = s.recs.find((r) => r.id === id), follow = s.followups.find((f) => f.id === id);
    switch (sub) {
      case "butler/task": {
        const t = s.tasks.find((x) => x.id === b.task), to = String(b.state);
        if (!t) return no(400, `No task “${String(b.task)}”. Use butler_status for the board or butler_search_tasks for the archive.`);
        if (!["done", "failed", "cancelled", "queued"].includes(to)) return no(400, "state must be done, failed, cancelled or queued.");
        if (to === "queued" && t.state === "running") return no(400, "It is running: butler_tell it instead.");
        const turn = this.turn(t);
        if (to === "cancelled" && turn?.status === "running") this.stop(turn.id);
        Object.assign(t, { state: to as TaskState, updated: now, ...(to === "queued" ? { session: null, steps: [] } : {}) });
        return ok(this.board());
      }
      case "butler/read": {
        for (const u of s.updates) if ((b.ids as number[]).includes(u.id)) u.read = true;
        return ok({ ok: true });
      }
      case "butler/pin":
        if (this.steppedDown) return no(400, "This chat isn't a Butler.");
        s.pinned = b.on === true;
        return ok(this.far === "new" ? this.stub() : this.board());
      case "butler/recs/start": {
        const rows = (b.ids as string[]).map((x) => s.recs.find((r) => r.id === x));
        if (rows.some((r) => !r)) return no(400, "No such recommendation on this board.");
        const put = rows.find((r) => r!.state === "dismissed");
        if (put) return no(400, `You dismissed “${put.title}”: put it back first.`);
        // One already started stays the task it is: sent twice, it is filed once.
        for (const r of rows as Rec[]) if (r.state === "open") {
          const seq = Math.max(...s.tasks.map((t) => t.seq)) + 1;
          s.tasks.push({ id: `rec-task-${seq}`, seq, title: r.title, brief: r.brief, project: s.project, state: "queued", session: null, updated: now });
          r.state = "started";
          r.task = { seq, title: r.title, state: "queued", session: "", note: "" };
        }
        return ok(this.recs());
      }
      case "butler/recs/dismiss":
        if (!rec) return no(400, "No such recommendation on this board.");
        if (rec.state === "started") return no(400, "It was started: it is a task on the board now.");
        rec.state = b.on === false ? "open" : "dismissed";
        return ok(this.recs());
      case "butler/recs/note":
        if (!rec) return no(400, "No such recommendation on this board.");
        if (rec.state === "started") return no(400, "It started before this note was saved, so its agent didn't get it. Tell the task instead.");
        if (rec.note_rev !== b.rev) return no(409, "This note was changed somewhere else since you opened it.");
        rec.note = String(b.text); rec.note_rev++;
        return ok(this.recs());
      case "butler/followup/save": {
        const u = s.updates.find((x) => `${x.turn}:${x.seq}` === b.source);
        if (!u) return no(400, "That message isn't on this Butler's board.");
        const key = `saved-${u.id}`;
        if (s.followups.some((f) => f.id === key)) return ok({ ok: true, id: key, added: false });
        const t = this.task(u.task);
        s.followups.push({ id: key, kind: "saved", owes: b.owes === "you" ? "you" : "agent", state: "open", title: String(b.title), why: "", until: null, at: now, raised: now, result: null, again: false, back: false, in_retro: false,
          task: { seq: t.seq, title: t.title, session: t.session, archived: false }, asks: [{ session: u.session, turn: u.turn, seq: u.seq, quote: u.heading, at: u.at, task: u.task, by: "agent" }], changed: [] });
        return ok({ ok: true, id: key, added: true });
      }
      case "butler/followup/resolve": case "butler/followup/defer": case "butler/followup/reopen": {
        if (!follow) return no(400, "No such follow-up on this board.");
        const to = sub.split("/").pop();
        if (to === "reopen" ? follow.state === "open" : follow.state === "resolved") return no(400, to === "reopen" ? "It is open already." : "It is resolved already. Reopen it first.");
        follow.log = [...follow.log ?? [], { at: now, act: to === "resolve" ? "resolved" : to === "defer" ? "deferred" : "reopened", text: to === "resolve" ? String(b.result) : null, until: to === "defer" ? (b.until as number | null) ?? null : null }];
        Object.assign(follow, { at: now }, to === "resolve" ? { state: "resolved", result: String(b.result) } : to === "defer" ? { state: "later", until: b.until ?? null } : { state: "open", until: null, result: null });
        return ok({ ok: true, id, state: follow.state });
      }
      case "butler/retro/start": {
        const r = s.retro.retro;
        if (r) this.over.set(r.id, s.retro);
        if (!r || !["building", "ready"].includes(r.state)) s.retro = { retro: { id: `retro-${(r?.seq ?? 0) + 1}`, seq: (r?.seq ?? 0) + 1, state: "building", can_stop: true, lede: "", note: "" }, items: [], handled: 0, total: 0 };
        return ok(s.retro);
      }
      case "butler/retro/stop": {
        const r = s.retro.retro;
        if (!r || r.id !== b.retro || r.state !== "building") return no(400, "This review is no longer running.");
        Object.assign(r, { state: "ready", can_stop: false, note: "Stopped before it was done." });
        return ok(s.retro);
      }
      case "butler/retro/send": case "butler/retro/drop": return this.end(sub.slice(13), b);
      default: { // retro/item
        const r = s.retro.retro, it = s.retro.items.find((x) => x.id === b.item);
        if (!r || !it) return no(400, "No such item.");
        if (r.state !== "ready" && r.state !== "building") return no(400, `Retro #${r.seq} is ${r.state}.`);
        const set: Partial<RetroItem> = "later_until" in b ? { state: "later", later_until: String(b.later_until) } : { state: String(b.state), later_until: null, picks: (b.picks as number[]) ?? [], none: b.none === true, reply: String(b.reply ?? "") };
        Object.assign(it, set, { updated: now });
        s.retro.handled = s.retro.items.filter((i) => i.state !== "open").length;
        return ok(it);
      }
    }
  }
  private stop(jobId: string): void {
    const d = this.d, had = d.device;
    d.device = { id: "the-desktop-itself", name: "", network: "both", level: "admin", kind: "mine" };
    try { this.plain({ deviceId: "the-desktop-itself", route: "lan" }, "POST", `/node/api/run/${jobId}/interrupt`, {}); }
    finally { d.device = had; }
  }
}

/** _session_brief: the list says which chats are Butlers, and whose task a chat is. */
function named(r: Reply, butlers: MockButler[]): Reply {
  if (r.status !== 200) return r;
  const { sessions } = r.body as { sessions: { id: string }[] };
  return ok({ ...(r.body as object), sessions: sessions.map((c) => {
    const at = butlers.flatMap((b) => b.seed.tasks.filter((t) => t.session === c.id).map((t) => ({ butler: b.seed.id, title: b.seed.name, task: t.id, seq: t.seq })))[0];
    return { ...c, butler: butlers.some((b) => b.seed.id === c.id && !b.steppedDown), ...(at ? { butler_of: at } : {}) };
  }) });
}

/** Gives one desktop of a mock world its Butlers. Once per desktop, before anything is asked. */
export function attachButlers(world: MockWorld, desktopId: string, seeds: ButlerSeed[], clock: Clock): MockButler[] {
  const d = world.desktop(desktopId), plain = d.handle.bind(d);
  const butlers = seeds.map((s) => new MockButler(d, s, clock, plain));
  d.handle = (from, method, path, sent) => {
    const [bare = "", search = ""] = path.split("?", 2), sub = bare.replace(/^\/node\/api\//, "");
    const pins = method === "GET" && sub === "butlers", read = method === "GET" && READS.test(sub), write = method === "POST" && WRITES.test(sub);
    if (method === "GET" && sub === "sessions") return named(plain(from, method, path, sent), butlers);
    // The chat's own page has the stored column: JSON text for a Butler, null for any other chat. Never the list's boolean.
    const own = method === "GET" && butlers.find((b) => sub === `sessions/${b.seed.id}`);
    if (own) {
      const got = plain(from, method, path, sent), page = got.body as { session?: object };
      return got.status === 200 ? ok({ ...page, session: { ...page.session, ...(own.far ? { node: JSON.stringify({ id: ELSEWHERE }) } : {}), butler: own.steppedDown ? null : '{"since": 1}' } }) : got;
    }
    if (!bare.startsWith("/node/api/") || !(pins || read || write)) return plain(from, method, path, sent);
    // Who asks, from where and when is the desktop's to judge, in its own words.
    const info = plain(from, "GET", "/node/info", undefined);
    if (info.status !== 200) return info;
    const level = (info.body as { level: string }).level;
    // The list is admin's. The pin itself is let through at "run" (_RUN), like every other board write.
    if (pins && level !== "admin") return no(403, `this device's access (${level}) doesn't include that`);
    if (d.lacks.has("butler")) return no(404, "not found");
    if (!d.experimental) return no(409, "The experimental features are off. Turn them on in Settings.");
    if (pins) return ok({ butlers: butlers.filter((b) => b.seed.pinned).map((b) => b.pin()) });
    const q = new Map(search.split("&").filter(Boolean).map((p) => { const [k = "", v = ""] = p.split("="); return [k, decodeURIComponent(v)] as const; }));
    const body = (typeof sent === "object" && sent !== null ? sent : {}) as Record<string, unknown>;
    const b = butlers.find((x) => x.seed.id === (read ? q.get("session") : body.session_id));
    if (!b) return read && sub === "butler" ? ok({ butler: null, error: "This chat isn't a Butler." }) : no(400, "This chat isn't a Butler.");
    return read ? b.read(sub, q) : b.write(sub, body);
  };
  return butlers;
}
