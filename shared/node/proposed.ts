/**
 * Desktop changes this app hopes for. No desktop has any of them.
 *
 * C1, C4, C6 and C8 are proposals in the mobile plan (section 7); every name and shape
 * below was chosen here and can still change. They live apart from wire.ts so that no
 * screen mistakes one for a fact. The client uses a feature only when the desktop itself
 * lists it in /node/info, so against today's desktops this file does nothing.
 *
 * C2 (a Chats grant) isn't here: the owner hasn't approved it, and guessing at it would
 * put a permission nobody gave into the app.
 */
import type { NodeInfo } from "./wire.ts";

/** "run_key" is C4, "run_wait" C6, "gzip" C8. "run_target" and "send_only_if" are no guess: a desktop has them (target.ts). "queue_rows" only a candidate has (controls.ts `line`). */
export type Feature = "run_key" | "run_wait" | "gzip" | "run_target" | "send_only_if" | "queue_rows";
const FEATURES: readonly Feature[] = ["run_key", "run_wait", "gzip", "run_target", "send_only_if", "queue_rows"];

/** C1: what /node/info would add. */
export interface ProposedInfo {
  protocol: number;
  protocol_min: number;
  version: string;
  features: string[];
  /** C4: how long the desktop remembers a key, in seconds. */
  run_key_ttl_s?: number;
}
/** C1: what a clock refusal would add, the desktop's own time in epoch seconds. */
export interface ProposedClockRefusal { now?: number }

/** C4: POST run would take `key`. The same key gives the first turn again; with other content, 409 "key_reused". */
export interface ProposedRunKey { key: string }
/** C4: GET run-key/<key>. */
export type ProposedKeyLookup = { found: true; job_id: string; session_id: string } | { found: false };

/** C6: GET run/<job>?wait=<s>&list=<mark>, up to 25 s. `list` changes when the job's event list is a new one. */
export interface ProposedRunMark { list?: string }
export const MAX_WAIT_S = 25;

// C8 needs no field: native sends Accept-Encoding and hands over parsed JSON either way.

/** The protocol this client speaks. */
export const PROTOCOL = 1;

export function readProposed(info: NodeInfo & Partial<ProposedInfo>): { protocol: number | null; tooNew: boolean; version: string | null; features: ReadonlySet<Feature>; keepsKeysS: number | null } {
  const listed = Array.isArray(info.features) ? info.features : [];
  return {
    protocol: typeof info.protocol === "number" ? info.protocol : null,
    // The desktop no longer serves what this app speaks: the app needs the update.
    tooNew: typeof info.protocol_min === "number" && info.protocol_min > PROTOCOL,
    version: typeof info.version === "string" ? info.version : null,
    keepsKeysS: listed.includes("run_key") && typeof info.run_key_ttl_s === "number" ? info.run_key_ttl_s : null,
    features: new Set(FEATURES.filter((f) => listed.includes(f))),
  };
}
