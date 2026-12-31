import Foundation
import NIOCore

/// How long to wait, in seconds.
struct Limits: Sendable {
  var connect = 15.0
  /// A waiting read is held for 25 s there.
  var read = 45.0
  /// The node port itself waits up to 120 s for its dashboard, and then says so.
  var write = 130.0
  /// How long a quiet connection is used again. The desktop closes it after 30 s. Much shorter,
  /// because a request on a connection that died unnoticed ends as "it may have arrived".
  var keep = 5.0
  /// How often a terminal's link is pinged. The desktop drops one that was silent for 60 s.
  var ping = 20.0
  /// How long the answer to a ping may take.
  var pong = 60.0
}

/// This phone's side of a paired desktop, as bridge/node_client.py is a computer's: NodeLink and
/// NodePairing of shared/node/link.ts.
///
/// A pairing has one address and only that one is dialled. Nothing here tries another, and
/// nothing sends a request twice. The Kotlin twin is android/.../core/NodeLink.kt; keep them the same.
actor NodeLinkClient {
  private static let maxConnections = 6

  private var book: NodeBook
  private let deviceName: String
  private let dialer: Dialer
  private let limits: Limits
  private let now: @Sendable () -> Date
  private var lines: [String: Line] = [:]
  private var waits = TunnelWaits()
  private let terminals: Terminals

  init(
    vault: Vault, deviceName: String, dialer: Dialer = Dialer(), limits: Limits = Limits(),
    now: @escaping @Sendable () -> Date = { Date() }
  ) {
    book = NodeBook(vault: vault)
    self.deviceName = deviceName
    self.dialer = dialer
    self.limits = limits
    terminals = Terminals(limits)
    self.now = now
  }

  func deviceId() throws -> String { try book.deviceId() }
  func list() throws -> [PairedNode] { try book.all().map(\.shown) }

  // MARK: - Pairing

  func pair(network: String, address: String, port: Int?, code: String) async throws -> PairedNode {
    let to = try Endpoint.parse(network: network, address: address, port: port)
    waits.forget(to) // a person asked for it just now
    let typed = try NodeProtocol.normalize(code: code)
    let me = try book.deviceId() // before anything is sent: a vault that doesn't work can't keep a pairing
    let mine = NodeProtocol.nonce(16)

    let first = try await open(to, pin: nil)
    let fingerprint = first.fingerprint
    // A nonce goes out and no proof does, so without an answer this phone is surely not paired.
    guard let said = try? await post(first, "/node/pair/hello", Hello(nonce: mine)) else {
      throw NodeLinkError(.notSent, "The desktop stopped answering. Nothing was paired.")
    }
    if said.status == 403 { throw NodeLinkError(.closed, said.error ?? "The desktop isn't taking pairings now.") }
    guard said.status == 200, let hello: HelloAnswer = said.decoded() else {
      throw NodeLinkError(.address, "What answers there isn't Mystical.")
    }
    let want = NodeProtocol.proof(code: typed, role: "node", fingerprint: fingerprint, mine: mine, theirs: hello.nonce)
    guard !hello.nonce.isEmpty, NodeProtocol.same(want, hello.proof) else {
      throw NodeLinkError(.wrongCode, "That code doesn't match this desktop, or another machine answers at its address.")
    }

    let second = try await open(to, pin: fingerprint)
    let finish = Finish(
      nonce: mine,
      proof: NodeProtocol.proof(code: typed, role: "device", fingerprint: fingerprint, mine: mine, theirs: hello.nonce),
      device: .init(id: me, name: String(deviceName.prefix(40)))
    )
    let unknown = NodeLinkError(
      .unknown,
      "This phone may or may not be paired now. Look at the desktop's paired devices before you make another code."
    )
    // Sent once. From here on only its answer says whether this phone is paired.
    guard let reply = try? await post(second, "/node/pair/finish", finish) else { throw unknown }
    if (400...499).contains(reply.status) {
      throw NodeLinkError(reply.error == "wrong code" ? .wrongCode : .closed, reply.error ?? "The desktop refused this phone.")
    }
    guard reply.status == 200, let done: FinishAnswer = reply.decoded(), done.id == hello.id, done.secret.utf8.count >= 32,
      (1...64).contains(done.id.utf8.count),
      done.id.utf8.allSatisfy({ (48...57).contains($0) || (65...90).contains($0) || (97...122).contains($0) })
    else { throw unknown }
    let record = NodeRecord(
      id: done.id, name: done.name.nonEmpty ?? to.host, endpoint: to, fingerprint: fingerprint, secret: done.secret,
      pairedAt: now()
    )
    // When this fails the desktop lists this phone, and nothing is held here.
    do { try book.put(record) } catch { throw unknown }
    disconnect(record.id)
    return record.shown
  }

  /// One request on a connection of its own.
  private func post<B: Encodable>(_ c: NodeConnection, _ path: String, _ body: B) async throws -> Reply {
    defer { c.close() }
    let data = try JSONEncoder().encode(body)
    return try await c.exchange(method: "POST", path: path, headers: [], body: data, seconds: limits.connect).reply
  }

  // MARK: - Addresses

  /// Saves another address once this very desktop answered there and let this phone in. Else nothing changes.
  func move(_ id: String, network: String, address: String, port: Int?) async throws -> PairedNode {
    let was = try record(id)
    let to = try Endpoint.parse(network: network, address: address, port: port, knownRoute: was.endpoint.route)
    waits.forget(to)
    let c = try await open(to, pin: was.fingerprint)
    defer { c.close() }
    let reply = try await signed(c, was, "GET", "/node/info", Data(), limits.connect).reply
    if reply.status == 401 || reply.status == 403 {
      throw NodeLinkError(.closed, reply.error ?? "The desktop doesn't let this phone in that way.")
    }
    guard reply.status == 200 else {
      throw NodeLinkError(.address, "The desktop answered with an error (HTTP \(reply.status)).")
    }
    guard let info: Info = reply.decoded() else { throw NodeLinkError.notAnAnswer }
    guard info.id == id else { throw NodeLinkError(.wrongMachine, "Another desktop answers at that address.") }
    guard try book.find(id)?.secret == was.secret else {
      throw NodeLinkError(.notPaired, "This desktop was removed or paired again meanwhile.")
    }
    var now = was
    now.endpoint = to
    now.name = info.name.nonEmpty ?? was.name
    try book.put(now)
    disconnect(id)
    return now.shown
  }

  // MARK: - Requests

  func request(_ id: String, method: String, path: String, body: String?) async throws -> Reply {
    let data = Data((body ?? "").utf8)
    if data.count > NodeProtocol.maxBody { throw NodeLinkError(.notSent, "That is too large to send.") }
    return try await send(id, method, path, data, .any)
  }

  /// A POST of a recording's sound, as it is. The desktop writes it out before it answers, which can
  /// take longer than the sound itself does, so the time to wait grows with it.
  func upload(_ id: String, path: String, data: Data) async throws -> Reply {
    if data.count > NodeProtocol.maxBody { throw NodeLinkError(.notSent, "That is too large to send.") }
    let sound = Double(data.count) / 32_000 // seconds of PCM16 at 16 kHz
    return try await send(id, "POST", path, data, .any, seconds: limits.write + sound * 2)
  }

  /// A GET for a file, a picture in a chat. One longer than `maxBytes` is a 413, and isn't read.
  func bytes(_ id: String, path: String, maxBytes: Int) async throws -> Reply {
    try await send(id, "GET", path, Data(), Most(bytes: min(max(maxBytes, 0), NodeProtocol.maxBody), quietly: true))
  }

  private func send(
    _ id: String, _ method: String, _ path: String, _ data: Data, _ most: Most, seconds: Double? = nil
  ) async throws -> Reply {
    try NodeProtocol.check(method: method, path: path)
    _ = try record(id)
    let line = lines[id] ?? Line(free: Self.maxConnections)
    lines[id] = line
    try await slot(on: line)
    defer { line.release() }
    let time = seconds ?? (method == "GET" ? limits.read : limits.write)
    // Read after waiting: a move saves first and then ends the line, so this is either the new
    // address or a line that is already over.
    let r = try record(id)
    if let kept = line.take(keep: limits.keep) { return try await run(kept, on: line, r, method, path, data, time, most) }
    let opening = Opening()
    let fresh: NodeConnection
    do {
      fresh = try await open(r.endpoint, pin: r.fingerprint, unless: { line.ended }) {
        try line.add($0)
        opening.channel = $0
      }
    } catch {
      if let channel = opening.channel { line.drop(channel) }
      throw error
    }
    return try await run(fresh, on: line, r, method, path, data, time, most)
  }

  /// A new connection, unless that tunnel has to wait. `unless`: ended from here, which isn't the
  /// tunnel's failure.
  private func open(
    _ to: Endpoint, pin: String?, for terminal: Terminal? = nil, unless ended: () -> Bool = { false },
    opened: (Channel) async throws -> Void = { _ in }
  ) async throws -> NodeConnection {
    try waits.check(to)
    do {
      let c = try await NodeConnection.open(to: to, pin: pin, dialer: dialer, seconds: limits.connect, terminal: terminal, opened: opened)
      waits.forget(to)
      return c
    } catch let e as CloudflareTunnel.Failure {
      if ended() { throw NodeLinkError.disconnected }
      waits.note(to, e)
      throw NodeLinkError(.notSent, e.why)
    } catch {
      waits.forget(to) // the tunnel opened, and what was wrong is behind it
      throw error
    }
  }

  private func run(
    _ c: NodeConnection, on line: Line, _ r: NodeRecord, _ method: String, _ path: String, _ body: Data, _ time: Double,
    _ most: Most
  ) async throws -> Reply {
    if line.ended { throw NodeLinkError.disconnected }
    do {
      let (reply, reusable) = try await signed(c, r, method, path, body, time, most)
      if reusable, !line.ended { line.idle.append((c, .now())) } else { line.drop(c.channel) }
      return reply
    } catch {
      line.drop(c.channel)
      throw error
    }
  }

  private func signed(
    _ c: NodeConnection, _ r: NodeRecord, _ method: String, _ path: String, _ body: Data, _ time: Double,
    _ most: Most = .any
  ) async throws -> (reply: Reply, reusable: Bool) {
    let headers = NodeProtocol.signedHeaders(
      deviceId: try book.deviceId(), secret: r.secret, method: method, path: path, body: body, now: now()
    )
    return try await c.exchange(method: method, path: path, headers: headers, body: body, seconds: time, most: most)
  }

  private func slot(on line: Line) async throws {
    if line.ended { throw NodeLinkError.disconnected }
    if line.free > 0 {
      line.free -= 1
      return
    }
    let mine = UUID()
    let wait = UInt64(limits.connect * 1_000_000_000)
    let alarm = Task {
      try? await Task.sleep(nanoseconds: wait)
      if !Task.isCancelled { line.giveUp(mine) }
    }
    defer { alarm.cancel() }
    guard await withCheckedContinuation({ line.waiting.append((mine, $0)) }) else {
      throw line.ended ? .disconnected : NodeLinkError(.notSent, "Too many requests to this desktop are still open.")
    }
  }

  // MARK: - Terminals

  /// Opens a terminal's stream: at once a number that no other open gets, and the rest through it.
  /// `heard` is called, never on this thread, when takeTerminal(number) has something.
  nonisolated func openTerminal(_ id: String, path: String, heard: @escaping @Sendable (Int) -> Void) -> Int {
    let t = terminals.open(id, heard)
    Task { await connect(t, path) }
    return t.number
  }

  private func connect(_ t: Terminal, _ path: String) async {
    do {
      try terminals.check(t)
      try NodeProtocol.checkTerminal(path)
      // Read after it is listed: a move saves first and then ends what is listed, so this is either
      // the new address or a stream that is already over.
      let r = try record(t.id)
      let headers = NodeProtocol.signedHeaders(
        deviceId: try book.deviceId(), secret: r.secret, method: "GET", path: path, body: Data(), now: now()
      )
      let c = try await open(r.endpoint, pin: r.fingerprint, for: t, unless: { t.isOver }) { try t.hold($0) }
      // On a 101 the terminal has the connection, and its end closes it.
      let (reply, _) = try await c.exchange(
        method: "GET", path: path, headers: headers, body: Data(), seconds: limits.connect, most: Most(bytes: 0, quietly: true)
      )
      if reply.status != 101 {
        t.end(.refused(reply))
        c.close()
      }
    } catch {
      t.end(.failed(error as? NodeLinkError ?? .interrupted))
    }
  }

  nonisolated func takeTerminal(_ number: Int) -> [TerminalEvent] { terminals.take(number) }
  nonisolated func sendTerminal(_ number: Int, _ message: Data) -> Bool { terminals.find(number)?.send(message) ?? false }
  nonisolated func closeTerminal(_ number: Int) { terminals.close(number) }

  /// Off the screen every terminal's stream ends, and none opens. The shells go on.
  nonisolated func onScreen(_ yes: Bool) { terminals.onScreen(yes) }

  // MARK: - Lifecycle

  /// Ends every connection to one desktop, or to all, terminals too. What was under way fails; the next request dials again.
  func disconnect(_ id: String? = nil) {
    let gone = id.map { [lines.removeValue(forKey: $0)].compactMap { $0 } } ?? Array(lines.values)
    if id == nil { lines = [:] }
    gone.forEach { $0.end() }
    terminals.cut(id)
  }

  /// Erases this phone's side. The desktop goes on listing the phone until someone removes it there.
  func forget(_ id: String) throws {
    if try book.find(id) != nil { try book.remove(id) }
    disconnect(id)
  }

  /// Erases every pairing and this phone's id, also when they can't be read any more.
  func forgetAll() throws {
    try book.erase()
    disconnect()
  }

  private func record(_ id: String) throws -> NodeRecord {
    guard let r = try book.find(id) else {
      throw NodeLinkError(.notPaired, "This phone isn't paired with that desktop.")
    }
    return r
  }
}

