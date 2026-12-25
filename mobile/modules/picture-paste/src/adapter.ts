/**
 * Fits the native module to the app's PictureClipboard (src/shell/paste.ts). No React and no Expo, so it runs in a check.
 *
 * Native code stops reading at the size limit. What the bytes are is found out here, off the bytes: a clipboard's own
 * word for its type is another app's claim. Nothing is decoded.
 *
 * In the text, a picture is uploaded before anybody presses Send. So the clipboard has to be the same one from the press
 * until the last byte is here, or nothing is taken: iPhone's "Allow Paste?" can stay open while another picture arrives.
 */
import { bytesOf, headOf } from '../../../../shared/gallery/head.ts';
import { FILE_MAX_BYTES } from '../../../../shared/node/index.ts';

/** Both give plain base64 without line breaks, and reject with a `code`: see PasteCode. */
export interface NativePicturePaste {
  /** Another number after each copy, at once and without reading what is there. Null: nothing there, or the system doesn't
   *  say now. 0: this phone never says (Android 7). */
  mark(): number | null;
  /** The clipboard's picture, for the attach sheet. Null when it holds none. */
  read(maxBytes: number): Promise<string | null>;
  /** What one Paste in a message box held. It can be taken once. */
  take(id: number, maxBytes: number): Promise<string>;
}
/** `gone`: it can't be read any more. `changed`: something else was copied meanwhile. */
export type PasteCode = 'kind' | 'too_big' | 'denied' | 'gone' | 'changed';
export interface ClipboardPicture { name: string; mime: string; read(): string | null }
export interface PictureSource { picture(): Promise<ClipboardPicture | null> }

const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' } as const;
const no = (code: PasteCode) => Object.assign(new Error(code), { code });

function checked(base64: string): ClipboardPicture {
  if (bytesOf(base64) > FILE_MAX_BYTES) throw no('too_big');
  const head = headOf(base64);
  if (!head) throw no('kind');
  return { name: `pasted.${EXT[head.mime]}`, mime: head.mime, read: () => base64 };
}

export function createPictureClipboard(native: NativePicturePaste): PictureSource & { pasted(id: number, mark?: number): PictureSource } {
  const same = (mark: number | null) => { if (mark === null || native.mark() !== mark) throw no('changed'); };
  return {
    async picture() {
      const mark = native.mark(); // before the first wait, so still in the press
      const got = await native.read(FILE_MAX_BYTES);
      if (got || mark !== null) same(mark);
      return got ? checked(got) : null;
    },
    /** One Paste in a message box. Making this reads nothing. `mark`: the clipboard's at that Paste, left out where a
     *  keyboard handed over a picture of its own. */
    pasted: (id, mark) => ({
      async picture() {
        const got = await native.take(id, FILE_MAX_BYTES);
        if (mark !== undefined) same(mark);
        return checked(got);
      },
    }),
  };
}
