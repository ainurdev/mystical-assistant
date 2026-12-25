package expo.modules.picturepaste

import androidx.core.view.ContentInfoCompat

/**
 * What the last Paste in a message box or press in the attach sheet held, until JavaScript takes it: the clip the system handed over, so the
 * clipboard isn't read a second time. It is an address and no bytes. It stays held while it is read, since a keyboard's
 * leave to read ends with the object.
 */
internal object Pasted {
  private var last = 0
  private var taken = false
  private var held: ContentInfoCompat? = null

  @Synchronized fun put(payload: ContentInfoCompat): Int {
    held = payload
    taken = false
    return ++last
  }

  @Synchronized fun take(id: Int): ContentInfoCompat? = if (id == last && !taken) held.also { taken = true } else null

  @Synchronized fun done(id: Int) { if (id == last) held = null }

  /** The chat was left before anybody took it. */
  @Synchronized fun leave(id: Int) { if (id == last && !taken) held = null }
}
