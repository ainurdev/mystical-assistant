package expo.modules.nodelink.core

import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/** The desktop's own words and sums, from bridge/node_trust.py. The platform does the cryptography. */
internal object Protocol {
  /** node_peer.MAX_BODY: what the desktop takes, and as much as this takes back. */
  const val MAX_BODY = 64 * 1024 * 1024
  private val random = SecureRandom()

  fun nonce(bytes: Int): String = hex(ByteArray(bytes).also(random::nextBytes))

  fun sha256(data: ByteArray): String = hex(MessageDigest.getInstance("SHA-256").digest(data))

  private fun hmac(key: String, message: String): String {
    val mac = Mac.getInstance("HmacSHA256")
    mac.init(SecretKeySpec(key.toByteArray(), "HmacSHA256"))
    return hex(mac.doFinal(message.toByteArray()))
  }

  /** Upper case, separators dropped. */
  fun normalizeCode(code: String): String {
    val c = code.uppercase(java.util.Locale.ROOT).filter { it.isLetterOrDigit() }
    if (!Regex("[A-Z0-9]{16}").matches(c)) fail(NodeLinkError.WRONG_CODE, "The code has 16 letters and digits.")
    return c
  }

  /** Ties the code to the certificate this connection really got. */
  fun proof(code: String, role: String, fingerprint: String, mine: String, theirs: String): String =
    hmac(code, listOf(role, fingerprint, mine, theirs).joinToString("|"))

  fun signedHeaders(deviceId: String, secret: String, method: String, path: String, body: ByteArray, nowS: Long): Map<String, String> {
    val ts = nowS.toString()
    val nonce = nonce(12)
    return linkedMapOf(
      "X-Node-Id" to deviceId,
      "X-Node-Ts" to ts,
      "X-Node-Nonce" to nonce,
      "X-Node-Sig" to signature(secret, method, path, ts, nonce, body)
    )
  }

  fun signature(secret: String, method: String, path: String, ts: String, nonce: String, body: ByteArray): String =
    hmac(secret, listOf(method, path, ts, nonce, sha256(body)).joinToString("\n"))

  fun same(a: String, b: String): Boolean = MessageDigest.isEqual(a.toByteArray(), b.toByteArray())

  /**
   * GET or POST on /node/info or /node/api/..., written the way node_peer.allowed takes it. The
   * desktop decides what this phone may do; this only keeps a path from being read as another one
   * or as a header, and pairing and terminal streams out of request().
   */
  fun checkRequest(method: String, path: String) {
    if (method != "GET" && method != "POST") fail(NodeLinkError.NOT_SENT, "Only GET and POST.")
    val bare = path.substringBefore('?')
    val fine = path.length <= 8192 && path.all { it.code in 33..126 && it != '#' } &&
      (bare == "/node/info" || (bare.startsWith("/node/api/") &&
        bare.removePrefix("/node/api/").split("/").none { it.isEmpty() || it == "." || it == ".." } &&
        bare.none { it in "\\%;" }))
    if (!fine) fail(NodeLinkError.NOT_SENT, "A path is /node/info or /node/api/...")
  }

  /** The one stream: a terminal's, by an id as node_peer._terminal takes it, with what it kept so far. */
  fun checkTerminal(path: String) {
    if (!TERMINAL.matches(path)) fail(NodeLinkError.NOT_SENT, "A terminal's path is /node/term/<id>?replay=1")
  }

  private val TERMINAL = Regex("/node/term/[0-9a-f]{6,32}\\?replay=1")

  private fun hex(b: ByteArray): String {
    val digits = "0123456789abcdef"
    val out = StringBuilder(b.size * 2)
    for (x in b) out.append(digits[(x.toInt() shr 4) and 15]).append(digits[x.toInt() and 15])
    return out.toString()
  }
}
