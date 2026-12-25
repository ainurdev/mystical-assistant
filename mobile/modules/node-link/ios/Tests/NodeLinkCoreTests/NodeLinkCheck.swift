import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
import NIOSSL
import XCTest

@testable import NodeLinkCore

/// The same checks as android/src/test, on the same desktops (checks/desktop.py, by checks/run.sh).
final class NodeLinkCheck: XCTestCase {
  private final class MemoryVault: Vault, @unchecked Sendable {
    var data: Data?
    var broken = false
    func load() throws -> Data? { data }
    func save(_ data: Data) throws {
      if broken { throw NodeLinkError(.storage, "full") }
      self.data = data
    }
    func erase() throws { data = nil }
  }

  /// Made-up addresses, each a desktop on loopback. An address not in here is silent.
  private final class Map: @unchecked Sendable {
    private let lock = NSLock()
    private var ports: [String: Int] = [:]
    private var hosts: [String] = []
    var skew = 0.0
    subscript(host: String) -> Int? {
      get { lock.withLock { ports[host] } }
      set { lock.withLock { ports[host] = newValue } }
    }
    func dial(_ host: String) -> Int { lock.withLock { hosts.append(host); return ports[host] ?? 1 } }
    var dialed: [String] {
      get { lock.withLock { hosts } }
      set { lock.withLock { hosts = newValue } }
    }
  }

  private let vault = MemoryVault()
  private let at = Map()
  private var link: NodeLinkClient!
  private var place: [String: Any] = [:]
  private var code: String { place["code"] as! String }

  override func setUp() async throws {
    guard let text = ProcessInfo.processInfo.environment["NODE_LINK_CHECK"] else { throw XCTSkip("run checks/run.sh") }
    place = try JSONSerialization.jsonObject(with: Data(text.utf8)) as! [String: Any]
    at[edge["host"] as! String] = (edge["port"] as! Int)
    let ca = try NIOSSLCertificate.fromPEMBytes(Array((edge["ca"] as! String).utf8))
    link = client(.certificates(ca))
  }

  private func client(_ roots: NIOSSLTrustRoots) -> NodeLinkClient {
    let at = at
    return NodeLinkClient(
      vault: vault, deviceName: "Test phone", dialer: Dialer(at: { ("127.0.0.1", at.dial($0.host)) }, tunnelRoots: roots),
      limits: Limits(read: 2), now: { Date() + at.skew }
    )
  }

  private var edge: [String: Any] { place["edge"] as! [String: Any] }
  private func route(_ name: String) -> String { (edge["routes"] as! [String: String])[name]! }
  private func address(_ route: String) -> String { "https://\(edge["host"]!)/node/cf#\(route)" }
  private func dials(_ route: String) async throws -> Int { try await ask("/edge?route=\(route)")["dials"] as! Int }
  private func edgeReads(_ text: String) async throws -> Bool { try await ask("/edge?text=\(text)")["reads"] as! Bool }

  private func port(_ name: String) -> Int { ((place["desktops"] as! [String: Any])[name] as! [String: Any])["port"] as! Int }

  private func ask(_ path: String) async throws -> [String: Any] {
    let url = URL(string: "http://127.0.0.1:\(place["control"] as! Int)\(path)")!
    return try object(try await URLSession.shared.data(from: url).0)
  }

  private func seen(_ name: String) async throws -> [String] { try await ask("/seen?of=\(name)")["seen"] as! [String] }
  private func object(_ d: Data) throws -> [String: Any] { try JSONSerialization.jsonObject(with: d) as! [String: Any] }

  private func paired(_ name: String = "good") async throws -> String {
    at["192.168.1.20"] = port(name)
    return try await link.pair(network: "lan", address: "192.168.1.20", port: nil, code: code).id
  }

  private func get(_ id: String, _ path: String) async throws -> Reply {
    try await link.request(id, method: "GET", path: "/node/api/\(path)", body: nil)
  }

  private func fails(
    _ code: NodeLinkError.Code, _ why: String = "", line: UInt = #line, _ work: () async throws -> Any
  ) async {
    do {
      _ = try await work()
      XCTFail("it went through", line: line)
    } catch { XCTAssertEqual((error as? NodeLinkError)?.code, code, why + " \(error)", line: line) }
  }

