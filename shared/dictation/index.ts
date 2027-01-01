/** Voice input: what the dashboard and the phone app share. mic.ts is the button, recorder.ts one recording, box.ts and keys.ts the phone's own. */
export * from "./answers.ts";
export { SpokenBox } from "./box.ts";
export * from "./gesture.ts";
export * from "./keys.ts";
export * from "./mic.ts";
export { base64, inSettings, leftOpen, mayAutoSend, micWords, RATE, SEND_PAUSE_MS, type Deps, type End, type RecordingFor, type SocketLike, type StartAnswer, type Written } from "./recorder.ts";
export { behind, spaced } from "./spacing.ts";
export type * from "./types.ts";
