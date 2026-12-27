/**
 * Mystical's tool that starts or stops a dev server, before a transcript draws it. Two names at 89bc66d1:
 * Claude Code has `mcp__verify__Run` (verify_mcp.py), and every other agent the gateway's `run_project`
 * (gateway.py), which Codex records as `mcp__mystical__run_project` and an ACP agent under its own title.
 *
 * `summary` holds the raw command line, or for Codex its arguments one after another; `detail` holds the
 * whole of it; the `stat` of a failed call of Claude's is the error's own text. Each can hold a password.
 * A call that ended says how many lines came back and nothing of the server, and run_project calls a
 * server that didn't start a good answer. So of such a call only this is left: that it was asked, start or
 * stop where the record has that alone, whether the call failed, and its place and ids.
 *
 * Where the record doesn't tell which tool it was, it can be this one, and then the same is left: call_tool
 * without a whole inner name before the arguments, a call or an approval without a name of its own, and an
 * ACP agent's approval while such a call waits. Any call that has a name stays as it came.
 *
 * An ACP agent gives every call a title of its own, of any words ("Start the app", "Serve", the command itself),
 * and then nothing says which tool it was until it ends: only a shell command's end has `output` (acp.py _done).
 * Until then, and for good when it ended otherwise, a call that has a command stands without it. Whether the
 * agent titles its calls is told by the turn's `runtime` and never by how a title reads: Claude Code's names and
 * Codex's (codex_app.py _row) are the program's. A turn that doesn't say what ran it counts as one that titles.
 *
 * The Butler's own calls that send a brief or a message lose their words too, for another reason: the card beside them has them.
 *
 * It makes new objects and changes none. A step keeps the name it came with, because #91's lastAsked goes
 * by that and sees Claude's only: "action=stop", "action=start" or no text; any other is "unclear" there.
 */
import type { RunEvent } from "../node/index.ts";
import { isSound } from "./read.ts";

export const RUN_TOOL = "mcp__verify__Run", RUN_PROJECT = "mcp__mystical__run_project";
/** The Butler's tools that send or propose words of its own: Codex's row has the start of the whole brief in it. A card tells what was sent. */
const SENDS = /^butler_(start|tell|answer|recommend)$/, NOT_HERE = "what it says isn't shown here";
const CALL_TOOL = "mcp__mystical__call_tool", NAMELESS = "Tool without a name";
const HIDDEN = "its details aren't shown here", UNCLEAR = "the record doesn't say which tool, so its details aren't shown";
/** What was asked, where the record has nothing else. No words at all is no word on the direction either. */
const PLAIN: Record<string, string> = { "": "Dev server, start or stop not recorded", "action=start": "Start the dev server", "action=stop": "Stop the dev server" };
const word = (w: string) => new RegExp(`(^|[^A-Za-z0-9])${w}(?![A-Za-z0-9_])`);
const RUN_WORD = word("run_project"), CALL_WORD = word("call_tool");
/** What the desktop writes where an agent gave no name (acp.py, codex_app.py, device_view.py): a word of its own, or ACP's kind of a call that can be anything. */
const NO_NAME = /^(|tool|other|execute|mcp__(mystical|verify|None|)__tool)$/;

/** The tool inside call_tool, when it stands before the arguments and is whole. Later on, `tool=` can be part of an argument. */
function inner(summary: unknown): string | null {
  const m = typeof summary === "string" ? /^(?:server=[^,·={}\n]{1,80}(?:, | · ))?tool=([^\s,·={}]{1,80})(?=$|, | · )/.exec(summary) : null;
  // codex_app._args cuts at 200, so a name that ends there may go on.
  return m && (m[0].length < m.input.length || m.input.length < 200) ? m[1]! : null;
}

/** Whether it is one of the Butler's that send, by a name the program gave. Its end has no words of it. */
const sends = (raw: unknown, summary: unknown): boolean => typeof raw === "string" && /^mcp__mystical__/.test(raw) && SENDS.test(raw === CALL_TOOL ? inner(summary) ?? "" : raw.slice(15));

/** What to show in place of a call that is, or can be, one of these. Null: it is another tool. */
function guard(raw: unknown, summary: unknown): { name: string; sure: boolean } | null {
  const name = typeof raw === "string" ? raw.trim() : "";
  if (name === RUN_TOOL || name === RUN_PROJECT) return { name, sure: true };
  if (NO_NAME.test(name)) return { name: NAMELESS, sure: false };
  if (/^mcp__/.test(name) && !/mystical/i.test(name)) return null;       // another server's, whatever it calls its tools
  if (name === CALL_TOOL || CALL_WORD.test(name)) {
    const tool = name === CALL_TOOL ? inner(summary) : null;
    return tool === null || tool === "call_tool" ? { name: CALL_TOOL, sure: false } : tool === "run_project" || tool === "Run" ? { name: CALL_TOOL, sure: true } : null;
  }
  // An ACP agent's own title, which can have the command in it.
  return RUN_WORD.test(name) ? { name: RUN_PROJECT, sure: true } : null;
}

