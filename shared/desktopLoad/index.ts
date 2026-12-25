/** How busy a paired desktop is, for the app. One read, on a tap. No dependency, no platform API. */
export { createDesktopLoads, EMPTY, type DesktopLoads, type LoadProblem, type LoadState, type Sighting } from "./load.ts";
export { readLoad, type LoadReading, type Measured } from "./read.ts";
export { age, isOld, lines, OLD_MS, problemWords, spoken, unsupported, type Line, type Words } from "./words.ts";
