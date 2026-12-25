/** Device runs as a phone may show them: read only, and without a request of its own. contract/deviceRuns/README.md has the wiring. */
export { endsAccess, FRESH_S, hostedState, isFresh, isHostedRun, mayShow, readHosted, type Contact, type HostedEnd, type HostedRun, type HostedState } from "./hosted.ts";
export { CANCEL_TOOL, LIST_TOOL, readReturned, RUN_TOOL, sentRuns, withoutReport, withoutRunDetails, type CallState, type Returned, type SentMark, type SentRuns, type TurnRead } from "./sent.ts";
export { hostedEntry, REPORT_SNIPPET, safeHit, safePrompt, type HostedEntry } from "./guard.ts";
export { endWords, returnedLine, returnedText } from "./said.ts";
export * from "./words.ts";
