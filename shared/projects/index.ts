/** Projects, worktrees and workspaces of a paired desktop. No dependency, no platform API, no mock. */
export * from "./wire.ts";
export { badBranch, branchFor, createProjectsClient, workspaceOf, WORKSPACE_NAME_MAX, type Checkout, type Checkouts, type Created, type Folder, type KeptWhy, type NewProject, type ProjectInfo, type ProjectList, type ProjectProblem, type ProjectResult, type ProjectsClient, type ProjectsOptions, type RemovalReview, type SafeRemove, type WorkspaceInfo, type Workspaces } from "./client.ts";
export * from "./place.ts";
export * from "./pins.ts";
export { sayProjectProblem } from "./words.ts";
