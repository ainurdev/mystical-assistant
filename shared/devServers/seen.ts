/**
 * The last time a chat's agent used Mystical's Run tool, read from rows the app already shows.
 *
 * It is a record of a request, never a status. The desktop keeps no outcome with it (a tool's
 * answer is stored as "3 lines": bridge/transcript_jsonl.py result_stat), and the server can have
 * ended, been replaced or been started from elsewhere since. So nothing here says "running".
 *
 * The step's text is the event's `summary`: the first 120 characters of the command line as it was
 * given, unmasked, so it can hold a password. The event's `detail` has up to 16,000 of them. The text
 * is compared and dropped, `detail` is never read, and no field of `Asked` can carry either.
 */

/** The name Claude Code gives the tool (bridge/verify_mcp.py, runner.py "verify"). Other agents get mcp__mystical__run_project or a name of their own (gateway.py), and those are not seen. */
export const RUN_TOOL = "mcp__verify__Run";

/** The parts of shared/sessions' `Row` this needs, so its rows go in as they are. */
export interface RowLike { k: string; turn: string; at?: number; steps?: readonly { name: string; text: string; state: string }[] }

export interface Asked {
  /** "unclear": it came with a command, and then the record doesn't tell a start from a stop. */
  what: "start" | "stop" | "unclear";
  /** The call itself, not the server. "failed" also covers a call that was denied. */
  call: "running" | "ended" | "failed" | "unknown";
  /** When the turn it was in began, epoch seconds. Null: not known. */
  turnAt: number | null;
}

export function lastAsked(rows: readonly RowLike[]): Asked | null {
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i]!, step = [...(row.steps ?? [])].reverse().find((s) => s.name === RUN_TOOL);
    if (!step) continue;
    const text = step.text.trim(), began = rows.find((r) => r.k === "prompt" && r.turn === row.turn)?.at;
    return {
      what: text === "action=stop" ? "stop" : text === "" || text === "action=start" ? "start" : "unclear",
      call: step.state === "running" ? "running" : step.state === "done" ? "ended" : step.state === "failed" ? "failed" : "unknown",
      turnAt: began !== undefined && Number.isFinite(began) && began > 0 ? began : null,
    };
  }
  return null;
}