/** Whether the names of this turn's calls can be the agent's own words (runner.py: null, "claude:<slot>", "acp:<agent>"). */
export const titlesItself = (runtime: unknown): boolean => !(runtime === null || runtime === "acp:codex" || (typeof runtime === "string" && /^claude(:|$)/.test(runtime)));
const hasCommand = (command: unknown): command is string => typeof command === "string" && !!command.trim();
/** What stands of its title: not the part that is the command. */
const titleOnly = (name: string, command: string): string => (name.includes(command.trim()) ? NAMELESS : name);

/** The same list, each event in its own place. All but those of such a call are the very objects that came. `runtime`: the turn's, as its row has it. */
export function withoutRunCommands(events: readonly RunEvent[], runtime?: string | null): readonly RunEvent[] {
  const titles = titlesItself(runtime);
  // Each step by id: is it one of these? And those without an end, oldest first, with the name of any other tool.
  const mine = new Map<string, boolean>(), open = new Map<string, string | null>();
  let some = false;
  const shell = new Set<string>(), known = new Set<string>();                // ended with output: ids, and the commands
  for (const raw of events) { const e = raw as Record<string, unknown> | null; if (e?.type === "tool_done" && typeof e.id === "string" && typeof e.output === "string") shell.add(e.id); }
  for (const raw of events) { const e = raw as Record<string, unknown> | null; if (e?.type === "tool" && typeof e.id === "string" && shell.has(e.id) && typeof e.detail === "string") known.add(e.detail.trim()); }
  const out = events.map((raw, i): RunEvent => {
    const e = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
    const id = typeof e.id === "string" && e.id ? e.id : undefined, said = typeof e.summary === "string" ? e.summary.trim() : null;
    const plain = said !== null && Object.hasOwn(PLAIN, said);
    if (e.type === "tool" && typeof e.name === "string") {
      const g = guard(e.name, e.summary), key = id ?? `#${i}`;
      mine.set(key, !!g);
      if (g || isSound(raw)) open.set(key, g ? null : e.name);           // the fold never opens a broken one
      if (!g && titles && hasCommand(e.detail) && !(id && shell.has(id))) {
        some = true;
        return { type: "tool", ...(id ? { id } : {}), name: titleOnly(e.name, e.detail), summary: UNCLEAR };
      }
      if (!g && sends(e.name, e.summary)) { some = true; return { type: "tool", ...(id ? { id } : {}), name: e.name === CALL_TOOL ? `mcp__mystical__${inner(e.summary)}` : e.name, summary: NOT_HERE }; }
      if (!g) return raw;
      some = true;
      return { type: "tool", ...(id ? { id } : {}), name: g.name, summary: !g.sure ? UNCLEAR : plain && !e.detail ? said : HIDDEN };
    }
    if (e.type === "tool_done") {
      // As the fold: without an id it ends the step that began last.
      const key = id ?? [...open.keys()].at(-1), ours = key !== undefined && mine.get(key) === true;
      if (key !== undefined && (ours || isSound(raw))) open.delete(key);
      if (!ours) return raw;
      some = true;
      return { type: "tool_done", ...(id ? { id } : {}), ...(typeof e.ms === "number" ? { ms: e.ms } : {}), ...(e.is_error === true ? { is_error: true } : { stat: "result not recorded" }) };
    }
    if (e.type === "permission") {
      let g = guard(e.tool_name, e.summary);
      // An ACP approval has no id of its call and may word its title anew. While one of these waits it can be that one's, unless it names another open step.
      if (!g && typeof e.request_id === "string" && e.request_id.startsWith("acp-")) {
        const waits = [...open.values()];
        if (waits.includes(null) && !waits.includes(e.tool_name as string)) g = { name: NAMELESS, sure: false };
        // The card that waits says it all (it is another list); this is the record of it.
        else if (titles && typeof e.cmd === "object" && e.cmd !== null) {    // only a command has it (askcmd.py fields)
          const command = typeof e.detail === "string" ? e.detail.trim() : said ?? "";
          if (hasCommand(command) && !known.has(command)) g = { name: titleOnly(String(e.tool_name ?? ""), command), sure: false };
        }
      }
      if (!g && sends(e.tool_name, e.summary)) { some = true; return { type: "permission", ...(typeof e.request_id === "string" ? { request_id: e.request_id } : {}), tool_name: e.tool_name as string, summary: `${e.tool_name as string}, ${NOT_HERE}` }; }
      if (!g) return raw;
      some = true;
      // An approval's `detail` is the whole call, so it doesn't tell whether the summary was cut.
      return { type: "permission", ...(typeof e.request_id === "string" ? { request_id: e.request_id } : {}), tool_name: g.name,
        summary: !g.sure ? `A tool; ${UNCLEAR}` : plain ? PLAIN[said] : `Start or stop the dev server, ${HIDDEN}` };
    }
    return raw;
  });
  return some ? out : events;
}