  func testPairsAndAsks() async throws {
    let id = try await paired()
    let body = "{\"prompt\":\"é ✓\"}"
    let r = try await link.request(id, method: "POST", path: "/node/api/run?a=1&b=%20", body: body)
    XCTAssertEqual(r.status, 200)
    XCTAssertEqual(try object(r.body)["sha"] as? String, NodeProtocol.sha256(Data(body.utf8)))
    let big = try await get(id, "big")
    XCTAssertGreaterThan(big.body.count, 3_000_000)
    let large = "\"" + String(repeating: "y", count: 2_000_000) + "\""
    let sent = try await link.request(id, method: "POST", path: "/node/api/run", body: large)
    XCTAssertEqual(try object(sent.body)["size"] as? Int, 2_000_002)
    let moved = try await get(id, "moved")
    XCTAssertEqual(moved.status, 302, "a redirect is an answer, never followed")
    let (here, again) = (try await link.list(), try await NodeLinkClient(vault: vault, deviceName: "x").list())
    XCTAssertEqual(here, again)
  }

  func testKeepsOneConnectionAndEndsIt() async throws {
    let id = try await paired()
    func connection() async throws -> Int { try object(try await get(id, "a").body)["connection"] as! Int }
    let (a, b) = (try await connection(), try await connection())
    XCTAssertEqual(a, b)
    await link.disconnect(id)
    let c = try await connection()
    XCTAssertNotEqual(a, c)
    let link = link!
    let slow = Task { try await link.request(id, method: "GET", path: "/node/api/slow", body: nil) }
    try await Task.sleep(nanoseconds: 500_000_000)
    let start = Date()
    await link.disconnect()
    await fails(.noReply) { try await slow.value }
    XCTAssertLessThan(Date().timeIntervalSince(start), 2)
  }

  func testManyAtOnceShareAFewConnections() async throws {
    let id = try await paired()
    let link = link!
    let numbers = try await withThrowingTaskGroup(of: Data.self) { group in
      for _ in 0..<30 {
        group.addTask { try await link.request(id, method: "GET", path: "/node/api/a", body: nil).body }
      }
      return try await group.reduce(into: Set<Int>()) { $0.insert(try self.object($1)["connection"] as! Int) }
    }
    XCTAssertLessThanOrEqual(numbers.count, 6)
  }

  func testAWrongCodeOrCertificatePairsNothing() async throws {
    let link = link!
    at["192.168.1.20"] = port("other")
    await fails(.wrongCode) {
      try await link.pair(network: "lan", address: "192.168.1.20", port: nil, code: "AAAA-AAAA-AAAA-AAAA")
    }
    let asked = try await seen("other").filter { $0.contains("finish") }
    XCTAssertEqual(asked, [], "nothing after a wrong proof")
    at["192.168.1.21"] = port("swapped")
    let code = code
    await fails(.wrongMachine) {
      try await link.pair(network: "lan", address: "192.168.1.21", port: nil, code: code)
    }
    at["192.168.1.22"] = port("lost")
    await fails(.unknown) {
      try await link.pair(network: "lan", address: "192.168.1.22", port: nil, code: code)
    }
    let finishes = try await seen("lost").filter { $0.contains("finish") }
    XCTAssertEqual(finishes.count, 1, "never sent twice")
    let none = try await link.list()
    XCTAssertEqual(none, [])
  }

  func testAnotherMachineGetsNoRequest() async throws {
    let id = try await paired()
    _ = try await get(id, "a")
    at["192.168.1.20"] = port("impostor")
    await link.disconnect(id)
    await fails(.wrongMachine) { try await get(id, "private") }
    let asked = try await seen("impostor")
    XCTAssertEqual(asked, [])
  }

