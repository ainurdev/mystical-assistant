/** Links to try, all invented: for the check here and for an emulator over contract/'s sample desktops (README.md has the commands). */
import { IDS } from "../mock/index.ts";
import { TEAM_CHAT } from "../mock/received.ts";

const chat = (id: string) => `mystical://session/${id}`;
export const LINKS = {
  app: "mystical://open",
  /** "Split the basket rules", at Studio only. */
  studioOnly: chat(IDS.longChat),
  /** On two desktops: "Tidy the reading list" at Studio, "Try the new checkout" at Laptop. */
  twin: chat(IDS.shortChat),
  /** The same chat, in the desktop's other form. */
  twinOther: `mystical://open?s=${IDS.shortChat}`,
  /** A teammate's at Studio, and an ordinary one at Laptop. */
  teammate: chat(TEAM_CHAT),
  /** Archived at Studio, so in no list. */
  archived: chat(IDS.archivedChat),
  nowhere: chat("0".repeat(32)),
  command: "mystical://restart",
} as const;
