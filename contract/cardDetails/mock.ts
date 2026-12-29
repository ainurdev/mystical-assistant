/**
 * Cards with explanations, secrets and the rest for the mock desktops of contract/mock.
 * DEVELOPMENT AND TESTS ONLY. `addCardDetails(world)` adds first words to its scripts and stands
 * in front of each desktop's `handle`, as the other domains' mocks do, so nothing in contract/mock
 * changes. Two things of the real desktop are added: an explanation that comes a while after its
 * card, and a Deny's words that Codex and ACP agents drop (AcpJob.respond, `noted` false).
 */
import type { Card } from "../../shared/node/index.ts";
import { SCRIPTS, type Step } from "../mock/scripts.ts";
import { realClock, type Clock } from "../mock/clock.ts";
import type { MockWorld } from "../mock/world.ts";
import { asCard, CARDS, SAID, type SentCard } from "./fixtures.ts";

/** How long after its card an explanation comes, and what it is. */
const COMES = new Map<string, { after: number; as: { state: string; text?: string; by?: string; note?: string } }>([
  [CARDS.tidy.cmd!.digest, { after: 4000, as: { state: "ready", text: SAID, by: "Claude Sonnet", note: "Hidden values were left out of what it read." } }],
  [CARDS.long.cmd!.digest, { after: 2000, as: { state: "unavailable", note: "No model could explain this one." } }],
]);
/** The first word of a prompt, and the card it brings. */
const WORDS: Record<string, [about: string, card: SentCard]> = {
  explain: ["A long line with an explanation 4 seconds later", CARDS.tidy], longer: ["A command of 93 lines, and no explanation", CARDS.long],
  part: ["Only part of a command: no Allow", CARDS.part], codex: ["An agent that takes no words with a Deny", CARDS.codex], reach: ["A question of its own about a command", CARDS.reach],
  key: ["A key request: only the desktop answers it", CARDS.secret], computer: ["Computer use: only Deny here", CARDS.computer], signin: ["A server's sign-in: only Deny here", CARDS.signIn],
  paste: ["A question that asks for a key in words", CARDS.paste], plan: ["A plan that also allows commands", CARDS.plan], helpers: ["Helpers on another machine", CARDS.away],
};

export interface MockCardDetails {
  /** Explanations that never come, as when the desktop's own model hangs. */
  stuck: boolean;
  /** The words of each Deny, and whether its agent got them. */
  words: { request: string; text: string; reached: boolean }[];
  /** Something else asks under the same id now, before anybody answered. */
  replace(desktopId: string, requestId: string, card: SentCard): void;
}

export function addCardDetails(world: MockWorld, clock: Clock = realClock): MockCardDetails {
  for (const [word, [about, card]] of Object.entries(WORDS)) {
    const ends: Step[] = [{ after: 400, emit: { type: "result", result: "Went on without it.", cost: 0, elapsed: 2, is_error: false } }, { after: 0, end: "done" }];
    SCRIPTS[word] = { about, steps: () => [{ after: 600, ask: JSON.parse(JSON.stringify(card)) as Card, allow: [{ after: 200, emit: { type: "text", text: "Thanks, going on." } }], deny: [{ after: 200, emit: { type: "text", text: "Understood, I'll leave that alone." } }] }, ...ends] };
  }
  const seen = new Map<string, number>();
  const self: MockCardDetails = {
    stuck: false, words: [],
    replace(desktopId, requestId, card) {
      for (const j of world.desktop(desktopId)["jobs"].values()) for (const p of j.pending) if (p.card.request_id === requestId) p.card = asCard({ ...card, request_id: requestId });
    },
  };
  for (const d of world.desktops.values()) {
    const inner = d.handle.bind(d);
    d.handle = (from, method, path, sent) => {
      const got = inner(from, method, path, sent), body = got.body as { pending?: Card[]; noted?: boolean } | null;
      const job = /^\/node\/api\/run\/([0-9a-f]+)/.exec(path)?.[1];
      if (got.status !== 200 || !job || !Array.isArray(body?.pending)) return got;
      const pending = body.pending.map((c) => {
        const { cmd } = c as SentCard, plan = cmd?.explain ? COMES.get(cmd.digest) : undefined;
        if (!cmd || !plan) return c;
        const key = `${job}/${c.request_id}/${cmd.digest}`, since = seen.get(key) ?? clock.now();
        seen.set(key, since);
        return { ...c, explain: { digest: cmd.digest, ...(!self.stuck && clock.now() - since >= plan.after ? plan.as : { state: "loading" }) } };
      });
      const say = sent as { request_id?: string; message?: string } | undefined, answers = path.endsWith("/respond");
      const reached = !/^(cx|acp)-/.test(say?.request_id ?? "");
      if (answers && say?.message) self.words.push({ request: say.request_id ?? "", text: say.message, reached });
      return { ...got, body: { ...body, pending, ...(answers && !reached ? { noted: false } : {}) } };
    };
  }
  return self;
}
