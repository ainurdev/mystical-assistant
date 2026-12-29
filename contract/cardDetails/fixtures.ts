/**
 * Waiting cards of every sort, made up: DEVELOPMENT AND TESTS ONLY. The shapes are the desktop's
 * at 89bc66d1; no command here was ever run, and no name, folder or key is anybody's.
 */
import type { Card } from "../../shared/node/index.ts";

/** What the desktop puts on a card and shared/node's Card doesn't name. */
export interface SentCard extends Omit<Card, "cmd" | "target"> {
  cmd?: { complete: boolean; digest: string; cwd?: string; reason?: string; ask?: string; masked?: boolean; argv?: boolean; explain?: boolean };
  explain?: { state: string; digest: string; text?: string; by?: string; note?: string };
  gateway?: boolean; name?: string; why?: string; target?: unknown;
}
export const asCard = (c: SentCard): Card => c as Card;
/** Stands in for the desktop's hash of a text. */
export const mark = (text: string): string => { let h = 7; for (const x of text) h = (h * 31 + x.codePointAt(0)!) >>> 0; return `mock${h.toString(16).padStart(8, "0")}`; };

export function commandCard(text: string, more: Partial<SentCard> & { meta?: Partial<NonNullable<SentCard["cmd"]>> } = {}): SentCard {
  const { meta, ...rest } = more, summary = text.slice(0, 120);
  return { request_id: "mock-cmd", kind: "permission", tool_name: "Bash", summary, ...(text === summary ? {} : { detail: text }), input: { command: text }, cmd: { complete: true, digest: mark(text), ...meta }, ...rest };
}

export const TIDY = "cd /home/you/work/shop && npm run build -- --mode staging && npm test -- --reporter=dot | tee build.log; git status --short";
export const LONG = `cat > notes/plan.txt <<'END'\n${Array.from({ length: 90 }, (_, i) => `step ${i + 1}: look at basket rule ${i + 1}`).join("\n")}\nEND\ncp notes/plan.txt notes/plan-copy.txt`;
export const SAID = "It builds the shop for staging, runs its tests and keeps the output in build.log. Then it lists the files that changed. I can't tell what the build script itself does.";

export const CARDS = {
  plain: commandCard("npm test"),
  tidy: commandCard(TIDY, { meta: { explain: true, reason: "The staging build has to pass before the review.", cwd: "/home/you/work/shop" } }),
  long: commandCard(LONG, { meta: { explain: true } }),
  part: commandCard("npm run publish-page --", { input: {}, meta: { complete: false } }),
  masked: commandCard("curl -H 'X-Shop: ***' https://shop.example/stock", { meta: { masked: true }, input: { command: "curl -H 'X-Shop: ***' https://shop.example/stock" } }),
  codex: commandCard("npm run lint", { request_id: "cx-1", meta: { cwd: "/home/you/work/shop" } }),
  reach: commandCard("npm install left-basket", { request_id: "cx-2", meta: { ask: "Let this command reach registry.example?" } }),
  acp: { request_id: "acp-3", kind: "permission", tool_name: "Tidy up the basket", summary: "Tidy up the basket", input: {}, unclear: true },
  git: commandCard("git push origin fix/basket", { request_id: "gw-0a1b2c3d4e5f", gateway: true, meta: { reason: "This chat's git level is Ask." } }),
  edit: { request_id: "mock-edit", kind: "permission", tool_name: "Edit", summary: "src/basket.ts", input: { file_path: "src/basket.ts", old_string: "a", new_string: "b" } },
  plan: { request_id: "mock-plan", kind: "permission", tool_name: "ExitPlanMode", summary: "Plan", input: { plan: "## Basket\n\n1. Split the rules\n2. Test them", allowedPrompts: [{ tool: "Bash", prompt: "run the tests" }] } },
  delegate: { request_id: "gw-1a1b2c3d4e5f", kind: "permission", tool_name: "delegate", gateway: true, summary: "Start 1 helper", detail: "• reviewer (read only): Look at the basket rules", scopes: ["turn", "chat"] },
  away: { request_id: "gw-2a1b2c3d4e5f", kind: "permission", tool_name: "spawn_on_node", gateway: true, summary: "Start 1 helper on Attic", scopes: ["chat"], input: { machine: "Attic", folder: "/srv/shop" },
    detail: "Machine: Attic\nFolder: /srv/shop\nThe same place there.\n\n• builder (writes in its own worktree): Build the shop",
    target: { machine: "Attic", path: "/srv/shop", how: "same", why: "The same place there.", label: "Same place", use: "Helpers work there.", tasks: "• builder (writes in its own worktree): Build the shop" } },
  secret: { request_id: "gw-3a1b2c3d4e5f", kind: "secret", tool_name: "request_secret", gateway: true, name: "SHOP_TEST_KEY", why: "The stock check calls the shop's test service." },
  computer: { request_id: "gw-4a1b2c3d4e5f", kind: "question", tool_name: "ask_user", gateway: true, questions: [
    { header: "Computer", question: "Let this chat control these apps on your Mac?\nSee, click and type: Notes.", multiSelect: false, options: [{ label: "Allow apps", description: "Until the chat ends or you stop it." }, { label: "Deny", description: "It won't see or touch anything." }],
      computer: { apps: [{ name: "Notes", tier: "full" }], why: "To check how the note looks." } } as never,
    { header: "Also", question: "Also allow:", multiSelect: true, options: [{ label: "Read clipboard", description: "" }] }] },
  signIn: { request_id: "mock-in", kind: "permission", tool_name: "mcp__shopdocs__complete_authentication", summary: "callback_url=http://127.0.0.1/made-up", input: { callback_url: "http://127.0.0.1/made-up" } },
  paste: { request_id: "mock-paste", kind: "question", tool_name: "AskUserQuestion", questions: [{ header: "Key", question: "Paste your API key for the stock service.", multiSelect: false, options: [{ label: "Skip it", description: "Go on without the stock service" }, { label: "Later", description: "Ask again at the end" }] }] },
  question: { request_id: "mock-q", kind: "question", tool_name: "AskUserQuestion", questions: [{ header: "Basket", question: "What should an empty basket show?", multiSelect: false, options: [{ label: "A short hint" }, { label: "Nothing" }] }] },
  broken: { request_id: "mock-b", kind: "question", tool_name: "AskUserQuestion", questions: [] },
  unknown: { request_id: "mock-u", kind: "hologram", summary: "Something newer than this app" },
} satisfies Record<string, SentCard>;

export const explained = (c: SentCard, state: string, more: { text?: string; by?: string; note?: string; digest?: string } = {}): Card =>
  asCard({ ...c, explain: { digest: c.cmd!.digest, state, ...more } });
