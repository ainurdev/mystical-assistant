/** What teammates sent, what you sent, and what sharing a chat would include. No dependency, no platform API, nothing stored. */
export { blocked, createTeamShares, mayReview, sentOf, threadOf, type Gate, type ListedChat, type OwnChat, type Room, type Slot, type Source, type TeamShares, type Why } from "./book.ts";
export { ago, apart, COPY_LIMITS, desktopName, isBusy, KIND, n, nameComing, nameGot, nameSent, peopleOf, sayComing, sayCopy, sayEntry, sayFacts, sayHidden, sayOlder, sayOnDesktop, sayOpen, sayRead, sayRelation, sayReview, saySent, saySentMore, sayTag, sayWhy, type Point, type ReviewPart, type GotName, type SentName } from "./words.ts";
export { rowsOf, type CopyRow } from "./rows.ts";
export type { Before, Copy, CopyTurn, Overview, Part, Person, Preview, Received, Sent } from "./wire.ts";
