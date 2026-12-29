/** Terminals of a paired desktop. No dependency, no platform API, no mock. */
export { createTerminalsClient, inTarget, isAt, sameTarget, type Checkout, type Made, type Size, type Target, type Terminal, type TerminalProblem, type TerminalResult, type TerminalsClient, type Unsettled } from "./client.ts";
export { createAttached, realTimer, TRIES, type Attached, type AttachedState, type Phase, type Timer } from "./attach.ts";
export { sendProtected, whoAsks, type Asking, type ProtectedEnd } from "./guard.ts";
export { badLine, createTyping, ctrlText, FIELD_MAX, keyText, LINE_MAX, typed, type Key, type Typing } from "./keys.ts";
export { atCursor, HISTORY, Screen, textOf, type Colour, type Row, type Run, type Shot, type Style } from "./screen.ts";
export type { StreamEnd, StreamEvents, TerminalStream, TerminalStreams } from "./stream.ts";
export { CHANNEL, CLOSE, MAX_TERMINALS, REPLAY_BYTES, TERMINAL_ROUTES } from "./wire.ts";
export { canRetry, markOf, nameOfCheckout, nameOfTarget, namesOf, sayBadLine, sayPhase, sayProblem } from "./words.ts";
