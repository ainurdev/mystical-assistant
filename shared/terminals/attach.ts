/**
 * One terminal on a phone's screen: attached, let go of, and attached again.
 *
 * The shell runs on the desktop and goes on whatever happens here. So a dropped link is
 * "waiting" or "lost", never "ended"; "ended" is only what the desktop itself said. Each attach
 * starts a new screen from what the desktop kept, and it alone is repeated by itself: reading
 * again changes nothing there.
 *
 * Keys go out while the phase is "live" and at no other time. There is no queue: `type` says false and the
 * words stay with whoever holds them. Keys sent just before a link dropped may or may not have
 * arrived. They are never sent again; `unsure` says to look first.
 *
 * Size: a terminal has one, for all its windows. `fit` true says this phone's to the desktop. When
 * another window shows it too, the phone starts with fit false, keeps that terminal's own size and
 * lets a person choose.
 */
import { problemOf } from "../node/index.ts";
import { isTerminalId, refusalOf, type Size, type Terminal, type TerminalProblem } from "./client.ts";
import { badLine, ctrlText, keyText, message, type Key } from "./keys.ts";
import { Screen, type Shot } from "./screen.ts";
import type { StreamEnd, TerminalStream, TerminalStreams } from "./stream.ts";
import { CHANNEL, CLOSE } from "./wire.ts";

export type Phase =
  /** Not attached: not yet, or let go of (the app went to the background). */
  | { k: "off" }
  | { k: "connecting" }
  /** What the desktop kept is coming in. */
  | { k: "replay" }
  | { k: "live" }
  /** The link went. It tries again by itself. */
  | { k: "waiting"; problem: TerminalProblem | null }
  /** The link went and it stopped trying. `attach` tries again. */
  | { k: "lost"; problem: TerminalProblem | null }
  /** The desktop, or this phone's own check, won't have it. It doesn't try again by itself. */
  | { k: "refused"; problem: TerminalProblem }
  /** "exited": the shell ended. "gone": not there, or not this phone's any more. For good. */
  | { k: "ended"; why: "exited" | "gone" };

export interface AttachedState {
  phase: Phase;
  shot: Shot;
  size: Size;
  fit: boolean;
  /** Keys went out shortly before the link dropped, or nothing came back since. */
  unsure: boolean;
  /** What is shown is from before the link went. */
  old: boolean;
  /** Counts the connections: another number is another one. */
  link: number;
}
export interface Attached {
  readonly nodeId: string;
  readonly id: string;
  get(): AttachedState;
  subscribe(fn: () => void): () => void;
  attach(): void;
  /** Lets go. The shell goes on, and the text stays here to look at. */
  detach(): void;
  /** What this phone has room for. */
  room(size: Size): void;
  setFit(fit: boolean): void;
  /** Characters as typed, no line breaks. False: nothing was sent. */
  type(text: string): boolean;
  /** A line and Enter, as one message: it arrives whole or not at all. */
  line(text: string): boolean;
  key(key: Key, times?: number): boolean;
  ctrl(ch: string): boolean;
  /** A person looked at the screen. */
  seen(): void;
}
export interface Timer { after(ms: number, fn: () => void): () => void }

/** Tries after a drop, 0.3 s and doubling to 4 s: as the desktop's own window does. */
export const TRIES = 6;
/** A link that held this long starts the count again. */
const HELD_MS = 10_000;
/** Keys sent this long ago, with output since, arrived. Output alone proves little: it may be another program's. */
const LANDED_MS = 5000;
/** Screen updates are gathered this long, so a flood of output isn't a flood of drawing. */
const DRAW_MS = 50;

const clock = globalThis as unknown as { setTimeout(f: () => void, ms: number): unknown; clearTimeout(id: unknown): void };
export const realTimer: Timer = { after(ms, fn) { const t = clock.setTimeout(fn, ms); return () => clock.clearTimeout(t); } };

