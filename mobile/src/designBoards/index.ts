/* Design boards on the phone. Wiring: contract/designBoards/README.md. */
export { BoardsHost, DesignCard, ProjectBoards, TaskDesigns } from "./Boards";
export type { BoardPlace, DesktopHandOff } from "./BoardScreen";
export { createBoards, feedbackGate, type Boards, type SendGuard, type UnsureStore } from "../../../shared/designBoards/index.ts";
