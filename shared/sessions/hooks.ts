/**
 * The desktop's one warning that a Codex turn runs without Mystical's hooks (bridge/runner.py
 * `_consume_codex` at 89bc66d1). It comes as a plain `log` event with no code of its own, so it is
 * known by its source and its whole text, and by nothing less. Codex's other lines have the same
 * source, and an agent can write the same sentence in a message or a command's output.
 *
 * Without it nothing is known: a desktop that words it otherwise, a failure before the check of the
 * trust, and a hook that fails later say nothing here. So no row ever says that the hooks do work.
 */
import type { RunEvent } from "../node/index.ts";

const SAID = "Codex wouldn't trust Mystical's hooks here, so this turn runs without the git level's live check (git's own hooks still hold OFF) and without rules.";

export const HOOKS_TITLE = "Codex didn't trust Mystical's hooks";
/** For a turn that runs and for one that is over. */
export const HOOKS_TEXT = "Mystical reported this turn as running without the Git level's live check and without rules. Git's own hooks still hold OFF.";

/** `runtime`: the turn's. A turn that ran on another node has that node's name there and not its agent's, and a row this phone made has none. */
export function isHooksWarning(e: RunEvent, runtime?: string | null): boolean {
  const { type, src, text, label, error } = e as Record<string, unknown>;
  return type === "log" && src === "codex" && text === SAID && !label && !error
    && (runtime === undefined || runtime === "acp:codex" || !!runtime?.startsWith("node:"));
}
