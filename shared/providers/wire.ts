/**
 * What a desktop sends and takes about its provider accounts, as far as a phone may ask.
 *
 * Read from the source at 89bc66d1 (bridge/council.py candidates(), bridge/accounts.py,
 * dashboard/server.py) and held to the real handlers' answers by contract/providers. Every object
 * can carry more than its type says. Nothing proposed is here.
 *
 * Two routes look like the obvious ones and are never asked. GET `accounts` carries the link of a
 * sign-in that is under way, and makes the desktop ask each provider for its usage. GET
 * `acp/agents` carries the ends of saved API keys, and commands. answers.json has the proof.
 */
import type { Level } from "../node/index.ts";

/**
 * GET council/settings: the accounts a review can use, which is every account there is, each with
 * why it can't work now. The desktop answers from what it knows: no provider is asked, nothing starts.
 *
 * It isn't a pure read. Until a desktop has saved its reviewers once, asking for them saves the
 * starting ones for good (council.py settings()). So client.ts asks only after a person agreed.
 */
export interface CouncilWire { reviewers: string[]; accounts: CandidateWire[] }
export interface CandidateWire {
  /** "claude:<number>", "<agent>:<account id>", or "<agent>:" for the agent's own login on that machine. */
  key: string;
  agent: string;
  /** Its alias, else its email up to the @, else "account <number>". "" for an agent's own login. */
  label: string;
  ok: boolean;
  signin: boolean;
  /** One of council.py's sentences. words are read in client.ts and never shown as they came. */
  status: string;
}
/** POST accounts. Only these two actions: what they change can be read first, and their answer is {ok: true}. */
export interface SwitchWire { action: "enable" | "disable"; slot: number }

/** The routes in here and the level each needs: node_peer.py ALLOW, checked by contract/providers. */
export const PROVIDER_ROUTES: readonly { method: "GET" | "POST"; path: string; level: Level }[] = [
  { method: "GET", path: "council/settings", level: "admin" },
  { method: "POST", path: "accounts", level: "admin" },
];
