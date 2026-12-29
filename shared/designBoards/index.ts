/** Design boards for the app: what a desktop says, a drawing of a page, comments and reviewed feedback. No dependency, no platform API. */
export * from "./wire.ts";
export * from "./book.ts";
export * from "./words.ts";
export * from "./critique.ts";
export { createBoardsClient, type BoardProblem, type BoardResult, type BoardsClient } from "./client.ts";
export { draw, type BoxStyle, type Drawing, type Drawn, type NoteKind, type PictureHead, type Span } from "./draw.ts";
export { aboutOf, pathOf, wordsIn, type El } from "./html.ts";
export type { Screen } from "./css.ts";
export { feedbackGate, type FeedbackGate, type SendGuard } from "./gate.ts";
export { feedbackText, refLine } from "./message.ts";
