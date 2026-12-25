/* Team shares: what came, what went, a received chat to read, and what sharing one of yours would
   include. It sends nothing. Wiring: contract/teamShares/README.md. */
export { TeamSharesPage, type TeamSharesPageProps } from "./TeamSharesPage";
export { ReviewShareRow, TeamSharesRow } from "./Entries";
export { createTeamShares, desktopName, mayReview, type OwnChat, type TeamShares } from "../../../shared/teamShares/index.ts";
