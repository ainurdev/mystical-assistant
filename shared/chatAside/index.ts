/** Explain or translate a passage of an answer (SES-17). No dependency, no platform API, no mock. */
export { isErrorShaped, saidIn, type EventLike, type Said, type TurnLike } from "./said.ts";
export { aroundOf, isExact, isOdd, lengthOf, MOST, MOST_AROUND, move, partsOf, plain, spanning, unseenIn, wholeOf, wordsOf, type BlockLike, type By, type Edge, type Part, type Range } from "./passage.ts";
export { createChatAside, gateOf, type Action, type Answer, type At, type Blocked, type ChatAside, type Draft, type Gate, type Got, type Language, type Proposal, type Ready, type Reply, type Why } from "./ask.ts";
export { costOf, countOf, doing, keptOf, LANGUAGES, languageOf, sayWhy } from "./words.ts";
