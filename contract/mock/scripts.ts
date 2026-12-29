/**
 * What the mock's agent does with a prompt, picked by the prompt's first word, so a
 * person at an emulator can reach every state by typing. No model is behind any of it
 * and no command is ever run: the ones on the cards are only words. The cards come whatever
 * mode the chat started in, or a phone's own chats, often in Bypass, could never show one.
 */
import type { Card, RunEvent } from "../../shared/node/wire.ts";

/** A card with the reason the agent gave for asking. The bridge sends it along (_ASK_WHY). */
export type AskCard = Card & { matched_ask_rule?: string };

export type Step =
  | { after: number; emit: RunEvent }
  /** Waits for an answer. `allow` also follows a question's answer. */
  | { after: number; ask: AskCard; allow: Step[]; deny: Step[] }
  | { after: number; end: "done" | "error" };

const say = (text: string, after = 600): Step => ({ after, emit: { type: "text", text } });
const finish = (result: string, after = 500): Step[] => [
  { after, emit: { type: "result", result, cost: 0, elapsed: 4, is_error: false } }, { after: 0, end: "done" }];

function command(n: number, text: string, rule?: string): Step {
  return {
    after: 700,
    ask: {
      request_id: `req-${n}`, kind: "permission", tool_name: "Bash", summary: text, input: { command: text },
      cmd: { complete: true, digest: `mock-${n}-${text.length}` }, ...(rule ? { matched_ask_rule: rule } : {}),
    },
    allow: [
      { after: 200, emit: { type: "tool", id: `t${n}`, name: "Bash", summary: text } },
      { after: 900, emit: { type: "tool_done", id: `t${n}`, ms: 900, output: "ok", is_error: false } },
    ],
    deny: [say("Understood, I'll leave that alone.", 300)],
  };
}

/** Cards that start helpers, word for word as answers.json has them. No helper is behind them. */
function helpers(away: { machine: string; folder: string } | null): Step {
  const long = "Read every rule of the basket and list the ones that round. ".repeat(4).slice(0, 140);
  const write = away ? "writes in its own worktree" : "own copy of the code";
  const tasks = [`• ${away ? "Rules" : "Claude"} (read only): ${long}`, `• ${away ? "Fix" : "Claude"} (${write}): Correct the total.`].join("\n");
  const target = away && { machine: away.machine, path: away.folder, how: "explicit" as const, why: "This chat itself is in /home/you/work/shop.", label: "Folder named by the agent",
    use: `The reader works in this folder and can't change it. The writer gets its own new git worktree of this folder's repo. They use ${away.machine}'s own logins.`, tasks };
  return {
    after: 700,
    ask: target ? { request_id: "gw-00000000a77c", kind: "permission", tool_name: "spawn_on_node", summary: `Start 2 helpers on ${target.machine}`,
      detail: `Machine: ${target.machine}\nFolder: ${target.path}\n${target.label}. ${target.why}\n${target.use}\n\n${tasks}`,
      target, scopes: ["chat"], input: { machine: target.machine, folder: target.path } }
      : { request_id: "gw-00000000de1e", kind: "permission", tool_name: "delegate", summary: "Start 2 helpers", detail: tasks, scopes: ["turn", "chat"] },
    allow: [say("The helpers have started. I'll hear from them.", 300)],
    deny: [say("Then I'll do it alone.", 300)],
  };
}

export const SCRIPTS: Record<string, { about: string; steps: () => Step[] }> = {
  approve: {
    about: "Two commands that each wait for Allow or Deny",
    steps: () => [say("I'll run the tests first."), command(1, "npm test"), say("Now I'd like to publish the page."),
      command(2, "npm run publish-page"), ...finish("Finished what you allowed.")],
  },
  rule: {
    about: "A command that Bypass still asks about, because a rule says so",
    steps: () => [command(1, "npm run publish-page", "Bash(npm run publish-page)"), ...finish("Finished what you allowed.")],
  },
  spawn: {
    about: "A card to start helpers on another machine, in another project. The phone can only deny it",
    steps: () => [helpers({ machine: "Attic", folder: "/srv/work/other" }), ...finish("Done with the helpers.")],
  },
  delegate: {
    about: "A card to start helpers on this machine. It names no folder, so the phone can only deny it",
    steps: () => [helpers(null), ...finish("Done with the helpers.")],
  },
  question: {
    about: "One question with two options",
    steps: () => [say("One thing to settle first."), {
      after: 500,
      ask: { request_id: "req-1", kind: "question", tool_name: "AskUserQuestion", questions: [{
        header: "Basket", question: "What should an empty basket show?", multiSelect: false,
        options: [{ label: "A short hint", description: "One line and a link to the shop" }, { label: "Nothing", description: "Leave the page empty" }] }] },
      allow: [say("Good, I'll do it that way.", 300)], deny: [],
    }, ...finish("Settled the empty basket.")],
  },
  long: {
    about: "A minute of text. Use it for Stop, steering and locking the phone",
    steps: () => [...Array.from({ length: 60 }, (_, i) => say(`Step ${i + 1} of 60: reading the next file.`, 1000)), ...finish("Read all 60 files.")],
  },
  fail: {
    about: "A turn that ends in an error",
    steps: () => [say("Starting."), { after: 500, emit: { type: "error", message: "The agent stopped unexpectedly." } }, { after: 0, end: "error" }],
  },
  unknown: {
    about: "An event and a card this app has never heard of. Only Stop ends it",
    steps: () => [{ after: 400, emit: { type: "hologram", beam: 3 } },
      { after: 400, ask: { request_id: "req-1", kind: "hologram", summary: "Something newer than this app" }, allow: [], deny: [] }, ...finish("Done.")],
  },
};

export function stepsFor(prompt: string): Step[] {
  const word = /^[a-z]+/.exec(prompt.trim().toLowerCase())?.[0] ?? "";
  const script = Object.entries(SCRIPTS).find(([w]) => w === word)?.[1];
  return script ? script.steps() : [
    { after: 300, emit: { type: "thinking", ms: 300 } },
    say("I'll look at the basket first."),
    { after: 300, emit: { type: "tool", id: "t1", name: "Read", summary: "src/basket.ts" } },
    { after: 300, emit: { type: "tool_done", id: "t1", ms: 40, stat: "120 lines" } },
    ...finish(`You said: ${prompt.trim().slice(0, 200)}`),
  ];
}
