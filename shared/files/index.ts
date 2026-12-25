/** The files of a checkout on a paired desktop. No dependency, no platform API, no mock. */
export { badPath, createFilesClient, EDIT_MAX, misfit, placeName, readOnly, samePlace, type FilesClient, type FilesProblem, type FilesResult, type FileTarget, type Folder, type Hit, type OpenFile, type OpenPlace, type Place, type ReadOnlyWhy, type TextFile } from "./client.ts";
export { createEdits, type Edit, type Edits, type EditState, type Phase } from "./edits.ts";
export { diffLines, type Diff, type DiffRow } from "./diff.ts";
export { FILE_SAVE } from "./proposed.ts";
export { FILE_ROUTES, HITS_MAX } from "./wire.ts";
export { sayFilesProblem, sayReadOnly } from "./words.ts";
