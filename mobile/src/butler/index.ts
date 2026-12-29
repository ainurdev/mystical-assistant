/* A Butler on a paired desktop. The engine is shared/butler; make one
   `createButlers({ app, link, madeHere })` outside render and give it to the provider. How it goes
   into the shell, line by line, is in contract/butler/README.md. */
export { ButlersProvider, useButler, useButlers, useButlerTabs, BUTLER_TAB, type OpenDesk } from "./context";
export { ButlerPanel, type ButlerPanelProps } from "./ButlerPanel";
export { ButlerStrip, type ButlerStripProps } from "./ButlerStrip";
export { sidebarPins } from "./adapt";
