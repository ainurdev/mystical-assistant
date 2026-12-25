import Foundation

enum Network: String, Codable, Sendable {
  case lan, tailscale, cloudflare

  var words: String {
    switch self {
    case .lan: return "the local network"
    case .tailscale: return "Tailscale"
    case .cloudflare: return "Cloudflare Tunnel"
    }
  }
}

/// The one address a pairing uses. A direct one is an IP address and never a name, as on the
/// desktop (node_trust.classify), so no DNS answer decides where a request goes. A Cloudflare one
/// is a public hostname and `route`, the private part of the address the desktop gave this phone.
/// It is a secret like the pairing's own: never in a message, a log line or what JavaScript gets.
struct Endpoint: Codable, Equatable, Sendable {
  static let defaultPort = 8792

  let network: Network
  let host: String
  let port: Int
  var route: String?

  /// `network` is the one the person picked. An address on another network is a mistake, not a fallback.
  static func parse(network: String, address: String, port: Int?, knownRoute: String? = nil) throws -> Endpoint {
    guard let picked = Network(rawValue: network) else {
      throw NodeLinkError(.address, "Pick a network for this desktop.")
    }
    var host = address.trimmingCharacters(in: .whitespacesAndNewlines)
    if picked == .cloudflare { return try tunnel(host, knownRoute) }
    if host.hasPrefix("["), host.hasSuffix("]") { host = String(host.dropFirst().dropLast()) }
    guard let ip = bytes(of: host) else {
      throw NodeLinkError(.address, "Type the desktop's IP address, like 192.168.1.20.")
    }
    let on = self.network(of: ip)
    if on != picked {
      throw NodeLinkError(
        .address,
        on.map { "That address is on \($0.words), not on \(picked.words)." }
          ?? "That isn't a local network or Tailscale address."
      )
    }
    let p = port ?? defaultPort
    guard (1...65535).contains(p) else { throw NodeLinkError(.address, "That port isn't valid.") }
    return Endpoint(network: picked, host: host, port: p)
  }

  /// The whole address, or a new hostname for the tunnel this phone already has the rest for.
  private static func tunnel(_ address: String, _ knownRoute: String?) throws -> Endpoint {
    var (host, route) = (address.lowercased(), knownRoute)
    let parts = address.split(separator: "#", maxSplits: 1, omittingEmptySubsequences: false)
    if parts.count == 2, parts[0].lowercased().hasPrefix("https://"), parts[0].lowercased().hasSuffix("/node/cf") {
      host = String(parts[0].lowercased().dropFirst("https://".count).dropLast("/node/cf".count))
      route = String(parts[1])
    }
    if host.hasSuffix(".") { host.removeLast() }
    let name = #"^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$"#
    guard host.range(of: name, options: .regularExpression) != nil, let route,
      route.utf8.count == 43, route.range(of: "^[A-Za-z0-9_-]+$", options: .regularExpression) != nil
    else { throw NodeLinkError(.address, "Copy the desktop's whole Cloudflare address, to its end.") }
    return Endpoint(network: .cloudflare, host: host, port: 443, route: route)
  }

  /// 4 or 16 bytes of an address as written, or nil. Asks no DNS.
  static func bytes(of host: String) -> [UInt8]? {
    var v4 = in_addr()
    if inet_pton(AF_INET, host, &v4) == 1 { return withUnsafeBytes(of: v4) { Array($0) } }
    let parts = host.split(separator: "%", maxSplits: 1, omittingEmptySubsequences: false)
    if parts.count == 2 {
      let zone = parts[1]
      let fine = zone.unicodeScalars.allSatisfy { $0.isASCII && ($0.properties.isAlphabetic || ("0"..."9").contains($0) || "_.-".unicodeScalars.contains($0)) }
      guard fine, (1...32).contains(zone.count) else { return nil }
    }
    var v6 = in6_addr()
    guard inet_pton(AF_INET6, String(parts[0]), &v6) == 1 else { return nil }
    let b = withUnsafeBytes(of: v6) { Array($0) }
    if b[0..<10].allSatisfy({ $0 == 0 }), b[10] == 0xff, b[11] == 0xff { return Array(b[12...]) }
    return b
  }

  /// node_trust.classify, narrowed to the ranges a home network really uses.
  static func network(of b: [UInt8]) -> Network? {
    if b.count == 4 {
      if b[0] == 100, (64...127).contains(b[1]) { return .tailscale }
      let lan = b[0] == 10 || (b[0] == 172 && (16...31).contains(b[1])) || (b[0] == 192 && b[1] == 168)
        || (b[0] == 169 && b[1] == 254)
      return lan ? .lan : nil
    }
    if Array(b[0..<6]) == [0xfd, 0x7a, 0x11, 0x5c, 0xa1, 0xe0] { return .tailscale }
    return b[0] & 0xfe == 0xfc || (b[0] == 0xfe && b[1] & 0xc0 == 0x80) ? .lan : nil
  }
}