  func testAnAddressIsSavedOnlyWhenThisDesktopAnswersThere() async throws {
    let id = try await paired()
    let link = link!
    at["192.168.1.66"] = port("impostor")
    at["100.64.0.9"] = port("good")
    await fails(.wrongMachine) { try await link.move(id, network: "lan", address: "192.168.1.66", port: nil) }
    await fails(.notSent) { try await link.move(id, network: "lan", address: "192.168.1.99", port: nil) }
    await fails(.address) { try await link.move(id, network: "lan", address: "100.64.0.9", port: nil) }
    var host = try await link.list()[0].host
    XCTAssertEqual(host, "192.168.1.20")
    _ = try await get(id, "a")
    _ = try await link.move(id, network: "tailscale", address: "100.64.0.9", port: nil)
    host = try await link.list()[0].host
    XCTAssertEqual(host, "100.64.0.9")
    at.dialed = []
    _ = try await get(id, "a")
    at["100.64.0.9"] = nil
    await link.disconnect()
    await fails(.notSent) { try await get(id, "a") }
    XCTAssertEqual(Set(at.dialed), ["100.64.0.9"], "only the saved address, also when it is silent")
  }

  func testALostAnswerIsNotSentAgain() async throws {
    let id = try await paired()
    let link = link!
    _ = try await get(id, "a")
    let mark = UUID().uuidString
    await fails(.noReply) {
      try await link.request(id, method: "POST", path: "/node/api/drop-once?p=\(mark)", body: "{}")
    }
    let sent = try await seen("good").filter { $0.contains("p=\(mark)") }
    XCTAssertEqual(sent.count, 1)
    _ = try await get(id, "a")
    await fails(.noReply, "nor is a read") { try await get(id, "drop-once?g=\(mark)") }
    let read = try await seen("good").filter { $0.contains("g=\(mark)") }
    XCTAssertEqual(read.count, 1)
    await fails(.noReply) { try await get(id, "cut") }
    await fails(.noReply) { try await get(id, "endless") }
    let start = Date()
    await fails(.noReply) { try await get(id, "slow") }
    XCTAssertLessThan(Date().timeIntervalSince(start), 4)
  }

  func testRemovedThereKeepsItHereUntilForgotten() async throws {
    let id = try await paired("other")
    let link = link!
    _ = try await ask("/unpair?of=other")
    let r = try await get(id, "a")
    XCTAssertEqual(try object(r.body)["why"] as? String, "unpaired")
    await fails(.closed) { try await link.move(id, network: "lan", address: "192.168.1.20", port: nil) }
    try await link.forget(id)
    XCTAssertFalse(String(decoding: vault.data!, as: UTF8.self).contains(id))
    await fails(.notPaired) { try await get(id, "a") }
    try await link.forgetAll()
    XCTAssertNil(vault.data)
  }

  func testStorageThatFailsIsAnErrorAndLosesNothing() async throws {
    let id = try await paired()
    let link = link!
    vault.broken = true
    at["100.64.0.9"] = port("good")
    await fails(.storage) { try await link.move(id, network: "tailscale", address: "100.64.0.9", port: nil) }
    let host = try await link.list()[0].host
    XCTAssertEqual(host, "192.168.1.20")
    let code = code
    await fails(.unknown) { try await link.pair(network: "lan", address: "192.168.1.20", port: nil, code: code) }
    vault.data = Data("garbage".utf8)
    let vault = vault
    await fails(.storage) { try await NodeLinkClient(vault: vault, deviceName: "x").list() }
    XCTAssertEqual(vault.data, Data("garbage".utf8))
  }

  func testAddressesAndPaths() {
    func on(_ network: String, _ a: String) -> Bool { (try? Endpoint.parse(network: network, address: a, port: nil)) != nil }
    for a in ["192.168.1.2", "10.0.2.2", "172.31.0.1", "169.254.1.1", "fe80::1", "fe80::1%en0", "[fd00::1]", "::ffff:192.168.1.2"] {
      XCTAssertTrue(on("lan", a), a)
    }
    for a in ["100.64.0.1", "100.127.255.254", "fd7a:115c:a1e0::5"] {
      XCTAssertTrue(on("tailscale", a), a)
      XCTAssertFalse(on("lan", a), a)
    }
    for a in ["127.0.0.1", "::1", "8.8.8.8", "100.128.0.1", "172.32.0.1", "desktop.local", "cafe", "192.168.1", "192.168.1.300", "010.0.0.1", "0.0.0.0", "", "192.168.1.2:80", "2001:db8::1"] {
      XCTAssertFalse(on("lan", a) || on("tailscale", a), a)
    }
    for p in ["/node/info", "/node/api/files/read?path=a%2Fb&x=../y"] { XCTAssertNoThrow(try NodeProtocol.check(method: "GET", path: p)) }
    for p in ["/node/pair/hello", "/node/term/ab", "/node/api/", "/node/api/a//b", "/node/api/../info", "/node/api/a%2fb", "/node/api/a b", "/node/api/a\r\nX: y", "/node/api/a?q=\n", "/local/state", "/node/api/é", ""] {
      XCTAssertThrowsError(try NodeProtocol.check(method: "GET", path: p), p)
    }
    XCTAssertThrowsError(try NodeProtocol.check(method: "DELETE", path: "/node/info"))
  }

