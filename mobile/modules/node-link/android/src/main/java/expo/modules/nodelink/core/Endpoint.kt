package expo.modules.nodelink.core

import java.net.Inet4Address
import java.net.Inet6Address
import java.net.InetAddress

const val LAN = "lan"
const val TAILSCALE = "tailscale"
const val CLOUDFLARE = "cloudflare"
const val DEFAULT_PORT = 8792

/**
 * The one address a pairing uses. A direct one is an IP address and never a name, as on the
 * desktop (node_trust.classify), so no DNS answer decides where a request goes. A Cloudflare one
 * is a public hostname and `route`, the private part of the address the desktop gave this phone.
 * It is a secret like the pairing's own: never in a message, a log line or what JavaScript gets.
 */
class Endpoint(val network: String, val host: String, val port: Int, val route: String? = null) {
  companion object {
    /** `network` is the one the person picked. An address on another network is a mistake, not a fallback. */
    fun parse(network: String, address: String, port: Int?, knownRoute: String? = null): Endpoint {
      if (network == CLOUDFLARE) return tunnel(address.trim(), knownRoute)
      if (network != LAN && network != TAILSCALE) fail(NodeLinkError.ADDRESS, "Pick a network for this desktop.")
      var host = address.trim()
      if (host.startsWith("[") && host.endsWith("]")) host = host.substring(1, host.length - 1)
      val ip = literal(host) ?: fail(NodeLinkError.ADDRESS, "Type the desktop's IP address, like 192.168.1.20.")
      val on = networkOf(ip)
      if (on != network) {
        fail(
          NodeLinkError.ADDRESS,
          if (on == null) "That isn't a local network or Tailscale address."
          else "That address is on ${words(on)}, not on ${words(network)}."
        )
      }
      val p = port ?: DEFAULT_PORT
      if (p !in 1..65535) fail(NodeLinkError.ADDRESS, "That port isn't valid.")
      return Endpoint(network, host, p)
    }

    private val NAME = Regex("(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]")
    private val WHOLE = Regex("https://([^/?#]+)/node/cf#([A-Za-z0-9_-]{43})", RegexOption.IGNORE_CASE)

    /** The whole address, or a new hostname for the tunnel this phone already has the rest for. */
    private fun tunnel(address: String, knownRoute: String?): Endpoint {
      val whole = WHOLE.matchEntire(address)
      val host = (whole?.groupValues?.get(1) ?: address).lowercase(java.util.Locale.ROOT).removeSuffix(".")
      val route = whole?.groupValues?.get(2) ?: knownRoute
      if (!NAME.matches(host) || route == null) {
        fail(NodeLinkError.ADDRESS, "Copy the desktop's whole Cloudflare address, to its end.")
      }
      return Endpoint(CLOUDFLARE, host, 443, route)
    }

    fun words(network: String) = if (network == TAILSCALE) "Tailscale" else "the local network"

    /** An IP address as written, or null. Never asks DNS: without a letter past `f` or a dot-only
     *  form, getByName only parses. */
    internal fun literal(host: String): InetAddress? {
      val v4 = Regex("""(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})""").matchEntire(host)
      if (v4 != null && v4.groupValues.drop(1).any { it.toInt() > 255 || (it.length > 1 && it[0] == '0') }) return null
      if (v4 == null && !Regex("""[0-9A-Fa-f:.]*:[0-9A-Fa-f:.]*(%[A-Za-z0-9_.-]{1,32})?""").matches(host)) return null
      return try { InetAddress.getByName(host) } catch (e: Exception) { null }
    }

    /** node_trust.classify, narrowed to the ranges a home network really uses. */
    internal fun networkOf(ip: InetAddress): String? {
      val b = ip.address.map { it.toInt() and 0xff }
      if (ip is Inet4Address) {
        return when {
          b[0] == 100 && b[1] in 64..127 -> TAILSCALE
          b[0] == 10 || (b[0] == 172 && b[1] in 16..31) || (b[0] == 192 && b[1] == 168) || (b[0] == 169 && b[1] == 254) -> LAN
          else -> null
        }
      }
      if (ip !is Inet6Address) return null
      return when {
        b.take(6) == listOf(0xfd, 0x7a, 0x11, 0x5c, 0xa1, 0xe0) -> TAILSCALE
        b[0] and 0xfe == 0xfc || (b[0] == 0xfe && b[1] and 0xc0 == 0x80) -> LAN
        else -> null
      }
    }
  }
}
