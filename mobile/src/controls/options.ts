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
 * A profile that would change the agent, or a login that isn't Claude's, is no pick at all, and one
 * that changes Claude's login needs a yes that named both: agent.ts.
 *
 * No answer is taken at its word. A refused change can have been saved in part, and a saved one
 * can be refused by the agent, so the chat's row is read again before anything is said of it.
 */
import type { Chat, ControlProblem, DesktopClient, Pick1, Profile } from "../../../shared/node/index.ts";
import { sayMode, type Snapshot } from "../../../shared/sessions/index.ts";
import { agentChange, goesTo, NO_AGENT, sameRunner, whoRuns, type Logins, type Who } from "./agent.ts";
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

export interface Kept { model: string | null; mode: string | null; effort: string | null; profile: string | null; who?: Who | null }
/** What a fresh look says of who runs the chat, and the profiles there. */
export interface Identity { who: Who | null; profiles: Profile[]; problem: ControlProblem | null; /** The lists were read, and this chat isn't in them. */ absent?: boolean }
/** `ask`: why the person has to look before anything more is sent, or null. */
export type Picked =
  /** Saved for the chat. What a running turn made of it only its cards tell. */
  | { state: "set"; kept: Kept | null; ask: string | null }
  /** The desktop has something else than was picked. */
  | { state: "other"; kept: Kept; ask: string | null }
  /** `kept`: what a read said afterwards. Null: nothing was sent, or it couldn't be read. */
  | { state: "refused"; message: string; kept: Kept | null; ask: string | null }
  /** What the warning or the list said no longer holds. Nothing was sent. */
  | { state: "moved" }
  /** It would change the agent or its login: for the review, not for here. Nothing was sent. */
  | { state: "review" }
  /** It would change Claude's login, and nobody was shown that yet. Nothing was sent. */
  | { state: "login"; logins: Logins }
  /** No answer. */
  | { state: "unsure"; kept: Kept | null; ask: string | null };

/** With these the desktop never got as far as the chat. */
const UNTOUCHED: ReadonlySet<ControlProblem["kind"]> = new Set(["unreachable", "wrong_machine", "address", "not_paired", "refused", "access", "unavailable", "invalid"]);

export interface PickInput {
  client: DesktopClient;
  chat: Chat;
  desktop: string;
  pick: Pick;
  /** Whether this phone may read the chat itself. */
  reads: boolean;
  /** What was on screen. */
  was: Kept;
  /** Asks the desktop what the chat runs in now. */
  read(): Promise<Kept | null>;
  /** Asks it who runs the chat. */
  identity(): Promise<Identity>;
  /** The write itself. Never called for another agent, nor for another login that wasn't named first. */
  bind: DesktopClient["controls"]["chooseProfile"];
  /** For a pick that `needsWord`: what its warning said. Without it such a pick is refused. */
  shown?: Risk;
  /** The logins that were named on screen for this pick. Any other pair, or none, sends nothing. */
  login?: Logins;
}

export async function pickSetting({ client, chat, desktop, pick, reads, was, read, identity, bind, shown, login }: PickInput): Promise<Picked> {
  const { controls } = client, risky = needsWord(pick);
  const not = (why: string): Picked => ({ state: "refused", message: `Nothing was sent. ${why}`, kept: null, ask: null });
  // Only the warning's own button may confirm, whatever came in.
  if (risky && !shown) return not("This needs a second look first.");
  const [there, look] = await Promise.all(["profile" in pick ? identity() : null, risky && shown ? sameNow(client, chat.id, shown, reads) : "same" as const]);
  if (there && "profile" in pick) {
    if (there.problem) return not(sayControl(there.problem, desktop));
    const { profile } = pick, now = profile && there.profiles.find((p) => p.id === profile.id);
    // Someone can have changed it since the list was read.
    if (profile && (!now || now.mode !== profile.mode || now.agent !== profile.agent || now.account !== profile.account)) return { state: "moved" };
    const change = agentChange(there.who, now ?? null);
    if (change === "other") return { state: "review" };
    if (change === "unknown") return not(NO_AGENT);
    const logins = { from: there.who!.account, to: goesTo(now ?? null)!.account };
    if (change === "login" && !login) return { state: "login", logins };
    // What was agreed to was another change than the one it would be now.
    if (login && (login.from !== logins.from || login.to !== logins.to)) return { state: "moved" };
  }
  if (look === "moved") return { state: "moved" };
  if (look !== "same") return not(look.why(desktop));
  const word = risky ? { confirmed: true } : {};
  if ("profile" in pick) {
    const got = await bind(chat, pick.profile, word);
    if (!got.ok) return failed(got.problem);
    const kept = await read(), seen = pick.profile?.mode;
    // The answer's own row is as good: it was written after the change.
    const by = kept?.who ?? whoRuns(got.value, there!.profiles);
    if (!sameRunner(goesTo(pick.profile), by)) {
      const why = `This chat may run on another agent or login now. Somebody changed it on ${desktop} while you chose.`;
      return kept ? { state: "other", kept, ask: why } : { state: "set", kept, ask: why };
    }
    if (!kept) return { state: "set", kept, ask: `The profile was changed, but ${desktop} didn't say which mode that leaves.` };
    // What was agreed to is the mode on screen, or with none there, whatever it turned out to be.
    const strange = got.unconfirmedMode || (seen ? kept.mode !== seen : !shown);
    return { state: kept.profile === (pick.profile?.id ?? null) ? "set" : "other", kept, ask: strange ? "The profile didn't leave this chat in the mode you saw." : null };
  }
  const got = await controls.choose(chat.id, "permissionMode" in pick ? { permissionMode: pick.permissionMode, ...word } : pick);
  if (!got.ok) return failed(got.problem);
  const v = got.value, kept = (await read()) ?? { model: v.model, mode: v.permissionMode, effort: v.effort, profile: was.profile };
  const has = "model" in pick ? kept.model === pick.model : "effort" in pick ? kept.effort === pick.effort : kept.mode === pick.permissionMode;
  return { state: v.applied && has ? "set" : "other", kept, ask: "permissionMode" in pick && !has ? "This chat isn't in the mode you picked." : null };

  async function failed(p: ControlProblem): Promise<Picked> {
    const lost = p.kind === "uncertain", message = `The change was refused. ${sayControl(p, desktop)}`;
    if (UNTOUCHED.has(p.kind)) return { state: "refused", message, kept: null, ask: null };
    const kept = await read(), moved = !kept || kept.mode !== was.mode || kept.profile !== was.profile;
    if (!lost) return { state: "refused", message, kept, ask: moved ? "The change was refused, and this chat isn't as you saw it." : null };
    return { state: "unsure", kept, ask: "model" in pick || "effort" in pick ? null : "No answer came back on your change. It may have arrived, or may yet." };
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