  func testATunnelCarriesThePinnedConnectionAndReadsNothing() async throws {
    let (link, route) = (link!, route("good"))
    let id = try await link.pair(network: "cloudflare", address: address(route), port: nil, code: code).id
    let listed = try await link.list()
    XCTAssertEqual(listed[0].host, edge["host"] as? String)
    XCTAssertFalse("\(listed)".contains(route), "the route stays native")
    let big = "\"" + String(repeating: "y", count: 2_000_000) + "\""
    let sent = try await link.request(id, method: "POST", path: "/node/api/tunnelled", body: big)
    XCTAssertEqual(try object(sent.body)["sha"] as? String, NodeProtocol.sha256(Data(big.utf8)))
    let got = try await get(id, "big")
    XCTAssertGreaterThan(got.body.count, 3_000_000)
    let (a, b) = (try await get(id, "a"), try await get(id, "b"))
    XCTAssertEqual(try object(a.body)["connection"] as? Int, try object(b.body)["connection"] as? Int)
    let own = try await edgeReads(route)
    XCTAssertTrue(own, "the edge does read its own part")
    let text = String(decoding: vault.data!, as: UTF8.self)
    let secret = String(text[text.range(of: #"(?<="secret":")[^"]+"#, options: .regularExpression)!])
    for text in ["/node/api", "yyyyyyyy", "xxxxxxxx", secret, "X-Node-Sig", "proof"] {
      let reads = try await edgeReads(text)
      XCTAssertFalse(reads, text)
    }

    let slow = Task { try await link.request(id, method: "GET", path: "/node/api/slow", body: nil) }
    try await Task.sleep(nanoseconds: 500_000_000)
    let start = Date()
    await link.disconnect()
    await fails(.noReply) { try await slow.value }
    XCTAssertLessThan(Date().timeIntervalSince(start), 1)

    let impostor = address(self.route("impostor"))
    await fails(.wrongMachine) { try await link.move(id, network: "cloudflare", address: impostor, port: nil) }
    let asked = try await seen("impostor")
    XCTAssertEqual(asked, [])
    at["192.168.1.20"] = port("good")
    _ = try await link.move(id, network: "lan", address: "192.168.1.20", port: nil)
    at.dialed = []
    _ = try await get(id, "a")
    XCTAssertEqual(at.dialed, ["192.168.1.20"])
  }

  /// The same way in as request(): NodeLink.bytes of the contract.
  private func picture(_ id: String) async throws {
    let path = "/node/api/attachment?path=%2Fup%2F1-plan.png"
    let r = try await link.bytes(id, path: path, maxBytes: 307_208)
    XCTAssertEqual(r.status, 200)
    XCTAssertEqual(r.contentType, "image/png")
    XCTAssertEqual(NodeProtocol.sha256(r.body), place["picture"] as? String)
    let long = try await link.bytes(id, path: path, maxBytes: 307_207)
    XCTAssertEqual(long.status, 413)
    XCTAssertEqual(long.body.count, 0)
    let next = try await link.bytes(id, path: path, maxBytes: 1_000_000)
    XCTAssertEqual(next.status, 200, "the connection after it is a good one")
    let none = try await link.bytes(id, path: "/node/api/attachment?path=%2Fup%2Fnone.png", maxBytes: 1)
    XCTAssertEqual(none.status, 404)
    XCTAssertEqual(try object(none.body)["error"] as? String, "not found", "a refusal is read, however small the limit")
  }

  func testAPictureComesThroughWholeOrNotAtAll() async throws {
    let id = try await paired("album")
    let link = link!
    try await picture(id)
    let endless = try await link.bytes(id, path: "/node/api/endless", maxBytes: 1_000_000)
    XCTAssertEqual(endless.status, 413, "an endless one isn't read")
    await fails(.noReply) { try await link.bytes(id, path: "/node/api/cut", maxBytes: 1_000) }
    for p in ["/node/term/ab", "/local/attachment?path=x", "/node/api/../info"] {
      await fails(.notSent) { try await link.bytes(id, path: p, maxBytes: 1_000) }
    }
    _ = try await link.move(id, network: "cloudflare", address: address(route("album")), port: nil)
    try await picture(id)
    let reads = try await edgeReads("ABCDEFGHIJKLMNOP")
    XCTAssertFalse(reads)
    _ = try await ask("/unpair?of=album")
    let r = try await link.bytes(id, path: "/node/api/attachment?path=%2Fup%2F1-plan.png", maxBytes: 1_000_000)
    XCTAssertEqual(r.status, 401)
    XCTAssertEqual(try object(r.body)["why"] as? String, "unpaired")
    let mine = try await paired()
    at["192.168.1.20"] = port("impostor")
    await link.disconnect()
    await fails(.wrongMachine) { try await link.bytes(mine, path: "/node/api/attachment", maxBytes: 9) }
  }

  func testATunnelThatFailsWaitsAndThenStops() async throws {
    let (link, code) = (link!, code)
    let untrusted = client(.default)
    let (good, login) = (route("good"), route("login"))
    let (toGood, toLogin) = (address(good), address(login))
    let before = try await dials(good)
    await fails(.notSent) { try await untrusted.pair(network: "cloudflare", address: toGood, port: nil, code: code) }
    let after = try await dials(good)
    XCTAssertEqual(before, after, "no route for a certificate that doesn't check")
    await fails(.notSent) { try await link.pair(network: "cloudflare", address: toLogin, port: nil, code: code) }
    let once = try await dials(login)
    XCTAssertEqual(once, 1, "not followed")

    let route = route("swift")
    let id = try await link.pair(network: "cloudflare", address: address(route), port: nil, code: code).id
    await link.disconnect()
    _ = try await ask("/edge?route=\(route)&to=404")
    let n = try await dials(route)
    for wait in [1.1, 2.1, 4.1, 0] { // real time: 1, 2 and 4 s between the tries
      await fails(.notSent) { try await get(id, "a") }
      if wait > 0 { await fails(.notSent, "it waits") { try await get(id, "a") } }
      try await Task.sleep(nanoseconds: UInt64(wait * 1e9))
    }
    await fails(.address) { try await get(id, "a") }
    let four = try await dials(route)
    XCTAssertEqual(four, n + 4, "four strangers, then nobody gets it")
    let host = edge["host"] as! String
    await fails(.notSent) { try await link.move(id, network: "cloudflare", address: host, port: nil) }
    let five = try await dials(route)
    XCTAssertEqual(five, n + 5, "a person asked again, and the route is the one it had")
  }

  func testTunnelAddresses() throws {
    let route = String(repeating: "a", count: 43)
    func parse(_ a: String, _ known: String? = nil) throws -> Endpoint {
      try Endpoint.parse(network: "cloudflare", address: a, port: nil, knownRoute: known)
    }
    let e = try parse(" https://Nodes.Example.test/node/cf#\(route) ")
    XCTAssertEqual(e.host, "nodes.example.test")
    XCTAssertEqual(e.port, 443)
    XCTAssertEqual(e.route, route)
    XCTAssertEqual(try parse("other.example.test", route).route, route)
    for a in ["nodes.example.test", "http://nodes.example.test/node/cf#\(route)", "https://nodes.example.test/node/cf#\(route)a",
      "https://nodes.example.test:8443/node/cf#\(route)", "https://u@nodes.example.test/node/cf#\(route)", "https://192.168.1.2/node/cf#\(route)",
      "https://nodes.example.test/x#\(route)", "https://localhost/node/cf#\(route)", "https://nodes.example.test/node/cf#", ""] {
      XCTAssertThrowsError(try parse(a), a) { XCTAssertEqual(($0 as? NodeLinkError)?.code, .address) }
    }
  }

  /// What the desktop's code makes of invented inputs: contract/vectors.json.
  func testTheContractsVectors() throws {
    guard let v = place["vectors"] as? [String: Any] else { throw XCTSkip("no contract/vectors.json") }
    let p = v["pairing"] as! [String: String]
    for role in ["node", "device"] {
      let ours = NodeProtocol.proof(
        code: try NodeProtocol.normalize(code: p["code"]!), role: role, fingerprint: p["fingerprint"]!,
        mine: p["nonce_client"]!, theirs: p["nonce_node"]!
      )
      XCTAssertEqual(ours, p["proof_\(role)"])
    }
    let all = v["signatures"] as! [[String: String]]
    XCTAssertFalse(all.isEmpty)
    for s in all {
      try NodeProtocol.check(method: s["method"]!, path: s["path"]!)
      let body = Data(s["body"]!.utf8)
      XCTAssertEqual(NodeProtocol.sha256(body), s["body_sha256"])
      let ours = NodeProtocol.signature(
        secret: s["secret"]!, method: s["method"]!, path: s["path"]!, ts: s["ts"]!, nonce: s["nonce"]!, body: body
      )
      XCTAssertEqual(ours, s["signature"])
    }
  }

  /// The desktop's own node port (run.sh --source): the same client, the code it has to agree with.
  func testTheRealNodePort() async throws {
    guard let real = place["real"] as? [String: Any] else { throw XCTSkip("no --source") }
    let link = link!
    at["192.168.1.30"] = (real["port"] as! Int)
    at["100.64.0.30"] = (real["tailscale"] as! Int)
    @discardableResult func run(_ python: String) async throws -> Any? {
      try await ask("/do?code=" + python.addingPercentEncoding(withAllowedCharacters: .alphanumerics)!)["got"]
    }
    let code = try await ask("/invite?network=lan")["code"] as! String
    let id = try await link.pair(network: "lan", address: "192.168.1.30", port: nil, code: code.lowercased()).id
    XCTAssertEqual(id, real["id"] as? String)
    let me = try object(vault.data!)["deviceId"] as! String
    let r = try object(try await link.request(id, method: "POST", path: "/node/api/run?x=1", body: "{\"a\":\"✓\"}").body)
    XCTAssertEqual(r["path"] as? String, "/local/run?x=1")
    XCTAssertEqual(r["via"] as? String, me)
    try await picture(id)
    _ = try await ask("/invite?network=tailscale")
    await fails(.closed) { try await link.move(id, network: "tailscale", address: "100.64.0.30", port: nil) }
    try await run("node_trust.set_peer_access('\(me)', 'tailscale')")
    _ = try await ask("/invite?network=lan")
    let no = try await get(id, "state")
    XCTAssertEqual(try object(no.body)["why"] as? String, "network")
    let moved = try await link.move(id, network: "tailscale", address: "100.64.0.30", port: nil)
    XCTAssertEqual(moved.transport, "tailscale")
    // Through its real Cloudflare entrance, behind the stand-in edge.
    let invite = try await ask("/invite?network=cloudflare")
    let same = try await link.pair(
      network: "cloudflare", address: invite["address"] as! String, port: nil, code: invite["code"] as! String
    )
    XCTAssertEqual(same.id, id)
    let large = "\"" + String(repeating: "y", count: 1_000_000) + "\""
    let far = try await link.request(id, method: "POST", path: "/node/api/run", body: large)
    XCTAssertEqual(try object(far.body)["size"] as? Int, 1_000_002)
    _ = try await link.move(id, network: "cloudflare", address: edge["host"] as! String, port: nil)
    let there = try await get(id, "state")
    XCTAssertEqual(there.status, 200)
    try await picture(id)
    let another = try await run("allow('\(me)')") as! String
    await link.disconnect()
    await fails(.notSent, "its old route has ended") { try await get(id, "state") }
    _ = try await link.move(id, network: "cloudflare", address: another, port: nil)
    let back = try await get(id, "state")
    XCTAssertEqual(back.status, 200)
    try await run("node_trust.set_peer_access('\(me)', 'tailscale')")
    _ = try await link.move(id, network: "tailscale", address: "100.64.0.30", port: nil)
    at.skew = 600
    let late = try await get(id, "state")
    XCTAssertEqual(try object(late.body)["why"] as? String, "clock")
    try await run("node_trust.remove_peer('\(me)')")
  }
}
