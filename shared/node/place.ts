/**
 * Where a turn runs, as far as the desktop this phone talks to has said it.
 *
 * That desktop passes on the cards of turns that run on another machine, and nothing on such a card
 * says so: neither /run nor `pending` names a machine. What does is the turn's own row in its chat,
 * written before the turn can ask anything: `runtime` is "node:<id>" for another machine, and null,
 * "claude:<slot>" or "acp:<agent>" for the desktop itself.
 *
 * "node:<id>" is one hop: the machine that desktop follows the turn on. Its owner can have set the chat
 * there to run on a machine of its own, and no answer says so. So the words name that machine as the way
 * the turn went, never as the one that runs it, nor do they rule out any other.
 *
 * A chat's own `node` says where its next turn goes. The desktop doesn't let it be changed under a turn, so
 * a turn "of the desktop itself" in a chat that is set to another machine is a contradiction (a row taken
 * over from another machine, or a turn carried on after a restart). It isn't settled here: not known.
 *
 * Not known is an answer of its own. It is never taken for the desktop.
 */
export type Place = { at: "here" } | { at: "elsewhere"; id: string; name: string | null } | { at: "unknown" };
export const UNKNOWN_PLACE: Place = { at: "unknown" };

/** A name to show: one line, nothing that draws in another order or not at all. Null when nothing is left. */
function cleanName(name: unknown, id: string): string | null {
  const s = typeof name === "string" ? name.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, " ").replace(/\s+/g, " ").trim() : "";
  return !s || s === id.slice(0, 8) ? null : s.length > 60 ? `${s.slice(0, 59)}…` : s; // a desktop gives the start of the id for a machine it has no name for
}

/** What one read of a chat said: the asking turn's own `runtime`, and the chat's `node` beside it. */
export interface Ran { runtime?: unknown; node?: unknown }

/** The machine a chat's next turn goes to, "" for the desktop itself. Null: it can't be read. */
function nextOn(node: unknown): string | null {
  if (node === undefined || node === null || node === "") return "";
  try {
    const n = (typeof node === "string" ? JSON.parse(node) : node) as { id?: unknown } | null, id = n?.id ?? "";
    return typeof id === "string" ? id : null;
  } catch { return null; }
}

/** `ran`: undefined when the turn's row isn't known. `named`: the name that goes with that very id, or nothing. */
export function placeOfTurn(ran: Ran | undefined, desktopId: string, named: (id: string) => unknown = () => null): Place {
  const runtime = ran?.runtime;
  if (runtime === null || (typeof runtime === "string" && /^(claude|acp):./.test(runtime))) {
    const next = nextOn(ran?.node);
    return next === "" || next === desktopId ? { at: "here" } : UNKNOWN_PLACE;
  }
  const id = typeof runtime === "string" ? /^node:([\w.-]{1,128})$/.exec(runtime)?.[1] : undefined;
  return !id || id === desktopId ? UNKNOWN_PLACE : { at: "elsewhere", id, name: cleanName(named(id), id) };
}

/** The machine that runs it, for a sentence that is about that one. Only the desktop is ever known to be it. */
export const placeName = (p: Place, desktop: string): string => (p.at === "here" ? desktop : "the machine this turn runs on");

/** The next machine on the way. Two can have one name, so one called as the desktop says that it is another. */
const hop = (name: string | null, desktop: string): string =>
  !name ? "another machine" : name.toLowerCase() === desktop.trim().toLowerCase() ? `another machine called ${name}` : name;

/** " on Pantry" for the desktop itself, " via Cellar" for a turn it follows there, nothing when it isn't known. */
export const onPlace = (p: Place, desktop: string): string => (p.at === "unknown" ? "" : p.at === "here" ? ` on ${desktop}` : ` via ${hop(p.name, desktop)}`);

/** Beside what is asked, unless it is for the desktop itself. */
export function placeNote(p: Place, desktop: string): string | null {
  if (p.at === "here") return null;
  if (p.at === "unknown") return `${desktop} hasn't said which machine this is for. It may not be ${desktop}.`;
  return `${desktop} got this from ${hop(p.name, desktop)}${p.name ? "" : ", which this phone has no name for"}. It is for that machine, or for one that machine passed the turn on to.`;
}
