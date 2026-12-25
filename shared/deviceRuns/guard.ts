/**
 * What the app's ordinary ways to a chat need to know: the list, search, a found message, the queue,
 * and opening. Pure: the common guard (shared/node readOnly, shared/sessions) belongs to the app and
 * asks here.
 *
 * Two kinds of chat must not be mixed up:
 * - A chat that hosted a teammate's run has the origin "device-run:<connection id>", on the desktop
 *   that ran it. A copy of it on another desktop has "mirror:<node id>" and the first one as
 *   `mirror.origin`. No device may write in either: that desktop refuses every turn
 *   (bridge/team.py refusal), whatever the phone's access.
 * - A chat that asked for a run is somebody's ordinary chat, of any origin. It is never "hosted",
 *   and stays as writable as it was. Only the report in it is kept off the phone (sent.ts).
 */
import { readHosted, type HostedRun } from "./hosted.ts";
import { readReturned } from "./sent.ts";
import { returnedText } from "./said.ts";
import { hostedTitle } from "./words.ts";

export interface HostedEntry {
  run: HostedRun;
  /** In place of the row's title, which is the asker's words. */
  title: string;
}
/**
 * For a row of `GET sessions`: null when it is any other chat. When it isn't null, show `title`, open
 * `HostedRun` in place of the chat, and ask for none of `sessions/<id>`, `run`, `queue`, a draft or an upload.
 */
export function hostedEntry(nodeId: string, row: unknown): HostedEntry | null {
  const run = readHosted(nodeId, row);
  return run && { run, title: hostedTitle(run) };
}

/** What a hit has, of shared/node's SearchHit or the sidebar's own. */
interface Hit { snippet: string; title?: string | null }
export const REPORT_SNIPPET = "Words from a device run's report. They aren't shown on the phone.";
/**
 * One search hit. `row`: the chat's row from that same desktop's list, or null when it isn't in it.
 * Null back: leave the hit out, it is out of a teammate's run. `returned`: the turn it is in is known to
 * be a returned report (`SentRuns.marks`). Without it only a hit on the report's first words is told apart.
 */
export function safeHit<H extends Hit>(hit: H, nodeId: string, row: unknown, returned = false): H | null {
  if (hostedEntry(nodeId, row)) return null;
  return returned || hit.snippet.includes("The device run you sent finished") ? { ...hit, snippet: REPORT_SNIPPET } : hit;
}

/** A found message's prompt, and who it is from: the desktop's search calls every prompt "yours". */
export const safePrompt = (turn: { prompt: string; sent_by?: string | null }): { text: string; byMystical: boolean } =>
  turn.sent_by === "mystical:device" ? { text: returnedText(readReturned(turn.prompt)), byMystical: true } : { text: turn.prompt, byMystical: false };
