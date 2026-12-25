/**
 * A card that asks to start helpers: what it says, and whether this phone can allow it.
 *
 * Two of Mystical's own tools ask with one (bridge/gateway.py, 89bc66d1). `spawn_on_node` starts
 * helpers on another machine and sends `target`: that machine's name, the full folder and the
 * tasks. After the yes the desktop works it all out again and starts nothing when the machine, the
 * folder or a task's words moved. `delegate` starts them on the chat's own machine and sends only
 * lines of text: no folder, and after the yes nothing is compared with the card. So a phone can't
 * say where that work would happen, and has no Allow for it.
 *
 * Neither card has all of what would start. Tasks are cut after 140 characters, and a machine goes
 * by its name, which two can share. `unsaid` lists that, and an Allow has to repeat it: no
 * button made for any other card can give one. A Deny needs none of this.
 */
import type { AllowScope, Card } from "./wire.ts";

/** `target` of a spawn_on_node card, as the desktop sends it. */
export interface HelperTarget {
  /** Its name on the desktop that asks. Never its id: the card has none. */
  machine: string;
  /** The full folder there, as that machine resolved it. */
  path: string;
  /** Who picked it: the agent named it, it is set for this project there, or it is the same place there. */
  how: "explicit" | "mapped" | "same";
  /** Sentences of the desktop's own: why this folder, a title for that, and what is done with it. */
  why: string;
  label: string;
  use: string;
  /** One line for each helper, its task cut after 140 characters. */
  tasks: string;
}

export interface HelperTask {
  /** The helper's name, or on a delegate card its profile's or agent's. */
  name: string;
  /** In a copy of the code of its own. False: told to change nothing. */
  writes: boolean;
  /** The start of its task, on one line. Not the task: never show it as all of it, nor send it as one. */
  preview: string;
  /** There may be more than `preview`. */
  cut: boolean;
}
/** machine_id: two machines can have this name. full_tasks: a task may go on after its preview. */
export type HelperGap = "machine_id" | "full_tasks";
/** What an Allow would start, in full as far as the card goes. Draw every field. */
export interface HelperStart {
  requestId: string;
  machine: string;
  folder: string;
  how: HelperTarget["how"];
  label: string;
  why: string;
  use: string;
  tasks: readonly HelperTask[];
  unsaid: readonly HelperGap[];
}
/**
 * local: `delegate`. The card doesn't name the folder, and the desktop compares nothing with it.
 * missing: the machine or the folder isn't there. malformed: a field isn't what it should be.
 * disagrees: two parts of the card say different things. unknown: no card this app knows.
 */
export type HelperBar = "local" | "missing" | "malformed" | "disagrees" | "unknown";
export type HelperCard =
  /** `offers`: what the desktop would also take. This app sends none of it. */
  | { can: "allow_once"; start: HelperStart; offers: readonly AllowScope[] }
  /** Only a Deny. `tasks` is empty when they can't be read either. */
  | { can: "deny"; bar: HelperBar; message: string; tasks: readonly HelperTask[] };
/** `start` as it was on the screen, and `unsaid` of it once more, as the person was told. */
export interface HelperYes { start: HelperStart; accepts: readonly HelperGap[] }

/** A cursor past any list of events: the read then brings only what waits now. */
export const PAST_ALL = 1_000_000_000;
const HERE = "delegate", THERE = "spawn_on_node", CUT = 140;
const SUMMARY = /^Start (\d+) helpers?(?: on (.+))?$/;
/** What the desktop never lets into a folder: anything that isn't seen, or turns the text around. */
const UNSEEN = /[\p{C}\p{Zl}\p{Zp}]|(?! )\p{Zs}/u;
/** A name can have joiners (Persian, emoji), but nothing that reorders or breaks a line. */
const TURNS = /[\p{Cc}\p{Cs}\p{Co}\p{Zl}\p{Zp}؜‎‏‪-‮⁦-⁩]/u;

/** Mystical's own ask to start helpers, or one that looks like it. Every other card is not this file's. */
export const startsHelpers = (card: Card): boolean => card.kind === "permission"
  && (card.tool_name === HERE || card.tool_name === THERE || (card as { target?: unknown }).target != null
    || (/^gw-/.test(card.request_id) && SUMMARY.test(str(card.summary))));

