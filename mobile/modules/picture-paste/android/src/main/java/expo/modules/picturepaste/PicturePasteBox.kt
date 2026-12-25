package expo.modules.picturepaste

import android.content.Context
import android.view.View
import android.widget.EditText
import androidx.core.view.ContentInfoCompat
import androidx.core.view.OnReceiveContentListener
import androidx.core.view.ViewCompat
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView

/**
 * Round one TextInput. Android tells the field's own listener what a Paste holds (OnReceiveContentListener): from the
 * menu, from a hardware keyboard, and from a keyboard that hands over a picture. Words go on to the field as before.
 */
class PicturePasteBox(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val onPicture by EventDispatcher()
  private var last = 0
  var on = true

  private val listener = OnReceiveContentListener { _, payload -> receive(payload) }

  private fun receive(payload: ContentInfoCompat): ContentInfoCompat? {
    val pasted = payload.source == ContentInfoCompat.SOURCE_CLIPBOARD || payload.source == ContentInfoCompat.SOURCE_INPUT_METHOD
    if (!pasted || !payload.clip.isPictureOnly()) return payload
    // Taken either way: the field would put an empty text over the selected words.
    if (on) {
      last = Pasted.put(payload)
      // A keyboard's own picture has nothing to do with the clipboard.
      val ofClipboard = payload.source == ContentInfoCompat.SOURCE_CLIPBOARD
      onPicture(if (ofClipboard) mapOf("id" to last, "mark" to payload.clip.description.mark()) else mapOf("id" to last))
    }
    return null
  }

  override fun onViewAdded(child: View) {
    super.onViewAdded(child)
    if (child is EditText) ViewCompat.setOnReceiveContentListener(child, TYPES, listener)
  }

  override fun onViewRemoved(child: View) {
    if (child is EditText) ViewCompat.setOnReceiveContentListener(child, null, null)
    super.onViewRemoved(child)
  }

  override fun onDetachedFromWindow() {
    Pasted.leave(last)
    super.onDetachedFromWindow()
  }

  // React Native lays out what is in it. ExpoView is a LinearLayout, which would do it again its own way.
  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) =
    setMeasuredDimension(MeasureSpec.getSize(widthMeasureSpec), MeasureSpec.getSize(heightMeasureSpec))

  override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) = Unit

  private companion object {
    /** What keyboards are told they may hand over. */
    val TYPES = arrayOf("image/png", "image/jpeg", "image/gif", "image/webp")
  }
}
