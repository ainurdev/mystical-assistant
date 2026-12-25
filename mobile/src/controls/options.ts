/**
 * How a chat runs: changing its model, effort, permission mode or profile, one pick at a time.
 *
 * A pick after which commands may run without asking is different. That is Bypass and its like,
 * but also a mode this app doesn't know and a profile that names none: the desktop's fallback
 * decides there, and that can be Bypass. In a running Claude turn Bypass also allows waiting
 * approvals, once the agent has taken it; questions, plans and what a rule or a safety check
 * asks for stay. So what waits is written down when the warning is shown (`riskOf`) and read
 * once more right before the switch; when anything differs nothing is sent, and the person sees
 * the new warning. Between that read and the switch a card can still arrive: the desktop has no
 * "only if nothing changed", so the warning says so.
 *
 * No answer is taken at its word. A refused change can have been saved in part, and a saved one
 * can be refused by the agent, so the chat's row is read again before anything is said of it.
 */
import type { Chat, ControlProblem, DesktopClient, Pick1, Profile } from "../../../shared/node/index.ts";
import { sayMode, type Snapshot } from "../../../shared/sessions/index.ts";
import { sayControl } from "./words.ts";

/** Commands may run without asking in it, as far as this app can tell. */
export const mayAskNothing = (mode: string | null | undefined): boolean => sayMode(mode, "").tone !== "asks";

/** A profile's own pick; null is none. */
export type Pick = Pick1 | { profile: Profile | null };
export const needsWord = (p: Pick): boolean => ("permissionMode" in p ? mayAskNothing(p.permissionMode) : "profile" in p && mayAskNothing(p.profile?.mode));

/** What the person had before them when a warning was shown. */
export interface Risk {
  turn: string | null;
  live: boolean;
  /** The cards that wait, by their request ids. */
  cards: readonly string[];
  /** Of those, the approvals. */
  approvals: number;
}
export function riskOf(now: { turn: Snapshot["turn"]; cards: Snapshot["cards"] }): Risk {
  const cards = now.cards.map((c) => c.ref.card);
  return { turn: now.turn.id, live: now.turn.state === "live" || now.turn.state === "unclear", cards: cards.map((c) => c.request_id).sort(), approvals: cards.filter((c) => c.kind === "permission").length };
}
export const sameRisk = (a: Risk, b: Risk): boolean => a.turn === b.turn && a.live === b.live && a.cards.join() === b.cards.join();

export interface Kept { model: string | null; mode: string | null; effort: string | null; profile: string | null }
export type Picked =
  /** Saved for the chat. What a running turn made of it only its cards tell. */
  | { state: "set"; kept: Kept }
  /** The desktop has something else than was picked. */
  | { state: "other"; kept: Kept }
  /** `kept`: what a read said afterwards. Null: nothing was sent, or it couldn't be read. */
  | { state: "refused"; message: string; kept: Kept | null }
  /** What the warning or the list said no longer holds. Nothing was sent. */
  | { state: "moved" }
  /** No answer. */
  | { state: "unsure"; kept: Kept | null };

export interface PickInput {
  client: DesktopClient;
  chat: Chat;
  desktop: string;
  pick: Pick;
  /** Whether this phone may read the chat itself. */
  reads: boolean;
  /** Reads the chat's list row again: a chat's own page leaves out a mode that its profile decides. */
  row(): Promise<Chat | null>;
  /** For a pick that `needsWord`: what its warning said. Without it such a pick is refused. */
  shown?: Risk;
}

const keptOf = (c: Chat): Kept => ({ model: c.model ?? null, mode: c.permission_mode ?? null, effort: c.effort ?? null, profile: c.profile_id ?? null });

export async function pickSetting({ client, chat, desktop, pick, reads, row, shown }: PickInput): Promise<Picked> {
  const { controls } = client, risky = needsWord(pick);
  const not = (why: string): Picked => ({ state: "refused", message: `Nothing was sent. ${why}`, kept: null });
  // Only the warning's own button may confirm, whatever came in.
  if (risky && !shown) return not("This needs a second look first.");
  if ("profile" in pick && pick.profile) {
    // Someone can have given it another mode since the list was read.
    const now = await controls.profiles();
    if (!now.ok) return not(sayControl(now.problem, desktop));
    if (now.value.profiles.find((p) => p.id === pick.profile!.id)?.mode !== pick.profile.mode) return { state: "moved" };
  }
  if (risky && shown) {
    const look = await sameNow(client, chat.id, shown, reads);
    if (look === "moved") return { state: "moved" };
    if (look !== "same") return not(look.why(desktop));
  }
  const word = risky ? { confirmed: true } : {};
  if ("profile" in pick) {
    const got = await controls.chooseProfile(chat, pick.profile, word);
    if (!got.ok) return failed(got.problem);
    const now = (await row()) ?? got.value;
    return { state: (now.profile_id ?? null) === (pick.profile?.id ?? null) ? "set" : "other", kept: keptOf(now) };
  }
  const got = await controls.choose(chat.id, "permissionMode" in pick ? { permissionMode: pick.permissionMode, ...word } : pick);
  if (!got.ok) return failed(got.problem);
  const v = got.value, now = await row();
  const kept = now ? keptOf(now) : { model: v.model, mode: v.permissionMode, effort: v.effort, profile: chat.profile_id ?? null };
  const has = "model" in pick ? kept.model === pick.model : "effort" in pick ? kept.effort === pick.effort : kept.mode === pick.permissionMode;
  return { state: v.applied && has ? "set" : "other", kept };

  async function failed(p: ControlProblem): Promise<Picked> {
    const now = await row(), kept = now && keptOf(now);
    return p.kind === "uncertain" ? { state: "unsure", kept } : { state: "refused", message: `The change was refused. ${sayControl(p, desktop)}`, kept };
  }
}

async function sameNow(client: DesktopClient, chatId: string, shown: Risk, reads: boolean): Promise<"same" | "moved" | { why(desktop: string): string }> {
  if (reads) {
    const page = await client.chat(chatId, { tail: 1 });
    if (!page.ok) return { why: (d) => sayControl(page.problem, d) };
    const newest = page.value.turns.at(-1);
    if ((newest?.id ?? null) !== shown.turn || (newest?.status === "running" && !shown.live)) return "moved";
  }
  if (!shown.turn || !shown.live) return "same";
  const run = await client.run(shown.turn, 0);
  if (!run.ok) return { why: (d) => sayControl(run.problem, d) };
  const cards = run.value.pending.map((c) => c.request_id).sort();
  return cards.join() === shown.cards.join() ? "same" : "moved";
}
