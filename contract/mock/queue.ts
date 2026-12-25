/**
 * The prompt queue of a pretend desktop: bridge/queue_manager.py's PreviewQueue, rule for
 * rule, without its Butler and Rivendell parts beyond a row that can't be changed.
 *
 * Kept as odd as the real one: a remove or reorder that did nothing answers 200, a refused
 * "send now" still moves the prompt to the front, and any chat id gets a queue, a third
 * machine's included. contract/answers.json has the real answers these are held against.
 */
import type { QueueItem, QueueSnapshot, RowOp } from "../../shared/node/controls.ts";
import type { Reply } from "./desktop.ts";

interface Item {
  id: string; text: string; images: string[]; status: QueueItem["status"]; jobId: string | null; result: string | null; error: string | null;
  elapsed: number | null; created: number; started: number | null; automatic: boolean; sentBy: string | null; label: string | null;
}
interface Bucket { items: Item[]; paused: boolean; rev: number }

export interface QueueHands {
  now(): number;
  newId(): string;
  /** Start a turn. Its id, or null when the chat is busy or isn't there. */
  run(chatId: string, item: { text: string; images: string[]; sentBy: string | null }): string | null;
  /** Ask a turn to stop. */
  stop(jobId: string): void;
  /** Put it into the running turn. False: nothing took it. */
  steer(chatId: string, item: { text: string; images: string[]; sentBy: string | null; created: number }): boolean;
}

const OPS: RowOp[] = ["steer", "move", "remove", "rewrite", "bump", "reorder", "cancel", "retry"];
const AUTOMATIC = "That's a Butler update: Mystical queued it for the Butler, so it can't be changed, moved or cancelled. It goes to the Butler by itself.";
const STEER: Record<string, string> = {
  automatic: AUTOMATIC,
  gone: "That prompt isn't waiting in the queue any more: it already ran or was removed.",
  paused: "The queue is paused, so nothing was sent: resume it and the prompt runs next.",
  busy: "The running turn can't take a message right now (it's ending, or its agent has no mid-turn input): the prompt keeps its place and runs when that turn ends.",
};
const EDIT: Record<string, string> = {
  automatic: "That's a Butler update: Mystical queued it for the Butler, so it can't be changed.",
  gone: "That prompt isn't waiting any more: it already started or was removed. Your changes weren't saved.",
  changed: "That prompt was changed somewhere else since you opened it. Your changes weren't saved.",
  unsaved: "Mystical couldn't write the queue to disk, so your changes weren't saved.",
};

function refusal(it: Item | undefined, op: RowOp): string | null {
  if (!it) return "gone";
  if (it.automatic) return "automatic";
  const fits = op === "remove" ? it.status !== "running" : op === "cancel" ? it.status === "running"
    : op === "retry" ? it.status === "done" || it.status === "failed" : it.status === "queued";
  return fits ? null : "gone";
}
const row = (it: Item) => ({
  id: it.id, status: it.status, text: it.text, sel: [], width: 0, surface: it.automatic ? "butler" : "dashboard", model: null, effort: null, style: null, permission_mode: null,
  job_id: it.jobId, result: it.result, error: it.error, cost: it.elapsed === null ? null : 0, elapsed: it.elapsed, created: it.created, started: it.started,
  label: it.label, link: null, ref: null, files: it.images.length, automatic: it.automatic, can: OPS.filter((o) => !refusal(it, o)),
});

export class MockQueue {
  /** The disk is full: an edit answers 500 "unsaved". */
  diskFull = false;
  private readonly buckets = new Map<string, Bucket>();
  private readonly hands: QueueHands;
  constructor(hands: QueueHands) { this.hands = hands; }

  private of(sid: string): Bucket {
    let b = this.buckets.get(sid);
    if (!b) this.buckets.set(sid, b = { items: [], paused: false, rev: 0 });
    return b;
  }
  snapshot(sid: string): QueueSnapshot {
    const b = this.of(sid);
    return { session_id: sid, seq: b.rev, paused: b.paused, items: b.items.map(row) };
  }
  private advance(sid: string): void {
    const b = this.of(sid);
    if (b.paused || b.items.some((x) => x.status === "running")) return;
    const ready = b.items.filter((x) => x.status === "queued");
    const next = ready.find((x) => !x.automatic) ?? ready[0]; // a Butler's own row waits behind yours
    if (next) this.begin(sid, next);
  }
  private begin(sid: string, it: Item): boolean {
    const jobId = this.hands.run(sid, it);
    if (jobId) Object.assign(it, { status: "running", jobId, started: this.hands.now() });
    return !!jobId;
  }
  add(sid: string, text: string, images: string[] = [], automatic = false): string {
    const b = this.of(sid);
    const it: Item = { id: this.hands.newId(), text, images, status: "queued", jobId: null, result: null, error: null, elapsed: null, created: this.hands.now(), started: null,
      automatic, sentBy: automatic ? "mystical:butler-follow" : null, label: automatic ? text : null };
    b.items.push(it);
    this.advance(sid);
    b.rev++;
    return it.id;
  }
  /** A turn ended, one of the queue's or not. */
  ended(sid: string, jobId: string, ok: boolean, result: string | null, elapsed: number): void {
    const b = this.buckets.get(sid);
    if (!b) return;
    for (const it of b.items) {
      if (it.jobId === jobId && it.status === "running") Object.assign(it, ok ? { status: "done", result, elapsed } : { status: "failed", error: result || "run failed", elapsed });
    }
    this.advance(sid);
    b.rev++;
  }
  /** The queue is on disk, so it outlives a restart: what ran waits again, and goes first. */
  restarted(): void {
    for (const [sid, b] of this.buckets) {
      for (const it of b.items) if (it.status === "running") Object.assign(it, { status: "queued", jobId: null, started: null });
      if (b.items.some((x) => x.status === "queued")) { this.advance(sid); b.rev++; }
    }
  }
  pause(sid: string, paused: boolean): void {
    const b = this.of(sid);
    b.paused = paused;
    this.advance(sid);
    b.rev++;
  }

