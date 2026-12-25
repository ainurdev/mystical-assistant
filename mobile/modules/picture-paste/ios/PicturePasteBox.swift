import ExpoModulesCore
import UIKit

/// Round one TextInput. UIKit offers Paste to the text field first and then to what is round it, up the responder
/// chain. The field takes words and leaves a clipboard that holds only a picture, which this takes. Nothing of React
/// Native's is replaced, and iOS doesn't ask "Allow Paste?" for a Paste somebody chose in its own menu.
final class PicturePasteBox: ExpoView {
  let onPicture = EventDispatcher()
  var on = true
  private var last = 0

  /// Asked while the menu opens, or a hardware keyboard's Cmd-V. `hasImages` reads no content.
  override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
    if action == #selector(UIResponderStandardEditActions.paste(_:)) { return on && UIPasteboard.general.hasImages }
    return super.canPerformAction(action, withSender: sender)
  }

  override func paste(_ sender: Any?) {
    let mark = UIPasteboard.general.changeCount
    guard on, let picture = UIPasteboard.general.itemProviders.first(where: isPicture) else { return }
    last = Pasted.put(picture)
    onPicture(["id": last, "mark": mark])
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window == nil { Pasted.leave(last) }
  }
}

/// What the last Paste in a message box held, until JavaScript takes it, so the clipboard isn't read a second time.
enum Pasted {
  private static let lock = NSLock()
  private static var last = 0
  private static var held: NSItemProvider?

  static func put(_ item: NSItemProvider) -> Int { lock.withLock { held = item; last += 1; return last } }

  static func take(_ id: Int) -> NSItemProvider? {
    lock.withLock {
      guard id == last else { return nil }
      defer { held = nil }
      return held
    }
  }

  /// The chat was left before anybody took it.
  static func leave(_ id: Int) { lock.withLock { if id == last { held = nil } } }
}
