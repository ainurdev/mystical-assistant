package expo.modules.nodelink.core

import java.io.ByteArrayOutputStream
import java.io.Closeable
import java.io.IOException
import java.util.concurrent.ScheduledThreadPoolExecutor
import java.util.concurrent.TimeUnit
import okio.ByteString.Companion.encodeUtf8
import okio.ByteString.Companion.toByteString

class Reply(val status: Int, val body: ByteArray, val contentType: String? = null)

/**
 * The most an answer may be. `quietly`: a longer one becomes a 413 with nothing in it, unread;
 * else it is an error. An answer that isn't a 200 only explains itself, so it always gets 64 KiB.
 */
class Most(val bytes: Int, private val quietly: Boolean) {
  internal fun allows(status: Int, length: Long) = length <= if (status == 200) bytes else maxOf(bytes, 64 * 1024)
  internal fun tooLong(): Reply =
    if (quietly) Reply(413, ByteArray(0)) else fail(NodeLinkError.NO_REPLY, "The desktop's answer is too large.")

  companion object { val ANY = Most(Protocol.MAX_BODY, quietly = false) }
}

/**
 * One connection to a desktop: the link, its TLS, and HTTP/1.1 requests one after another.
 *
 * Its own few lines of HTTP and not OkHttp's, because the desktop always answers with a
 * Content-Length on a stream this module opens itself, and because nothing here may follow a
 * redirect or send a request twice.
 */
internal class Connection private constructor(val link: Closeable, private val tls: PinnedTls) : Closeable {
  val fingerprint: String get() = tls.fingerprint
  /** Whether the desktop leaves it open for another request. */
  var reusable = true
    private set
  var idleSince = 0L
  private val buffer = ByteArray(16 * 1024)
  private var at = 0
  private var end = 0

  /** Sends one request. NOT_SENT is never thrown here: once this is called, it may have arrived. */
  fun exchange(
    method: String, path: String, headers: Map<String, String>, body: ByteArray, timeoutMs: Int, most: Most = Most.ANY
  ): Reply {
    val all = LinkedHashMap(headers)
    if (body.isNotEmpty()) all["Content-Type"] = "application/json"
    if (method != "GET" || body.isNotEmpty()) all["Content-Length"] = "${body.size}"
    return ask(method, path, all, body, timeoutMs) { answer(head(), most) }
  }

  /**
   * Asks for a websocket. Null: it is one now, and read() and write() are its frames. Else the
   * desktop's refusal.
   */
  fun upgrade(path: String, headers: Map<String, String>, timeoutMs: Int): Reply? {
    val key = random16().toByteString().base64()
    val all = headers + mapOf(
      "Upgrade" to "websocket", "Connection" to "Upgrade", "Sec-WebSocket-Key" to key, "Sec-WebSocket-Version" to "13"
    )
    return ask("GET", path, all, ByteArray(0), timeoutMs) {
      val h = head()
      if (h.status != 101) return@ask answer(h, Most(0, quietly = true))
      // Nothing was offered, so an extension or a protocol in the answer is a mistake too.
      if (!h["upgrade"].equals("websocket", ignoreCase = true) ||
        h["connection"].orEmpty().split(',').none { it.trim().equals("upgrade", ignoreCase = true) } ||
        h["sec-websocket-accept"] != (key + GUID).encodeUtf8().sha1().base64() ||
        h["sec-websocket-extensions"] != null || h["sec-websocket-protocol"] != null
      ) bad()
      null
    }
  }

  /** After upgrade(): at least one byte, or -1 at the end. */
  fun read(into: ByteArray): Int {
    if (at == end && !more()) return -1
    val n = minOf(end - at, into.size)
    System.arraycopy(buffer, at, into, 0, n)
    at += n
    return n
  }

  /** After upgrade(). Another thread may be in read() meanwhile. */
  fun write(data: ByteArray, length: Int) = tls.write(data, length)

  private fun <T> ask(method: String, path: String, headers: Map<String, String>, body: ByteArray, timeoutMs: Int, answer: () -> T): T {
    reusable = false
    val head = StringBuilder("$method $path HTTP/1.1\r\nHost: mystical-node\r\n")
    for ((k, v) in headers) head.append("$k: $v\r\n")
    val top = head.append("\r\n").toString().toByteArray(Charsets.ISO_8859_1)
    return within(timeoutMs, tls) {
      try {
        tls.write(top, top.size)
        if (body.isNotEmpty()) tls.write(body, body.size)
        answer()
      } catch (e: IOException) {
        fail(NodeLinkError.NO_REPLY, "The desktop stopped answering. It may have received the request.")
      }
    }
  }

