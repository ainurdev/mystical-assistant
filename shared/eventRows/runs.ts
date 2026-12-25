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
 * It makes new objects and changes none. A step keeps the name it came with, because #91's lastAsked goes
 * by that and sees Claude's only: "action=stop", "action=start" or no text; any other is "unclear" there.
 */
import type { RunEvent } from "../node/index.ts";
import { isSound } from "./read.ts";

export const RUN_TOOL = "mcp__verify__Run", RUN_PROJECT = "mcp__mystical__run_project";
const HIDDEN = "its details aren't shown here";
/** What was asked, where the record has nothing else. No words at all is no word on the direction either. */
const PLAIN: Record<string, string> = { "": "Dev server, start or stop not recorded", "action=start": "Start the dev server", "action=stop": "Stop the dev server" };
const WORD = /(^|[^A-Za-z0-9])run_project(?![A-Za-z0-9_])/;

/** The name to show for a call that is one of these, else null. */
function runName(name: unknown, summary: unknown): string | null {
  if (typeof name !== "string") return null;
  if (name === RUN_TOOL || name === RUN_PROJECT) return name;
  // Through call_tool, which refuses it but leaves the arguments on record, or an approval of Codex's without the tool's name.
  if (/^mcp__mystical__(call_tool|tool)$/.test(name)) return typeof summary === "string" && WORD.test(summary) ? name : null;
  // An ACP agent's own title, which can have the command in it.
  return WORD.test(name) ? RUN_PROJECT : null;
}

/** The same list, each event in its own place. All but those of such a call are the very objects that came. */
export function withoutRunCommands(events: readonly RunEvent[]): readonly RunEvent[] {
  const run = new Map<string, boolean>(), open = new Set<string>();     // each step by id; those without an end, oldest first
  let some = false;
  const out = events.map((raw, i): RunEvent => {
    const e = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
    const id = typeof e.id === "string" && e.id ? e.id : undefined, said = typeof e.summary === "string" ? e.summary.trim() : null;
    const plain = said !== null && Object.hasOwn(PLAIN, said);
    if (e.type === "tool") {
      const name = runName(e.name, e.summary), key = id ?? `#${i}`;
      if (!name && !isSound(raw)) { run.set(key, false); return raw; }  // the fold never opens it
      run.set(key, !!name); open.add(key);
      if (!name) return raw;
      some = true;
      return { type: "tool", ...(id ? { id } : {}), name, summary: plain && !e.detail ? said : HIDDEN };
    }
    if (e.type === "tool_done") {
      // As the fold: without an id it ends the step that began last.
      const key = id ?? [...open].at(-1), mine = key !== undefined && run.get(key) === true;
      if (key !== undefined && (mine || isSound(raw))) open.delete(key);
      if (!mine) return raw;
      some = true;
      return { type: "tool_done", ...(id ? { id } : {}), ...(typeof e.ms === "number" ? { ms: e.ms } : {}), ...(e.is_error === true ? { is_error: true } : { stat: "result not recorded" }) };
    }
    if (e.type === "permission") {
      const name = runName(e.tool_name, e.summary);
      if (!name) return raw;
      some = true;
      // An approval's `detail` is the whole call, so it doesn't tell whether the summary was cut.
      return { type: "permission", ...(typeof e.request_id === "string" ? { request_id: e.request_id } : {}), tool_name: name, summary: plain ? PLAIN[said] : `Start or stop the dev server, ${HIDDEN}` };
    }
    return raw;
  });
  return some ? out : events;
}
