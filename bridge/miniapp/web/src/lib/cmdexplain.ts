/** The explanation of a waiting card's command (bridge/cmdexplain.py): what the bridge says
 *  of it, and reading it until it is settled. It rides on the pending card, so there is
 *  nothing here that sends a command anywhere. The Mini App's copy is this file
 *  (lib/shellview.check.ts). */
export interface Explain {
  state: "loading" | "ready" | "unavailable" | "off";
  /** The exact text it is about (askcmd digest). One for another text is never shown. */
  digest: string;
  text?: string;
  by?: string;
  note?: string;
}
interface Card { request_id: string; explain?: Explain }

export const LOADING: Explain = { state: "loading", digest: "" };
const NONE: Explain = { state: "unavailable", digest: "" };
export const EVERY_MS = 1200;
/** Past the bridge's own limit (cmdexplain.TOTAL_S): it isn't coming. */
export const GIVE_UP_MS = 75_000;

/** What the pending cards say of this one: its explanation, NONE when the card waits
 *  without one, null once it no longer waits (whatever shows stays as it is). */
export function readExplain(pending: Card[], request: string, digest: string): Explain | null {
  const card = pending.find((p) => p.request_id === request);
  if (!card) return null;
  return card.explain?.digest === digest ? card.explain : NONE;
}

/** Read until it's settled, the card is gone, or it's clear nothing comes. Returns the stop.
 *  A read that fails is tried again: a phone's connection drops for a moment. */
export function follow(read: () => Promise<Card[]>, request: string, digest: string, say: (e: Explain) => void,
  every = EVERY_MS, giveUp = GIVE_UP_MS): () => void {
  let live = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const t0 = Date.now();
  const look = async () => {
    let got: Explain | null = LOADING;
    try { got = readExplain(await read(), request, digest); } catch { /* the next look */ }
    if (!live || !got) return;
    if (got.state !== "loading") return say(got);
    if (Date.now() - t0 > giveUp) return say(NONE);
    timer = setTimeout(() => void look(), every);
  };
  void look();
  return () => { live = false; clearTimeout(timer); };
}

/** Beside the label, so it's in sight however long the words are: whose they are. */
export const explainBy = (e: Explain): string => e.state === "ready" ? `${e.by || "A model"} · can be wrong` : "";

/** The line under the words: what the model wasn't shown, or why there are none. */
export function explainNote(e: Explain): string {
  if (e.state === "ready") return e.note ?? "";
  if (e.state === "off") return "Explanations are turned off in Settings.";
  return e.state === "unavailable" ? e.note || "No explanation this time." : "";
}
