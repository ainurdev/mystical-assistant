package expo.modules.nodelink.core

import java.io.Closeable
import java.io.IOException
import java.net.InetSocketAddress
import java.net.Socket

/** Bytes to and from a desktop, before any TLS. close() from another thread ends a blocked read or write. */
interface ByteLink : Closeable {
  /** At least one byte, or -1 at the end. */
  fun read(into: ByteArray): Int
  fun write(data: ByteArray, length: Int)
  override fun close()
}

/** Opens the one address it is given. The checks put loopback behind made-up addresses here. */
fun interface Dialer {
  @Throws(IOException::class)
  fun dial(to: Endpoint, timeoutMs: Int): ByteLink

  /** A person asked for this address just now, so an earlier failure doesn't hold it back. */
  fun askedFor(to: Endpoint) {}
}

/** Each network its own way, and neither stands in for the other. */
class NetworkDialer(private val tunnel: CloudflareDialer = CloudflareDialer()) : Dialer {
  override fun dial(to: Endpoint, timeoutMs: Int): ByteLink =
    if (to.network == CLOUDFLARE) tunnel.dial(to, timeoutMs) else DirectDialer.dial(to, timeoutMs)

  override fun askedFor(to: Endpoint) = tunnel.askedFor(to)
}

object DirectDialer : Dialer {
  override fun dial(to: Endpoint, timeoutMs: Int): ByteLink {
    val ip = Endpoint.literal(to.host) ?: throw IOException("not an address")
    return TcpLink.open(InetSocketAddress(ip, to.port), timeoutMs)
  }
}

class TcpLink private constructor(private val socket: Socket) : ByteLink {
  private val input = socket.getInputStream()
  private val output = socket.getOutputStream()

  override fun read(into: ByteArray): Int = input.read(into)
  override fun write(data: ByteArray, length: Int) = output.write(data, 0, length)
  override fun close() = try { socket.close() } catch (e: IOException) { }

  companion object {
    fun open(to: InetSocketAddress, timeoutMs: Int): TcpLink {
      val s = Socket()
      try {
        s.tcpNoDelay = true
        s.connect(to, timeoutMs)
        return TcpLink(s)
      } catch (e: Throwable) {
        s.close()
        throw e
      }
    }
  }
}