/// The channel of a connection that isn't whole yet. Only touched on NodeLinkClient's actor.
private final class Opening: @unchecked Sendable { var channel: Channel? }

/// One desktop's connections. Ended for good by disconnect(), so nothing on an old address lives
/// on. Only touched on NodeLinkClient's actor.
private final class Line: @unchecked Sendable {
  var free: Int
  var waiting: [(UUID, CheckedContinuation<Bool, Never>)] = []
  var idle: [(NodeConnection, NIODeadline)] = []
  private(set) var ended = false
  private var open: [ObjectIdentifier: Channel] = [:]

  init(free: Int) { self.free = free }

  func add(_ channel: Channel) throws {
    if ended { throw NodeLinkError.disconnected }
    open[ObjectIdentifier(channel)] = channel
  }

  func drop(_ channel: Channel) {
    channel.hangUp()
    open[ObjectIdentifier(channel)] = nil
  }

  /// The newest kept connection. One that was quiet for longer is closed.
  func take(keep: Double) -> NodeConnection? {
    let kept = idle
    idle = []
    for (c, since) in kept {
      if c.channel.isActive, NIODeadline.now() - since <= .milliseconds(Int64(keep * 1000)) {
        idle.append((c, since))
      } else {
        drop(c.channel)
      }
    }
    return idle.popLast()?.0
  }

