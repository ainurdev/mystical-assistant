/** Rivendell jobs of a paired desktop: read, sort, say. contract/rivendellJobs/README.md has the wiring. */
export { createRivendellJobsClient, type RivendellJobsClient } from "./client.ts";
export { boardOf, connectionName, laneOf, LANES, sameJob, titleOf, type Board, type FiledAs, type Job, type Lane, type State } from "./board.ts";
export { latest, type Latest } from "./latest.ts";
export { kindName, kindOf, KNOWN_KINDS, type Kind } from "./kinds.ts";
export { jobChat, plain, QUEUE_ROUTE, readFiled, readRow, whyOf, type Filed, type QueueRow, type Why } from "./wire.ts";
export * from "./words.ts";