  override fun close() = tls.close()

  private class Head(val status: Int, val keep: Boolean, private val lines: Map<String, String>) {
    operator fun get(name: String): String? = lines[name]
  }

  private fun head(): Head {
    val first = line().split(" ", limit = 3)
    val status = first.getOrNull(1)?.toIntOrNull()
    if (!first[0].startsWith("HTTP/1.") || status == null || (status !in 200..599 && status != 101)) bad()
    val lines = HashMap<String, String>()
    var total = 0
    while (true) {
      val l = line()
      if (l.isEmpty()) break
      total += l.length
      if (total > MAX_HEAD) bad()
      val name = l.substringBefore(':').lowercase(java.util.Locale.ROOT)
      val value = l.substringAfter(':', "").trim()
      if (name == "transfer-encoding" || (name == "content-length" && lines[name].let { it != null && it != value })) bad()
      lines[name] = value
    }
    return Head(status, first[0] == "HTTP/1.1" && !lines["connection"].equals("close", ignoreCase = true), lines)
  }

  private fun answer(h: Head, most: Most): Reply {
    val length = h["content-length"]?.toLongOrNull()?.takeIf { it >= 0 && h.status != 101 } ?: bad()
    if (!most.allows(h.status, length)) return most.tooLong() // not reusable: the rest is still coming
    val out = ByteArray(length.toInt())
    var got = 0
    while (got < out.size) {
      if (at == end && !more()) throw IOException("cut")
      val n = minOf(end - at, out.size - got)
      System.arraycopy(buffer, at, out, got, n)
      at += n
      got += n
    }
    reusable = h.keep && at == end
    return Reply(h.status, out, h["content-type"])
  }

  private fun line(): String {
    val out = ByteArrayOutputStream()
    while (true) {
      if (at == end && !more()) throw IOException("cut")
      val b = buffer[at++]
      if (b == '\n'.code.toByte()) return out.toString("ISO-8859-1").trimEnd('\r')
      out.write(b.toInt())
      if (out.size() > MAX_HEAD) bad()
    }
  }

  private fun more(): Boolean {
    at = 0
    end = maxOf(0, tls.read(buffer))
    return end > 0
  }

  private fun bad(): Nothing = fail(NodeLinkError.NO_REPLY, "That isn't an answer Mystical gives.")

  companion object {
    private const val MAX_HEAD = 16 * 1024
    private const val GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11" // RFC 6455
    private fun random16() = ByteArray(16).also(java.security.SecureRandom()::nextBytes)
    internal val clock = ScheduledThreadPoolExecutor(1) { r -> Thread(r, "node-link-timeout").apply { isDaemon = true } }
      .apply { removeOnCancelPolicy = true }

    /** Up to and with the pinned handshake. `opened` gets the link early, so that it can be closed. */
    fun open(to: Endpoint, pin: String?, dialer: Dialer, timeoutMs: Int, opened: (Closeable) -> Unit = {}): Connection {
      val start = System.nanoTime()
      val link = try {
        dialer.dial(to, timeoutMs)
      } catch (e: IOException) {
        unreachable()
      }
      try {
        opened(link)
        val tls = PinnedTls(link, pin)
        val left = timeoutMs - ((System.nanoTime() - start) / 1_000_000).toInt()
        within(maxOf(1, left), link) { tls.handshake() }
        return Connection(link, tls)
      } catch (e: IOException) {
        link.close()
        unreachable()
      } catch (e: Throwable) {
        link.close()
        throw e
      }
    }

    private fun unreachable(): Nothing = fail(NodeLinkError.NOT_SENT, "The desktop doesn't answer at its address.")

    /** Closes `what` when the time is up, which ends the read or write it is stuck in. */
    private fun <T> within(timeoutMs: Int, what: Closeable, work: () -> T): T {
      val alarm = clock.schedule({ what.close() }, timeoutMs.toLong(), TimeUnit.MILLISECONDS)
      try {
        return work()
      } finally {
        alarm.cancel(false)
      }
    }
  }
}