  func release() {
    if waiting.isEmpty { free += 1 } else { waiting.removeFirst().1.resume(returning: true) }
  }

  func giveUp(_ id: UUID) {
    guard let i = waiting.firstIndex(where: { $0.0 == id }) else { return }
    waiting.remove(at: i).1.resume(returning: false)
  }

  func end() {
    ended = true
    idle = []
    open.values.forEach { $0.hangUp() }
    open = [:]
    waiting.forEach { $0.1.resume(returning: false) }
    waiting = []
  }
}

// MARK: - What the desktop says

private struct Hello: Encodable { let nonce: String }
private struct HelloAnswer: Decodable { let nonce, proof, id: String }
private struct Finish: Encodable {
  struct Device: Encodable { let id, name: String }
  let nonce, proof: String
  let device: Device
}
private struct FinishAnswer: Decodable {
  let id, secret: String
  let name: String?
}
private struct Info: Decodable {
  let id: String
  let name: String?
}
private struct Said: Decodable { let error: String? }

extension Reply {
  fileprivate func decoded<T: Decodable>() -> T? { try? JSONDecoder().decode(T.self, from: body) }

  fileprivate var error: String? {
    (try? JSONDecoder().decode(Said.self, from: body))?.error.nonEmpty.map { String($0.prefix(300)) }
  }
}

extension Optional where Wrapped == String {
  fileprivate var nonEmpty: String? { flatMap { $0.isEmpty ? nil : $0 } }
}
