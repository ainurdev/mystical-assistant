/**
 * Mystical's Run tool (start or stop a dev server), before a transcript draws it.
 *
 * Its `summary` is the raw command line, `detail` the whole of a long one, and the `stat` of a failed
 * call is the error's own text, so each can hold a password. A call that ended says how many lines
 * came back and nothing of the server. So of a Run only this is left: that it was asked, start or stop
 * where that is certain, how the call itself ended, and its place and ids.
 *
 * The step stays a `tool` with its name, as #91's lastAsked finds it: "action=stop", "action=start"
 * or no text, and any other text is "unclear" there.
 */
import type { RunEvent } from "../node/index.ts";

/** As Claude Code and Codex name it. An agent with a name of its own for it isn't recognised. */
export const RUN_TOOL = "mcp__verify__Run";
const HIDDEN = "its command isn't shown here";
const PLAIN: Record<string, string> = { "": "Run: start the dev server", "action=start": "Run: start the dev server", "action=stop": "Run: stop the dev server" };

/** The same list, each event in its own place. All but a Run's are the very objects that came. */
export function withoutRunCommands(events: readonly RunEvent[]): readonly RunEvent[] {
  const open = new Map<string, boolean>();                // steps without an end, by id: is it a Run?
  let some = false;
  const out = events.map((raw, i): RunEvent => {
    const e = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
    const id = typeof e.id === "string" && e.id ? e.id : undefined, said = typeof e.summary === "string" ? e.summary.trim() : null;
    const sure = said !== null && Object.hasOwn(PLAIN, said) && !e.detail;
    if (e.type === "tool") {
      const run = e.name === RUN_TOOL;
      open.set(id ?? `#${i}`, run);
      if (!run) return raw;
      some = true;
      return { type: "tool", ...(id ? { id } : {}), name: RUN_TOOL, summary: sure ? said : HIDDEN };
    }
    if (e.type === "tool_done") {
      // As the fold: without an id it ends the step that began last.
      const of = id ?? [...open.keys()].at(-1), run = of !== undefined && open.get(of) === true;
      if (of !== undefined) open.delete(of);
      if (!run) return raw;
      some = true;
      return { type: "tool_done", ...(id ? { id } : {}), ...(typeof e.ms === "number" ? { ms: e.ms } : {}), ...(e.is_error === true ? { is_error: true } : { stat: "result not recorded" }) };
    }
    if (e.type === "permission" && e.tool_name === RUN_TOOL) {
      some = true;
      // An approval's `detail` is the whole call, so it says nothing about whether the summary was cut.
      return { type: "permission", ...(typeof e.request_id === "string" ? { request_id: e.request_id } : {}), tool_name: RUN_TOOL, summary: said !== null && Object.hasOwn(PLAIN, said) ? PLAIN[said] : `Run, ${HIDDEN}` };
    }
    return raw;
  });
  return some ? out : events;
}
