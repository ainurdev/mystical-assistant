/* Rename a chat, archive it, reopen it, and star it on this phone. Wiring: contract/chatManagement/README.md. */
export { createManagement, localOf, withStars, type Management } from "./manage";
export { ChatSteps, type ChatHooks, type ChatStepsProps } from "./ChatSteps";
export { ArchivedPage, type ArchivedPageProps } from "./ArchivedPage";
export { Go } from "./parts";
