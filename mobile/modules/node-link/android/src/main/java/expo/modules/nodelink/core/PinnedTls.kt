package expo.modules.nodelink.core

import java.io.IOException
import java.net.Socket
import java.nio.ByteBuffer
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLEngine
import javax.net.ssl.SSLEngineResult.HandshakeStatus
import javax.net.ssl.SSLEngineResult.Status
import javax.net.ssl.SSLException
import javax.net.ssl.X509ExtendedTrustManager

/**
 * The desktop's own TLS over any [ByteLink], by the platform's SSLEngine.
 *
 * Its certificate is self-signed, so what is checked is its SHA-256 and nothing else: against
 * `pin`, inside the handshake, before a byte of ours goes out. `pin` is null for the first
 * connection of a pairing alone, which sends one nonce and then checks that the desktop knows
 * the code for `fingerprint` (NodeLink.pair). This trust belongs to one connection and is never
 * installed for anything else in the app.
 *
 * SSLEngine and not an SSLSocket, because it also runs over a stream that isn't a socket.
 *
 * One thread may read while another writes, as a terminal does.
 */
internal class PinnedTls(private val link: ByteLink, pin: String?) : ByteLink {
  private val trust = OneCertificate(pin)
  private val engine: SSLEngine = SSLContext.getInstance("TLS").run {
    init(null, arrayOf(trust), null)
    createSSLEngine()
  }
  private var fromNet = ByteBuffer.allocate(engine.session.packetBufferSize).also { it.flip() }
  private var toNet = ByteBuffer.allocate(engine.session.packetBufferSize)
  private var plain = ByteBuffer.allocate(engine.session.applicationBufferSize).also { it.flip() }
  private val chunk = ByteArray(16 * 1024)
  private var ended = false

  /** SHA-256 of the certificate this connection got, in lowercase hex. */
  val fingerprint: String get() = trust.got ?: throw SSLException("no certificate")

  init {
    engine.useClientMode = true
    engine.enabledProtocols = engine.supportedProtocols.filter { it == "TLSv1.2" || it == "TLSv1.3" }.toTypedArray()
  }

  fun handshake() {
    try {
      engine.beginHandshake()
      while (true) {
        when (engine.handshakeStatus) {
          HandshakeStatus.NEED_TASK -> tasks()
          HandshakeStatus.NEED_WRAP -> wrap(EMPTY)
          HandshakeStatus.NEED_UNWRAP -> if (!unwrap()) throw SSLException("closed during the handshake")
          else -> break
        }
      }
    } catch (e: IOException) {
      if (trust.refused) fail(NodeLinkError.WRONG_MACHINE, "Another machine answers at that address. Nothing was sent to it.")
      throw e
    }
    fingerprint
  }

  override fun write(data: ByteArray, length: Int) {
    val src = ByteBuffer.wrap(data, 0, length)
    while (src.hasRemaining()) wrap(src)
  }

  override fun read(into: ByteArray): Int {
    while (!plain.hasRemaining()) {
      if (ended || !unwrap()) return -1
      // A key update asks for an answer in the middle of the stream.
      while (engine.handshakeStatus == HandshakeStatus.NEED_TASK) tasks()
      while (engine.handshakeStatus == HandshakeStatus.NEED_WRAP && !ended) wrap(EMPTY)
    }
    val n = minOf(into.size, plain.remaining())
    plain.get(into, 0, n)
    return n
  }

  override fun close() = link.close()

  private fun tasks() {
    while (true) (engine.delegatedTask ?: return).run()
  }

  /** Under a lock: a read may have to answer a key update while another thread writes. */
  @Synchronized private fun wrap(src: ByteBuffer) {
    toNet.clear()
    val r = engine.wrap(src, toNet)
    when (r.status) {
      Status.BUFFER_OVERFLOW -> toNet = ByteBuffer.allocate(maxOf(engine.session.packetBufferSize, toNet.capacity() * 2))
      Status.CLOSED -> throw SSLException("the connection is closed")
      else -> if (toNet.position() > 0) link.write(toNet.array(), toNet.position())
    }
  }

  /** One record, read from the link as needed. False at the end of the stream. */
  private fun unwrap(): Boolean {
    while (true) {
      plain.clear()
      val r = try { engine.unwrap(fromNet, plain) } finally { plain.flip() }
      when (r.status) {
        Status.OK -> return true
        Status.CLOSED -> { ended = true; return plain.hasRemaining() }
        Status.BUFFER_OVERFLOW ->
          plain = ByteBuffer.allocate(maxOf(engine.session.applicationBufferSize, plain.capacity() * 2)).also { it.flip() }
        else -> if (!fill()) { ended = true; return false }
      }
    }
  }

  private fun fill(): Boolean {
    val n = link.read(chunk)
    if (n < 0) return false
    fromNet.compact()
    if (fromNet.remaining() < n) {
      fromNet.flip()
      fromNet = ByteBuffer.allocate(fromNet.remaining() + maxOf(n, engine.session.packetBufferSize)).put(fromNet)
    }
    fromNet.put(chunk, 0, n).flip()
    return true
  }

  private class OneCertificate(private val pin: String?) : X509ExtendedTrustManager() {
    @Volatile var got: String? = null
    @Volatile var refused = false

    private fun check(chain: Array<X509Certificate>) {
      val seen = Protocol.sha256(chain[0].encoded)
      if (pin != null && !Protocol.same(pin, seen)) {
        refused = true
        throw CertificateException("not the paired desktop")
      }
      got = seen
    }

    override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String) = check(chain)
    override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String, socket: Socket?) = check(chain)
    override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String, engine: SSLEngine?) = check(chain)
    override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String) = never()
    override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String, socket: Socket?) = never()
    override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String, engine: SSLEngine?) = never()
    override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
    private fun never(): Nothing = throw CertificateException("this is a client")
  }

  private companion object {
    val EMPTY: ByteBuffer = ByteBuffer.allocate(0)
  }
}
