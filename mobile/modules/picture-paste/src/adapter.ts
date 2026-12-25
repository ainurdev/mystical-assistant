/**
 * Fits the native module to the app's PictureClipboard (src/shell/paste.ts). No React and no Expo, so it runs in a check.
 *
 * Native code stops reading at the size limit. What the bytes are is found out here, off the bytes: a clipboard's own
 * word for its type is another app's claim. Nothing is decoded.
 */
import { bytesOf, headOf } from '../../../../shared/gallery/head.ts';
import { FILE_MAX_BYTES } from '../../../../shared/node/index.ts';

/** Both give plain base64 without line breaks, and reject with a `code`: see PasteCode. */
export interface NativePicturePaste {
  /** The clipboard's picture, for the attach sheet. Null when it holds none. */
  read(maxBytes: number): Promise<string | null>;
  /** What one Paste in a message box held. It can be taken once. */
  take(id: number, maxBytes: number): Promise<string>;
}
/** `gone`: it can't be read any more. */
export type PasteCode = 'kind' | 'too_big' | 'denied' | 'gone';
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

export function createPictureClipboard(native: NativePicturePaste): PictureSource & { pasted(id: number): PictureSource } {
  return {
    async picture() {
      const got = await native.read(FILE_MAX_BYTES);
      return got ? checked(got) : null;
    },
    /** One Paste in a message box. Making this reads nothing. */
    pasted: (id) => ({ picture: async () => checked(await native.take(id, FILE_MAX_BYTES)) }),
  };
}
