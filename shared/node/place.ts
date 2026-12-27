/**
 * Which machine a turn runs on, as far as the desktop this phone talks to has said it.
 *
 * That desktop passes on the cards of turns that run on another machine, and nothing on such a card
 * says so: neither /run nor `pending` names a machine. What does is the turn's own row in its chat,
 * written before the turn can ask anything: `runtime` is "node:<id>" for another machine, and null,
 * "claude:<slot>" or "acp:<agent>" for the desktop itself. A chat's own `node` is no proof: it says
 * where the next turn goes, and can be changed while this one still asks.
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

/**
 * `runtime`: of the very turn that asks; undefined when its row isn't known. `named`: the name that goes with
 * that id, from this phone's own pairings or from the desktop's row about the same machine.
 */
export function placeOfTurn(runtime: unknown, desktopId: string, named: (id: string) => unknown = () => null): Place {
  if (runtime === null || (typeof runtime === "string" && /^(claude|acp):./.test(runtime))) return { at: "here" };
  const id = typeof runtime === "string" ? /^node:([\w.-]{1,128})$/.exec(runtime)?.[1] : undefined;
  if (!id) return UNKNOWN_PLACE;
  return id === desktopId ? { at: "here" } : { at: "elsewhere", id, name: cleanName(named(id), id) };
}

/** The machine, to stand after "on". Two can have one name, so one called as the desktop says that it is another. */
export function placeName(p: Place, desktop: string): string {
  if (p.at === "here") return desktop;
  if (p.at === "unknown") return "the machine this turn runs on";
  return !p.name ? "another machine" : p.name.toLowerCase() === desktop.trim().toLowerCase() ? `another machine called ${p.name}` : p.name;
}
/** " on Cellar", or nothing when it isn't known. */
export const onPlace = (p: Place, desktop: string): string => (p.at === "unknown" ? "" : ` on ${placeName(p, desktop)}`);

/** Beside what is asked, unless it is for the desktop itself. */
export function placeNote(p: Place, desktop: string): string | null {
  if (p.at === "here") return null;
  if (p.at === "unknown") return `${desktop} hasn't said which machine this is for. It may not be ${desktop}.`;
  return `This is for ${placeName(p, desktop)}, not for ${desktop}, which only passes your answer on.${p.name ? "" : " This phone has no name for that machine."}`;
}
