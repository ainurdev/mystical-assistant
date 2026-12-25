/* One press, one read. Files (#72) reads a file when its page is mounted, and mounts everything anew when
   the folder it is given changes. That folder comes from the open chat, which is unknown for the first
   moment, can go for a moment later, and changes when the chat is moved. Each would read the file again.

   So while a file is open the panel stands in that file's own checkout. And a file whose tab went away
   by any other road than its ✕ or Back is given up: coming back to Files shows the folder, not that file. */
import { useEffect, useRef } from "react";
import type { FileTarget } from "../../../shared/fileReferences/index.ts";

export interface HandedFile {
  file: FileTarget | null;
  /** The open chat's `cwd`, null while it isn't known. */
  folder: string | null;
  /** The panel is drawn: its desktop and project are known. */
  shown: boolean;
  /** Forget this very file. By then another one can be the one that is wanted. */
  onGone: (file: FileTarget) => void;
}

/** `folder` for FilesDetail. */
export function useHandedFile({ file, folder, shown, onGone }: HandedFile): string | null {
  const gone = useRef(onGone);
  useEffect(() => { gone.current = onGone; });
  useEffect(() => (shown && file ? () => gone.current(file) : undefined), [shown, file]);
  return file ? file.place.path : folder;
}
