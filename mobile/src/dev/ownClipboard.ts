/** DEVELOPMENT ONLY. Which clipboard the mock pastes from: invented pictures, unless somebody switched on this emulator's own.
 *  Off, the real one is never asked, and an answer of it that is still on its way is dropped. */
import { createStore } from "../controls/store.ts";
import type { PictureClipboard } from "../shell/paste.ts";

export function createOwnClipboard(invented: PictureClipboard, real: PictureClipboard | undefined) {
  const on = createStore(false);
  /** A real source, for as long as the switch is on. */
  const only = (from: PictureClipboard | undefined): PictureClipboard => ({
    async picture() {
      if (!from || !on.get()) return null;
      const got = await from.picture();
      return on.get() ? got : null;
    },
  });
  return { on, only, picture: () => (on.get() ? only(real) : invented).picture() };
}
