/* A project's docs on the phone. Wiring: contract/projectDocs/README.md. */
export { ProjectDocs, type ProjectDocsProps } from "./ProjectDocs";
export type { DocFileTarget } from "./Reader";
/* For strings other parts already have. It opens and fetches nothing. */
export { MarkdownText, type DrawView, type MarkdownTextProps } from "./Markdown";
export { createDocs, type DocsBook, type Draft } from "../../../shared/projectDocs/index.ts";
