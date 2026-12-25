/**
 * This phone's own pickers, as the chat's attach sheet takes them (controls/tray.ts).
 *
 * Both are the system's: they show the person's pictures and files and hand over only what was
 * tapped, so the app asks for no permission. A picked file is copied into the app's cache by the
 * picker. Staged files live in memory only, so what an earlier run left there is cleared at start.
 */
import { getDocumentAsync } from "expo-document-picker";
import { Directory, File, Paths } from "expo-file-system";
import { launchImageLibraryAsync } from "expo-image-picker";
import type { FilePicker, PickedFile } from "../controls";

const nameIn = (uri: string) => decodeURIComponent(uri.split("/").pop() ?? "") || "file";
const picked = (uri: string, name: string | null | undefined, mime: string | null | undefined, size: number | null | undefined): PickedFile =>
  ({ name: name || nameIn(uri), mime: mime ?? "", size: size ?? null, read: () => new File(uri).base64(), ...(mime?.startsWith("image/") ? { uri } : {}) });

export const picker: FilePicker = {
  async photos({ most }) {
    // `exif` and `base64` stay off: the file itself is read once it is staged, and not before.
    const got = await launchImageLibraryAsync({ mediaTypes: ["images"], allowsMultipleSelection: most > 1, selectionLimit: most, quality: 1 });
    return got.canceled ? null : got.assets.slice(0, most).map((a) => picked(a.uri, a.fileName, a.mimeType ?? "image/jpeg", a.fileSize));
  },
  async files({ most }) {
    const got = await getDocumentAsync({ multiple: most > 1, copyToCacheDirectory: true });
    return got.canceled ? null : got.assets.slice(0, most).map((a) => picked(a.uri, a.name, a.mimeType, a.size));
  },
};

/** Copies of files that a run of the app before this one staged and didn't send. */
export function clearPicked(): void {
  for (const name of ["ImagePicker", "DocumentPicker"]) {
    try { const d = new Directory(Paths.cache, name); if (d.exists) d.delete(); } catch { /* the system clears its cache too */ }
  }
}
