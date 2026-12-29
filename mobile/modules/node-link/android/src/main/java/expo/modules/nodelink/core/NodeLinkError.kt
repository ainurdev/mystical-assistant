package expo.modules.nodelink.core

/**
 * Why a call failed. `code` is a LinkCode of shared/node/link.ts, which says what each means and
 * what the app does with it; the message is for a person. Neither ever holds a secret, a pairing
 * code or a route.
 */
class NodeLinkError(val code: String, message: String) : Exception(message) {
  companion object {
    /** A promise that no byte of the request left. */
    const val NOT_SENT = "not_sent"
    /** Sent, whole or in part, and no whole answer: the desktop may have acted on it. */
    const val NO_REPLY = "no_reply"
    const val WRONG_MACHINE = "wrong_machine"
    const val NOT_PAIRED = "not_paired"
    const val ADDRESS = "address"
    const val CLOSED = "closed"
    const val WRONG_CODE = "wrong_code"
    const val UNKNOWN = "unknown"
    /** Not a LinkCode: secure storage failed and nothing was sent or changed. src/adapter.ts names it. */
    const val STORAGE = "storage"
  }
}

internal fun fail(code: String, message: String): Nothing = throw NodeLinkError(code, message)
