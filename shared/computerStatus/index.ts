/** Computer use for the app: whether a chat drives its desktop, and where a person can stop it. It sends no Stop. No dependency, no platform API. */
export { cantLook, createComputerLooks, EMPTY, runsElsewhere, targetKey, type ComputerLook, type ComputerLooks, type ComputerProblem, type ComputerTarget, type Sighting } from "./look.ts";
export { readStatus, type ComputerSeen } from "./read.ts";
export * from "./words.ts";
