/** What a phone may say about a desktop's dev servers. No dependency, no platform API, no mock, no request of its own. */
export { lastAsked, RUN_TOOL, type Asked, type RowLike } from "./seen.ts";
export { chatsByPlace, NOTHING, take, type ChatAt, type Held, type Place, type PlaceProblem, type PlaceReader, type PlaceResult, type Places } from "./places.ts";
export { canRetry, clock, nameOfPlace, reasons, sayAsked, sayAskedShort, sayPlaceProblem, startHow, stopHow, type Reason } from "./words.ts";
