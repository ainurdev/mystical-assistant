/* Whether agents may commit and push in one chat or one project. Wiring: contract/gitLevels/README.md. */
export { createGitLevels, type Cut, type GitLevels } from "./gitLevels";
export { GitLevelPage, type GitLevelPageProps } from "./GitLevelPage";
export type { GitTarget } from "../../../shared/gitLevels/index.ts";