export function createAttached(streams: TerminalStreams, terminal: Pick<Terminal, "nodeId" | "id" | "cols" | "rows">, o: { fit?: boolean; timer?: Timer } = {}): Attached {
  const { nodeId, id } = terminal, timer = o.timer ?? realTimer, heard = new Set<() => void>();
  let screen = new Screen(terminal.cols, terminal.rows), phase: Phase = { k: "off" }, fit = o.fit ?? true, room: Size | null = null, own: Size = { cols: terminal.cols, rows: terminal.rows };
  let unsure = false, keysOut = false, heardBack = false, old = false, tries = 0, link = 0, stream: TerminalStream | null = null;
  let stopTry = () => {}, stopHeld = () => {}, stopLanded = () => {}, stopDraw: (() => void) | null = null, state: AttachedState | null = null;

  const tell = () => { stopDraw?.(); stopDraw = null; state = null; for (const fn of [...heard]) fn(); };
  const soon = () => { stopDraw ??= timer.after(DRAW_MS, tell); };
  const to = (p: Phase) => { phase = p; tell(); };
  const size = (): Size => (fit && room ? room : own);

  function saySize(): void {
    const s = size();
    screen.resize(s.cols, s.rows);
    // Held back, a new shell would start by itself after 3 s, at the size it was made with.
    if (fit && room) { own = room; stream?.send(message(CHANNEL.control, JSON.stringify({ type: "resize", ...room }))); }
  }

  /** The link is going: what of the keys that just went out? */
  function doubt(): void { stopLanded(); if (keysOut) unsure = true; keysOut = false; }

  function drop(): void {
    stopTry(); stopHeld();
    const s = stream;
    stream = null;
    s?.close();
  }

  function open(): void {
    drop();
    if (!isTerminalId(id)) return to({ k: "refused", problem: { kind: "invalid", message: "that isn't a terminal's id" } });
    to({ k: "connecting" });
    heardBack = false;
    link++;
    let mine: TerminalStream | null = null, replayed = false;
    const here = () => mine !== null && stream === mine;
    mine = stream = streams.open({ nodeId, path: `/node/term/${id}?replay=1` }, {
      opened() { if (here()) saySize(); },
      output(bytes) {
        // Before the desktop said what it is, nothing is shown.
        if (!here() || !replayed) return;
        screen.write(bytes);
        heardBack = true;
        soon();
      },
      control(text) {
        if (!here()) return;
        const type = kindOf(text);
        if (type === "replay") {
          const s = size();
          screen = new Screen(s.cols, s.rows);
          replayed = true; old = false;
          to({ k: "replay" });
        } else if (type === "live" && replayed) {
          stopHeld = timer.after(HELD_MS, () => { tries = 0; });
          to({ k: "live" });
        }
      },
      ended(end) {
        if (!here()) return;
        stream = null;
        stopHeld();
        doubt();
        old = screen.shot().rows.some((r) => r.runs.length > 0);
        after(end);
      },
    });
  }

  function after(end: StreamEnd): void {
    if (end.why === "closed" && end.code === CLOSE.exited) { unsure = old = false; return to({ k: "ended", why: "exited" }); }
    if (end.why === "closed" && end.code === CLOSE.gone) return to({ k: "ended", why: "gone" });
    if (end.why === "closed" && end.code === CLOSE.refused) return to({ k: "refused", problem: { kind: "access", message: end.reason || "it doesn't let this phone use that terminal" } });
    let problem: TerminalProblem | null = null;
    if (end.why === "refused") {
      problem = refusalOf(end.status, end.body, false);
      if (end.status === 404) return to({ k: "ended", why: "gone" });
    } else if (end.why === "failed") problem = problemOf({ code: end.code, message: end.message }, false);
    if (problem && problem.kind !== "unreachable" && problem.kind !== "desktop") return to({ k: "refused", problem });
    if (tries >= TRIES) return to({ k: "lost", problem });
    stopTry = timer.after(Math.min(4000, 300 * 2 ** tries++), open);
    to({ k: "waiting", problem });
  }

  function send(text: string): boolean {
    if (phase.k !== "live" || !stream || !text) return false;
    // Set before: the link may go while this is handed over.
    const was: boolean = keysOut;
    keysOut = true; heardBack = false;
    const mine = stream, gone = !mine.send(message(CHANNEL.keys, text));
    if (stream !== mine) return !gone;
    if (gone) { keysOut = was; return false; }
    stopLanded();
    const check = () => { if (heardBack) keysOut = false; else stopLanded = timer.after(LANDED_MS, check); };
    stopLanded = timer.after(LANDED_MS, check);
    return true;
  }

  return {
    nodeId, id,
    get: () => state ??= { phase, shot: screen.shot(), size: { cols: screen.cols, rows: screen.rows }, fit, unsure, old, link },
    subscribe(fn) { heard.add(fn); return () => { heard.delete(fn); }; },
    attach() {
      if (phase.k === "ended" || phase.k === "connecting" || phase.k === "replay" || phase.k === "live") return;
      tries = 0;
      open();
    },
    detach() {
      if (phase.k === "ended") return;
      doubt();
      old = phase.k !== "off" || old;
      drop();
      to({ k: "off" });
    },
    room(s) {
      if (room && room.cols === s.cols && room.rows === s.rows) return;
      room = s;
      if (fit) { saySize(); tell(); }
    },
    setFit(v) { if (v !== fit) { fit = v; saySize(); tell(); } },
    type: (text) => badLine(text) === null && send(text),
    line: (text) => badLine(text) === null && send(`${text}\r`),
    key: (k, times = 1) => send(keyText(k, screen.appCursor).repeat(Math.max(0, Math.min(times, 4000)))),
    ctrl(ch) { const t = ctrlText(ch); return t !== null && send(t); },
    seen() { if (unsure) { unsure = false; tell(); } },
  };
}

function kindOf(text: string): unknown {
  try { return (JSON.parse(text) as { type?: unknown } | null)?.type; } catch { return undefined; }
}