const str = (v: unknown): string => (typeof v === "string" ? v : "");
/** Null when a line can be read two ways: a helper's name is the agent's to choose, "(read only): " too. */
function tasksOf(text: string, writer: string): HelperTask[] | null {
  const marks = [` (${writer}): `, " (read only): "], out: HelperTask[] = [];
  for (const line of text.split("\n")) {
    const at = marks.flatMap((m) => line.split(m).slice(1).map(() => m));
    if (!line.startsWith("• ") || at.length !== 1) return null;
    const [name, preview] = line.slice(2).split(at[0]!) as [string, string];
    if (!name.trim() || !preview.trim()) return null;
    out.push({ name, writes: at[0] === marks[0], preview, cut: [...preview].length >= CUT });
  }
  return out;
}

/** What a card that starts helpers says, or null for any other card. It asks and sends nothing. */
export function helperCard(card: Card): HelperCard | null {
  if (!startsHelpers(card)) return null;
  const deny = (bar: HelperBar, message: string, tasks: readonly HelperTask[] = []): HelperCard => ({ can: "deny", bar, message, tasks });
  const target = (card as { target?: unknown }).target, said = SUMMARY.exec(str(card.summary)), detail = str(card.detail);
  if (card.tool_name === HERE && target == null) {
    return deny("local", "this card doesn't say in which folder the helpers would work, and the desktop doesn't hold what it starts to the card: allow it there",
      tasksOf(detail, "own copy of the code") ?? []);
  }
  if (card.tool_name !== THERE) return deny("unknown", "this app doesn't know this way to start helpers: answer it on the desktop");
  // Only an id the desktop made up for this one card. An agent's own ids come back in later turns.
  if (!/^gw-[0-9a-f]{12}$/.test(card.request_id)) return deny("unknown", "this isn't the desktop's own card for helpers: answer it there");
  if (typeof target !== "object" || target === null || Array.isArray(target)) return deny("missing", "this card doesn't say on which machine and in which folder: answer it on the desktop");
  const t = target as Partial<Record<keyof HelperTarget, unknown>>;
  const text = (v: unknown): v is string => typeof v === "string" && !!v.trim();
  if (!text(t.machine) || !text(t.path)) return deny("missing", "this card doesn't say on which machine and in which folder: answer it on the desktop");
  const { machine, path: folder, how, why, label, use, tasks: lines } = t;
  const bad = () => deny("malformed", "a part of this card can't be read: answer it on the desktop");
  if (TURNS.test(machine) || UNSEEN.test(folder) || !/^\/(?!\/)/.test(folder) || (folder !== "/" && folder.slice(1).split("/").some((s) => !s || s === "." || s === ".."))) return bad();
  if ((how !== "explicit" && how !== "mapped" && how !== "same") || !text(why) || !text(label) || !text(use) || !text(lines)) return bad();
  const offers = card.scopes ?? [];
  if (!Array.isArray(offers) || offers.some((s) => s !== "chat")) return bad();
  const tasks = tasksOf(lines, "writes in its own worktree");
  if (!tasks) return bad();
  // The same things stand on the card in other places, where another screen would read them.
  const input: Record<string, unknown> = typeof card.input === "object" && card.input !== null ? card.input : {};
  if (!said || Number(said[1]) !== tasks.length || said[2] !== machine || !detail.startsWith(`Machine: ${machine}\nFolder: ${folder}\n`) || !detail.endsWith(`\n\n${lines}`)
    || ("machine" in input && input.machine !== machine) || ("folder" in input && input.folder !== folder)) {
    return deny("disagrees", "this card says two different things about what would start: answer it on the desktop", tasks);
  }
  return { can: "allow_once", offers, start: { requestId: card.request_id, machine, folder, how, label, why, use, tasks,
    unsaid: tasks.some((x) => x.cut) ? ["machine_id", "full_tasks"] : ["machine_id"] } };
}

/** Why this Allow can't go, or null. `card`: as the desktop lists it now. */
export function refuseHelperAllow(card: Card, yes: HelperYes | undefined, scope: AllowScope | undefined): string | null {
  const now = helperCard(card);
  if (!now) return yes ? "this card doesn't start helpers" : null;
  if (now.can === "deny") return now.message;
  // It would hold for every later helper in that folder, whatever its task, on a machine told by its name alone.
  if (scope) return "helpers on another machine are allowed one card at a time from here";
  if (!yes) return "this starts helpers on another machine: show the machine, the folder and the tasks, and ask for that";
  if (JSON.stringify(yes.start) !== JSON.stringify(now.start)) return "what would start isn't what was shown: look at the card again";
  const { unsaid } = now.start;
  return Array.isArray(yes.accepts) && yes.accepts.length === unsaid.length && unsaid.every((g) => yes.accepts.includes(g)) ? null : "say first what the card leaves out";
}
