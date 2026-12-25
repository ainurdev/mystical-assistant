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

/** `read` and `take` give plain base64 without line breaks, and reject with a `code`: see PasteCode. */
export interface NativePicturePaste {
  /** Another number after each copy, at once and without reading what is there. Null: nothing there, or the system doesn't
   *  say now. 0: this phone never says (Android 7), so it proves nothing. */
  mark(): number | null;
  /** Android, for the attach sheet: takes hold of the clip itself, at once, so that what is copied later can't be the one
   *  that is read, also where `mark` never says. Null when it holds no file. */
  hold?(): { id: number; mark: number } | null;
  /** iPhone, for the attach sheet: the clipboard's picture, or null. It may wait for "Allow Paste?", so it can't be held
   *  at once, but there `mark` always says. */
  read?(maxBytes: number): Promise<string | null>;
  /** What was held, or what one Paste in a message box held. It can be taken once. */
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
  const take = async (id: number, mark?: number) => {
    const got = await native.take(id, FILE_MAX_BYTES);
    if (mark !== undefined) same(mark);
    return checked(got);
  };
  return {
    async picture() {
      // Before the first wait, so still in the press.
      if (native.hold) { const held = native.hold(); return held && take(held.id, held.mark); }
      if (!native.read) return null;
      const mark = native.mark(), got = await native.read(FILE_MAX_BYTES);
      if (got || mark !== null) same(mark);
      return got ? checked(got) : null;
    },
    /** One Paste in a message box. Making this reads nothing. `mark`: the clipboard's at that Paste, left out where a
     *  keyboard handed over a picture of its own. */
    pasted: (id, mark) => ({ picture: () => take(id, mark) }),
  };
}
