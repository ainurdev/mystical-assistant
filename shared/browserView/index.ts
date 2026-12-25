/** The shared browser for the app: which tabs a chat's browser has on its desktop. No dependency, no platform API. */
export { cantLook, createBrowserLooks, EMPTY, runsElsewhere, tabsOf, targetKey, type BrowserLook, type BrowserLooks, type BrowserProblem, type BrowserTarget, type TabsOf } from "./look.ts";
export { MAX_TABS, placeOf, readState, titleOf, type BrowserSeen, type BrowserTab, type Place } from "./read.ts";
export * from "./words.ts";
