/// Why a call failed. `code` is a LinkCode of shared/node/link.ts, which says what each means and
/// what the app does with it; the message is for a person. Neither ever holds a secret, a pairing
/// code or a route.
struct NodeLinkError: Error, Equatable {
  enum Code: String {
    /// A promise that no byte of the request left.
    case notSent = "not_sent"
    /// Sent, whole or in part, and no whole answer: the desktop may have acted on it.
    case noReply = "no_reply"
    case wrongMachine = "wrong_machine"
    case notPaired = "not_paired"
    case address
    case closed
    case wrongCode = "wrong_code"
    case unknown
    /// Not a LinkCode: secure storage failed and nothing was sent or changed. src/adapter.ts names it.
    case storage
  }

  let code: Code
  let message: String

  init(_ code: Code, _ message: String) {
    self.code = code
    self.message = message
  }

  static let notAnAnswer = NodeLinkError(.noReply, "That isn't an answer Mystical gives.")
  static let unreachable = NodeLinkError(.notSent, "The desktop doesn't answer at its address.")
  static let disconnected = NodeLinkError(.notSent, "Disconnected.")
  static let interrupted = NodeLinkError(.noReply, "The desktop stopped answering. It may have received the request.")
}
