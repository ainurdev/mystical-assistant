/** Terminals of a paired desktop. No dependency, no platform API, no mock. */
export { createTerminalsClient, inTarget, sameTarget, type Checkout, type Made, type Size, type Target, type Terminal, type TerminalProblem, type TerminalResult, type TerminalsClient, type Unsettled } from "./client.ts";
export { createAttached, realTimer, TRIES, type Attached, type AttachedState, type Phase, type Timer } from "./attach.ts";
export { badLine, ctrlText, keyText, LINE_MAX, typed, type Key } from "./keys.ts";
export { atCursor, HISTORY, Screen, textOf, type Colour, type Row, type Run, type Shot, type Style } from "./screen.ts";
export type { StreamEnd, StreamEvents, TerminalStream, TerminalStreams } from "./stream.ts";
export { CHANNEL, CLOSE, MAX_TERMINALS, REPLAY_BYTES, TERMINAL_ROUTES } from "./wire.ts";
export { canRetry, nameOfCheckout, nameOfTarget, namesOf, sayBadLine, sayPhase, sayProblem } from "./words.ts";
