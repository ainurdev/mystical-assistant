/* Projects, worktrees and workspaces of a paired desktop, for the sidebar's slots. Wiring, line by
   line: contract/projects/README.md. */
export { ProjectDetail, type ProjectDetailProps } from "./ProjectDetail";
export { WorktreeChoice, usePick } from "./Worktrees";
export { DesktopPanel, DesktopProjects, DesktopWorkspaces, type DesktopProps } from "./Desktop";
export { createPlaces, nameOf, placeStart, type Places } from "./places";
export { sidebarMachine, sidebarProjects } from "./lists";
