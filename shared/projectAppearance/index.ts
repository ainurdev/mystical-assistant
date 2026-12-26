/** How a desktop's projects look, and changing that there. No dependency but shared/node, no platform API. */
export { APPEARANCE_ROUTES, folderName, letters, mayChange, readListing, readMark, type Mark, type Plate } from "./wire.ts";
export { LOGO_BYTES, proveLogo } from "./picture.ts";
export { createAppearanceBook, type AppearanceBook, type NoPicture, type Picture } from "./book.ts";
export { badName, createAppearanceEditor, nameOn, NAME_MAX, sayMark, type AppearanceEditor, type Change, type EditProblem, type EditResult, type MarkWish, type RepoPicture, type Review, type Saved, type Sheet } from "./edit.ts";
export { effects, SCOPE, sayEditProblem, sayNoPicture } from "./words.ts";
