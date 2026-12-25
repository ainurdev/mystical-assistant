import Foundation
#if canImport(CryptoKit)
import CryptoKit
#else
import Crypto
#endif

/// The desktop's own words and sums, from bridge/node_trust.py. CryptoKit does the cryptography.
enum NodeProtocol {
  /// node_peer.MAX_BODY: what the desktop takes, and as much as this takes back.
  static let maxBody = 64 * 1024 * 1024

  static func nonce(_ bytes: Int) -> String {
    hex((0..<bytes).map { _ in UInt8.random(in: .min ... .max) }) // the system's secure generator
  }

  static func sha256<D: DataProtocol>(_ data: D) -> String { hex(SHA256.hash(data: data)) }

  private static func hmac(_ key: String, _ message: String) -> String {
    hex(HMAC<SHA256>.authenticationCode(for: Data(message.utf8), using: SymmetricKey(data: Data(key.utf8))))
  }

  /// Upper case, separators dropped.
  static func normalize(code: String) throws -> String {
    let c = code.uppercased().filter { $0.isLetter || $0.isNumber }
    guard c.utf8.count == 16, c.utf8.allSatisfy({ (48...57).contains($0) || (65...90).contains($0) }) else {
      throw NodeLinkError(.wrongCode, "The code has 16 letters and digits.")
    }
    return c
  }

  /// Ties the code to the certificate this connection really got.
  static func proof(code: String, role: String, fingerprint: String, mine: String, theirs: String) -> String {
    hmac(code, [role, fingerprint, mine, theirs].joined(separator: "|"))
  }

  static func signedHeaders(
    deviceId: String, secret: String, method: String, path: String, body: Data, now: Date
  ) -> [(String, String)] {
    let ts = String(Int(now.timeIntervalSince1970))
    let nonce = nonce(12)
    return [
      ("X-Node-Id", deviceId), ("X-Node-Ts", ts), ("X-Node-Nonce", nonce),
      ("X-Node-Sig", signature(secret: secret, method: method, path: path, ts: ts, nonce: nonce, body: body))
    ]
  }

  static func signature(secret: String, method: String, path: String, ts: String, nonce: String, body: Data) -> String {
    hmac(secret, [method, path, ts, nonce, sha256(body)].joined(separator: "\n"))
  }

  /// Takes the same time wherever they differ.
  static func same(_ a: String, _ b: String) -> Bool {
    let x = Array(a.utf8), y = Array(b.utf8)
    return x.count == y.count && zip(x, y).reduce(UInt8(0)) { $0 | ($1.0 ^ $1.1) } == 0
  }

  /// GET or POST on /node/info or /node/api/..., written the way node_peer.allowed takes it. The
  /// desktop decides what this phone may do; this only keeps a path from being read as another one
  /// or as a header, and pairing and terminal streams out of request().
  static func check(method: String, path: String) throws {
    guard method == "GET" || method == "POST" else { throw NodeLinkError(.notSent, "Only GET and POST.") }
    let bare = path.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false).first.map(String.init) ?? ""
    let prefix = "/node/api/"
    let segments = bare.dropFirst(prefix.count).split(separator: "/", omittingEmptySubsequences: false)
    let fine = path.utf8.count <= 8192 && path.utf8.allSatisfy { (33...126).contains($0) && $0 != UInt8(ascii: "#") }
      && (bare == "/node/info"
        || (bare.hasPrefix(prefix) && !segments.contains { $0.isEmpty || $0 == "." || $0 == ".." }
          && !bare.contains { "\\%;".contains($0) }))
    if !fine { throw NodeLinkError(.notSent, "A path is /node/info or /node/api/...") }
  }

  /// The one stream: a terminal's, by an id as node_peer._terminal takes it, with what it kept so far.
  static func checkTerminal(_ path: String) throws {
    let (before, after) = ("/node/term/", "?replay=1")
    let id = path.dropFirst(before.count).dropLast(after.count).utf8
    guard path.hasPrefix(before), path.hasSuffix(after), path.utf8.count == before.count + id.count + after.count,
      (6...32).contains(id.count), id.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) })
    else { throw NodeLinkError(.notSent, "A terminal's path is /node/term/<id>?replay=1") }
  }

  private static func hex<S: Sequence>(_ bytes: S) -> String where S.Element == UInt8 {
    let digits = Array("0123456789abcdef".utf8)
    return String(decoding: bytes.flatMap { [digits[Int($0 >> 4)], digits[Int($0 & 15)]] }, as: UTF8.self)
  }
}
