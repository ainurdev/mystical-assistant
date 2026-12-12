/* How a turn ended, as the transcript's lookout plays it (components/hud/LookoutScene)
   and as the sidebar row marks it (store.ending, on the server, reads the same rule
   off two columns). A stop — yours, or the bridge going down mid-turn — is
   "interrupted"; an error is "failed", except an answer that arrived anyway
   (`delivered`) and the limit and credits stops, which have their own cards. */
import type { Ending } from "./lanes";

const STOP_CODES = new Set(["stopped", "interrupted", "restarted"]);
const NO_END_CODES = new Set(["delivered", "limit", "credits"]);

export function turnEnding(t: { status: string; events: { type: string }[]; outcome?: { code: string } | null }): Ending | null {
  if (t.status === "running") return null;
  if (t.events.some((e) => e.type === "stopped")) return "interrupted";
  if (t.status !== "error") return null;
  const code = t.outcome?.code;
  if (code && NO_END_CODES.has(code)) return null;
  return code && STOP_CODES.has(code) ? "interrupted" : "failed";
}