  private steer(sid: string, id: string): string {
    const b = this.of(sid), it = b.items.find((x) => x.id === id);
    const why = refusal(it, "steer");
    if (why || !it) return why ?? "gone";
    if (this.hands.steer(sid, it)) {
      b.items = b.items.filter((x) => x !== it);
      b.rev++;
      return "steered";
    }
    if (b.paused) return "paused";
    if (b.items.some((x) => x.status === "running")) return "busy";
    b.items = b.items.filter((x) => x !== it);
    this.toFront(b, it);
    const began = this.begin(sid, it);
    b.rev++;
    return began ? "started" : "busy";
  }
  private toFront(b: Bucket, it: Item): void {
    const first = b.items.findIndex((x) => x.status === "queued");
    b.items.splice(first < 0 ? b.items.length : first, 0, it);
  }

  /** POST queue/<op>. `images` are already saved; desktop.ts answers what comes before that. */
  handle(op: string, sid: string, body: Record<string, unknown>, images: string[] = []): Reply {
    const no = (status: number, error: string, more: object = {}): Reply => ({ status, body: { error, ...more } });
    const s = (k: string) => String(body[k] ?? "").trim();
    if (!sid) return no(400, "session required");
    const b = this.of(sid);
    const it = b.items.find((x) => x.id === s("item_id"));
    let why: string | null = null;
    if (op === "enqueue") {
      const id = this.add(sid, s("text"), images);
      return { status: 200, body: { item_id: id, ...this.snapshot(sid) } };
    }
    if (op === "steer") {
      const got = this.steer(sid, s("item_id"));
      return got in STEER ? no(409, STEER[got]!, { why: got }) : { status: 200, body: { sent: got, ...this.snapshot(sid) } };
    }
    if (op === "rewrite") {
      const text = s("text");
      if (!text) return no(400, "empty prompt");
      why = refusal(it, "rewrite");
      if (!why && it && text !== it.text) {
        if (body.was !== it.text) why = "changed";
        else if (this.diskFull) why = "unsaved";
        else {
          Object.assign(it, { text, created: this.hands.now(), sentBy: it.sentBy ?? "dashboard" });
          b.rev++;
        }
      }
      return why ? no(why === "unsaved" ? 500 : 409, EDIT[why]!, { why, ...this.snapshot(sid) }) : { status: 200, body: { saved: s("item_id"), ...this.snapshot(sid) } };
    }
    if (op === "remove") {
      why = refusal(it, "remove");
      if (!why) { b.items = b.items.filter((x) => x !== it); b.rev++; }
    } else if (op === "reorder") {
      const from = b.items.find((x) => x.id === s("from")), to = b.items.find((x) => x.id === s("to"));
      why = refusal(from, "reorder");
      if (!why && from && to?.status === "queued") {
        b.items = b.items.filter((x) => x !== from);
        const at = b.items.indexOf(to);
        b.items.splice(at < 0 ? b.items.length : at, 0, from);
        b.rev++;
      }
    } else if (op === "resume" || op === "pause") this.pause(sid, op === "pause");
    else if (op === "clear-done") {
      b.items = b.items.filter((x) => x.status === "queued" || x.status === "running");
      b.rev++;
    }
    else if (op === "bump") {
      why = refusal(it, "bump");
      if (!why && it) { b.items = b.items.filter((x) => x !== it); this.toFront(b, it); b.rev++; }
    } else if (op === "cancel") {
      why = refusal(it, "cancel");
      if (!why && it) {
        Object.assign(it, { status: "failed", error: "cancelled by user" });
        b.rev++;
        if (it.jobId) this.hands.stop(it.jobId);
      }
    } else if (op === "retry") {
      why = refusal(it, "retry");
      if (!why && it) {
        Object.assign(it, { status: "queued", jobId: null, result: null, error: null, elapsed: null, started: null, images: [] });
        this.advance(sid);
        b.rev++;
      }
    } else if (op === "move") {
      const to = s("to");
      why = !to || to === sid ? "gone" : refusal(it, "move");
      if (why) return no(409, STEER[why]!, { why });
      const d = this.of(to);
      b.items = b.items.filter((x) => x !== it);
      d.items.push(it!);
      this.advance(to);
      d.rev++;
      b.rev++;
    } else return no(404, "unknown queue op");
    return why === "automatic" ? no(409, AUTOMATIC, { why }) : { status: 200, body: this.snapshot(sid) };
  }
}
