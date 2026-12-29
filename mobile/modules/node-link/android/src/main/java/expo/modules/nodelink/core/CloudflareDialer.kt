package expo.modules.nodelink.core

import java.io.IOException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLPeerUnverifiedException
import javax.net.ssl.SSLHandshakeException
import okhttp3.OkHttpClient
import okhttp3.Protocol as HttpVersion
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.toByteString

/**
 * A desktop behind Cloudflare Tunnel (docs/superpowers/specs/node-cloudflare-transport.md at
 * 89bc66d1): a stream of bytes inside a websocket, for [PinnedTls] to run the desktop's own TLS on.
 *
 * The outer HTTPS is OkHttp's as it comes: the system's CAs, the hostname, HTTP/1.1. It keeps the
 * route from the network and nothing more, because Cloudflare ends it and reads what is in it.
 *
 * Every try hands the route to whoever answers at that name. So after a failure it waits, 1 s and
 * doubling to 60 s, and after four answers that weren't the desktop's it stops until a person
 * pairs or moves again (askedFor), as bridge/node_cloudflare_client.py does.
 */
class CloudflareDialer(base: OkHttpClient = OkHttpClient(), private val nowMs: () -> Long = { System.nanoTime() / 1_000_000 }) : Dialer {
  private val http = base.newBuilder()
    .protocols(listOf(HttpVersion.HTTP_1_1))
    .followRedirects(false)
    .followSslRedirects(false)
    .pingInterval(20, TimeUnit.SECONDS)
    .build()

  private class Failed(val times: Int, val until: Long, val why: String, val strangers: Int)
  private val failed = HashMap<String, Failed>()

  override fun askedFor(to: Endpoint) {
    synchronized(failed) { failed.remove(key(to)) }
  }

  override fun dial(to: Endpoint, timeoutMs: Int): ByteLink {
    val key = key(to)
    synchronized(failed) { failed[key] }?.let {
      if (it.strangers >= STRANGERS) fail(NodeLinkError.ADDRESS, "${it.why} Check this desktop's address.")
      val left = it.until - nowMs()
      if (left > 0) fail(NodeLinkError.NOT_SENT, "${it.why} Trying again in ${left / 1000 + 1} s.")
    }
    val request = Request.Builder().url("https://${to.host}/node/cf")
      .header("User-Agent", "Mystical-App/1")
      .header("Sec-WebSocket-Protocol", "$PROTOCOL, route.${to.route}")
      .build()
    val link = TunnelLink()
    val socket = http.newBuilder().connectTimeout(timeoutMs.toLong(), TimeUnit.MILLISECONDS)
      .callTimeout(timeoutMs.toLong(), TimeUnit.MILLISECONDS) // up to the upgrade; OkHttp ends it there
      .build().newWebSocket(request, link)
    val status = link.opened(socket, timeoutMs)
    if (status == null) {
      synchronized(failed) { failed.remove(key) }
      return link
    }
    link.close()
    val why = why(status, link.cause)
    synchronized(failed) {
      val was = failed[key]
      val times = (was?.times ?: 0) + 1
      // Without a status nobody took the route: offline, or a certificate that doesn't check.
      val stranger = status > 0 && (status !in OFF_FOR_NOW || to.host.endsWith(".trycloudflare.com"))
      val wait = minOf(60_000L, 1000L shl minOf(times - 1, 10))
      failed[key] = Failed(times, nowMs() + wait, why, (was?.strangers ?: 0) + if (stranger) 1 else 0)
    }
    fail(NodeLinkError.NOT_SENT, why)
  }

  private fun key(to: Endpoint) = Protocol.sha256("${to.host} ${to.route}".toByteArray())

  private fun why(status: Int, cause: Throwable?): String = when {
    cause is SSLHandshakeException || cause is SSLPeerUnverifiedException -> "The HTTPS certificate at that address doesn't check, so nothing was sent."
    status == 0 -> "The desktop's Cloudflare address doesn't answer."
    status in 300..399 -> "That address leads somewhere else: a login page or a redirect is in front of the desktop."
    status == 403 -> "Cloudflare's own security settings refused this phone."
    status == 404 -> "The desktop doesn't accept this address any more, or it leads somewhere else."
    status == 429 || status == 503 -> "The desktop has too many connections open through Cloudflare."
    status in OFF_FOR_NOW -> "The desktop's tunnel isn't running."
    else -> "That address isn't a Mystical desktop."
  }

  private companion object {
    const val PROTOCOL = "mystical-node.v1"
    const val STRANGERS = 4
    val OFF_FOR_NOW = setOf(429, 500, 502, 503, 504, 521, 522, 523, 530)
  }

  /** The binary messages of one websocket, joined: where one ends means nothing. */
  private class TunnelLink : WebSocketListener(), ByteLink {
    private val answered = CountDownLatch(1)
    private lateinit var socket: WebSocket
    @Volatile private var status: Int? = 0
    @Volatile var cause: Throwable? = null
      private set
    private val lock = Object()
    private val came = ArrayDeque<ByteString>()
    private var waiting = 0
    private var at = 0
    private var over = false

    /** Null once it is open, else the HTTP status that came instead, 0 for none. */
    fun opened(s: WebSocket, timeoutMs: Int): Int? {
      socket = s
      answered.await(timeoutMs + 1000L, TimeUnit.MILLISECONDS)
      return status
    }

    override fun onOpen(webSocket: WebSocket, response: Response) {
      status = if (response.header("Sec-WebSocket-Protocol") == PROTOCOL) null else response.code
      answered.countDown()
    }

    override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
      if (answered.count > 0) {
        cause = t
        status = response?.code ?: 0
        answered.countDown()
      }
      end()
    }

    override fun onMessage(webSocket: WebSocket, bytes: ByteString) {
      if (bytes.size > MAX_MESSAGE) return refuse(webSocket)
      synchronized(lock) {
        // Holding OkHttp's reader here is what keeps a fast desktop from filling the memory.
        while (waiting > BUFFER && !over) lock.wait()
        if (over || bytes.size == 0) return
        came += bytes
        waiting += bytes.size
        lock.notifyAll()
      }
    }

    override fun onMessage(webSocket: WebSocket, text: String) = refuse(webSocket)

    override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
      webSocket.close(1000, null)
      end()
    }

    override fun read(into: ByteArray): Int = synchronized(lock) {
      while (came.isEmpty()) {
        if (over) return -1
        lock.wait()
      }
      val first = came.first()
      val n = minOf(into.size, first.size - at)
      first.substring(at, at + n).toByteArray().copyInto(into)
      at += n
      waiting -= n
      if (at == first.size) {
        came.removeFirst()
        at = 0
      }
      lock.notifyAll()
      n
    }

    override fun write(data: ByteArray, length: Int) {
      // shortcut: OkHttp says how much is queued but not when it went out, so this looks again.
      while (socket.queueSize() > BUFFER) {
        if (synchronized(lock) { over }) break
        Thread.sleep(2)
      }
      if (synchronized(lock) { over } || !socket.send(data.toByteString(0, length))) throw IOException("the tunnel closed")
    }

    override fun close() {
      socket.cancel()
      synchronized(lock) { came.clear() }
      end()
    }

    private fun refuse(s: WebSocket) {
      s.cancel()
      end()
    }

    private fun end() = synchronized(lock) {
      over = true
      lock.notifyAll()
    }
  }
}

private const val BUFFER = 256 * 1024
private const val MAX_MESSAGE = 256 * 1024 // node_cloudflare_ws.MAX_FRAME
