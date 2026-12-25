/** Commands, paths and code names for the message being typed. What each file holds stands at its top. */
export { chatWords, codeLike, type WordRow, type WordTurn } from "./words.ts";
export { insertAt, pathOf, readSpot, sameSpot, type Box, type Spot } from "./spot.ts";
export { gateOf, type ChatView, type Gate } from "./gate.ts";
export { createComposerSuggestions, type Ask, type ComposerSuggestions, type Found, type Got, type Why } from "./look.ts";
export { askFor, optionsFrom, type Kind, type Option } from "./options.ts";
export { sayAsk, sayFound, sayOption, sayWhy } from "./say.ts";
export { createSuggester, type DraftOwner, type Look, type Suggester } from "./session.ts";
export { createBox, type FieldBox } from "./field.ts";
