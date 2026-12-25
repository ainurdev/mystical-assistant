/* A report or a plan of a chat, whole and formatted. Wiring: contract/chatReports/README.md. */
export { ChatReports, type ChatReportsProps } from "./ChatReports";
export { recordDetail } from "./RecordDetail";
export type { RenderText } from "./Words";
export { createReports, gateOf, type Gate, type Reports } from "../../../shared/chatReports/index.ts";
