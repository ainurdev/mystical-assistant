/* The Git tab of a chat's detail panel. Wiring, limits and checks: contract/git/README.md. */
export { GitDetail, type GitDetailProps } from "./GitDetail";
export { createGitClient, folderOf, type GitClient, type Place } from "../../../shared/git/index.ts";
