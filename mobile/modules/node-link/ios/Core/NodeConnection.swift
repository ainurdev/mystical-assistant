import Foundation
import NIOCore
import NIOHTTP1
import NIOPosix
import NIOSSL
import NIOTLS
import NIOWebSocket

struct Reply: Sendable {
  let status: Int
  let body: Data
  var contentType: String?
}

/// The most an answer may be. `quietly`: a longer one becomes a 413 with nothing in it, unread;
/// else it is an error. An answer that isn't a 200 only explains itself, so it always gets 64 KiB.
struct Most: Sendable {
  let bytes: Int
  let quietly: Bool

  static let any = Most(bytes: NodeProtocol.maxBody, quietly: false)

  func allows(_ status: Int, _ length: Int) -> Bool { length <= (status == 200 ? bytes : max(bytes, 64 * 1024)) }
}

/// Where a connection to an endpoint really goes: the address itself, trusted as the system
/// trusts it. The checks put loopback and a CA of their own behind made-up addresses here.
struct Dialer: Sendable {
  var at: @Sendable (Endpoint) -> (host: String, port: Int) = { ($0.host, $0.port) }
  var tunnelRoots = NIOSSLTrustRoots.default
}

/// One connection to a desktop: TCP, the desktop's own TLS, and HTTP/1.1 requests one after another.
///
/// SwiftNIO and not URLSession: the desktop's certificate is self-signed and known only after
/// pairing, and App Transport Security would need an exception for every such address. NIO's
/// TLS is BoringSSL, outside those rules, so the app's Info.plist keeps them whole.
///
/// What is checked is the certificate's SHA-256 and nothing else: against `pin`, inside the
/// handshake, before a byte of ours goes out. `pin` is nil for the first connection of a
/// pairing alone, which sends one nonce and then checks that the desktop knows the code for
/// `fingerprint` (NodeLinkClient.pair).
final class NodeConnection: Sendable {
  let channel: Channel
  /// SHA-256 of the certificate this connection got, in lowercase hex.
  let fingerprint: String
  private let replies: NIOLoopBound<ReplyHandler>

  private init(channel: Channel, fingerprint: String, replies: NIOLoopBound<ReplyHandler>) {
    self.channel = channel
    self.fingerprint = fingerprint
    self.replies = replies
  }

  /// Up to and with the pinned handshake. Throws CloudflareTunnel.Failure when no tunnel opened. `opened` gets the channel early, so that it can be closed.
  static func open(
    to: Endpoint, pin: String?, dialer: Dialer, seconds: Double, terminal: Terminal? = nil,
    opened: (Channel) async throws -> Void = { _ in }
  ) async throws -> NodeConnection {
    let deadline = NIODeadline.now() + .milliseconds(Int64(seconds * 1000))
    let loop = MultiThreadedEventLoopGroup.singleton.next()
    let shaken = loop.makePromise(of: String.self)
    let ready = loop.makePromise(of: NIOLoopBound<ReplyHandler>.self)
    // Cloudflare carries the desktop's TLS inside a websocket; the rest is the same for both.
    let inside: @Sendable (ChannelPipeline.SynchronousOperations) throws -> Void = { pipeline in
      ready.succeed(NIOLoopBound(try pinned(pipeline, pin: pin, shaken: shaken, terminal: terminal), eventLoop: loop))
    }
    let bootstrap = ClientBootstrap(group: loop)
      .connectTimeout(.milliseconds(Int64(seconds * 1000)))
      .channelOption(ChannelOptions.tcpOption(.tcp_nodelay), value: 1)
      .channelInitializer { channel in
        channel.eventLoop.makeCompletedFuture {
          try channel.pipeline.syncOperations.addHandler(HangUpHandler())
          guard to.network == .cloudflare else { return try inside(channel.pipeline.syncOperations) }
          let failed: @Sendable (CloudflareTunnel.Failure) -> Void = {
            shaken.fail($0)
            ready.fail($0)
          }
          try CloudflareTunnel.add(
            to: channel.pipeline.syncOperations, endpoint: to, roots: dialer.tunnelRoots, failed: failed, inside: inside
          )
        }
      }
    let channel: Channel
    do {
      let at = dialer.at(to)
      channel = try await bootstrap.connect(host: at.host, port: at.port).get()
    } catch {
      shaken.fail(error)
      ready.fail(error)
      if to.network == .cloudflare { throw CloudflareTunnel.Failure(status: 0) }
      throw NodeLinkError.unreachable
    }
    do {
      try await opened(channel)
      let alarm = loop.scheduleTask(deadline: deadline) { channel.hangUp() }
      defer { alarm.cancel() }
      let fingerprint = try await shaken.futureResult.get()
      return NodeConnection(channel: channel, fingerprint: fingerprint, replies: try await ready.futureResult.get())
    } catch {
      channel.hangUp()
      if error is CloudflareTunnel.Failure { throw error }
      throw error as? NodeLinkError ?? NodeLinkError.unreachable
    }
  }

  /// The desktop's TLS and HTTP, at the end of whatever the pipeline has.
  private static func pinned(
    _ pipeline: ChannelPipeline.SynchronousOperations, pin: String?, shaken: EventLoopPromise<String>, terminal: Terminal?
  ) throws -> ReplyHandler {
    var tls = TLSConfiguration.makeClientConfiguration()
    tls.minimumTLSVersion = .tlsv12
    // The name means nothing on this certificate. `check` stands in for the whole CA check.
    tls.certificateVerification = .noHostnameVerification
    let handshake = HandshakeHandler(pin: pin, done: shaken)
    let bound = NIOLoopBound(handshake, eventLoop: shaken.futureResult.eventLoop)
    try pipeline.addHandler(
      NIOSSLClientHandler(
        context: NIOSSLContext(configuration: tls), serverHostname: nil,
        customVerificationCallback: { chain, answer in
          answer.succeed(bound.value.check(chain) ? .certificateVerified : .failed)
        }
      )
    )
    try pipeline.addHandler(handshake)
    let replies = ReplyHandler()
    if let terminal {
      try pipeline.addHandler(LastWordsHandler())
      // It adds the websocket's headers to the request, and checks Sec-WebSocket-Accept in the answer.
      let mine = NIOLoopBound(replies, eventLoop: pipeline.eventLoop)
      let upgrader = NIOWebSocketClientUpgrader(maxFrameSize: Terminal.backlog, automaticErrorHandling: false) { channel, head in
        channel.eventLoop.makeCompletedFuture {
          // Nothing was offered, so an extension or a protocol in the answer is a mistake too.
          guard head.headers["Sec-WebSocket-Extensions"].isEmpty, head.headers["Sec-WebSocket-Protocol"].isEmpty else {
            throw NodeLinkError.notAnAnswer
          }
          let pipeline = channel.pipeline.syncOperations
          try pipeline.addHandler(TerminalHandler(terminal))
          mine.value.became101()
          pipeline.removeHandler(mine.value, promise: nil)
        }
      }
      // The desktop's first frames may come in one piece with the 101, and by default they are dropped.
      try pipeline.addHTTPClientHandlers(
        leftOverBytesStrategy: .forwardBytes, withClientUpgrade: (upgraders: [upgrader], completionHandler: { _ in })
      )
    } else {
      try pipeline.addHTTPClientHandlers()
    }
    try pipeline.addHandler(replies)
    return replies
  }

  /// Sends one request. Never throws `notSent`: once this is called, it may have arrived.
  /// `reusable`: whether the desktop leaves the connection open for another.
  func exchange(
    method: String, path: String, headers: [(String, String)], body: Data, seconds: Double, most: Most = .any
  ) async throws -> (reply: Reply, reusable: Bool) {
    var head = HTTPRequestHead(version: .http1_1, method: HTTPMethod(rawValue: method), uri: path)
    head.headers.add(name: "Host", value: "mystical-node")
    for (name, value) in headers { head.headers.add(name: name, value: value) }
    if !body.isEmpty { head.headers.add(name: "Content-Type", value: "application/json") }
    if method != "GET" || !body.isEmpty { head.headers.add(name: "Content-Length", value: String(body.count)) }
    let (channel, replies) = (channel, replies)
    let request = head
    do {
      return try await channel.eventLoop.flatSubmit {
        let promise = channel.eventLoop.makePromise(of: (reply: Reply, reusable: Bool).self)
        let alarm = channel.eventLoop.scheduleTask(in: .milliseconds(Int64(seconds * 1000))) { channel.hangUp() }
        promise.futureResult.whenComplete { _ in alarm.cancel() }
        guard channel.isActive, replies.value.expect(promise, most) else {
          promise.fail(NodeLinkError.interrupted)
          return promise.futureResult
        }
        channel.write(HTTPClientRequestPart.head(request), promise: nil)
        if !body.isEmpty { channel.write(HTTPClientRequestPart.body(.byteBuffer(ByteBuffer(bytes: body))), promise: nil) }
        channel.writeAndFlush(HTTPClientRequestPart.end(nil)).whenFailure { _ in channel.hangUp() }
        return promise.futureResult
      }.get()
    } catch {
      close()
      throw error as? NodeLinkError ?? NodeLinkError.interrupted
    }
  }

  func close() { channel.hangUp() }
}

extension Channel {
  /// Ends the connection at once. close() goes through TLS, which first waits seconds for the
  /// other side's goodbye and lets a late answer through meanwhile.
  func hangUp() { pipeline.fireUserInboundEventTriggered(HangUp()) }
}

private struct HangUp: Sendable {}

/// First in the pipeline, so that its close reaches the socket and nothing in between.
private final class HangUpHandler: ChannelInboundHandler {
  typealias InboundIn = ByteBuffer
  private var ours = false

  func userInboundEventTriggered(context: ChannelHandlerContext, event: Any) {
    guard event is HangUp else { return context.fireUserInboundEventTriggered(event) }
    ours = true
    context.close(promise: nil)
  }

  // NIO's TLS keeps what it decrypted until the read is complete, and a reset connection never
  // says so. What the desktop sent before it goes first, unless it was this side that hung up.
  func errorCaught(context: ChannelHandlerContext, error: Error) {
    if !ours { context.fireChannelReadComplete() }
    context.fireErrorCaught(error)
  }

  func channelInactive(context: ChannelHandlerContext) {
    if !ours { context.fireChannelReadComplete() }
    context.fireChannelInactive()
  }
}

/// NIO finishes an upgrade one turn of the loop after its 101. A desktop that says why and hangs up
/// at once must not overtake that: what it said is still on its way to the terminal.
private final class LastWordsHandler: ChannelInboundHandler {
  typealias InboundIn = ByteBuffer

  func errorCaught(context: ChannelHandlerContext, error: Error) {
    let bound = NIOLoopBound(context, eventLoop: context.eventLoop)
    context.eventLoop.execute { bound.value.fireErrorCaught(error) }
  }

  func channelInactive(context: ChannelHandlerContext) {
    let bound = NIOLoopBound(context, eventLoop: context.eventLoop)
    context.eventLoop.execute { bound.value.fireChannelInactive() }
  }
}

/// Compares the certificate, and says when the handshake is over.
private final class HandshakeHandler: ChannelInboundHandler {
  typealias InboundIn = ByteBuffer
  typealias InboundOut = ByteBuffer

  private let pin: String?
  private let done: EventLoopPromise<String>
  private var got: String?
  private var refused = false

  init(pin: String?, done: EventLoopPromise<String>) {
    self.pin = pin
    self.done = done
  }

  func check(_ chain: [NIOSSLCertificate]) -> Bool {
    guard let leaf = chain.first, let der = try? leaf.toDERBytes() else { return false }
    let seen = NodeProtocol.sha256(der)
    if let pin, !NodeProtocol.same(pin, seen) {
      refused = true
      return false
    }
    got = seen
    return true
  }

  func userInboundEventTriggered(context: ChannelHandlerContext, event: Any) {
    if case .handshakeCompleted? = event as? TLSUserEvent {
      if let got { done.succeed(got) } else { done.fail(NodeLinkError.unreachable) }
    }
    context.fireUserInboundEventTriggered(event)
  }

  func errorCaught(context: ChannelHandlerContext, error: Error) {
    done.fail(reason)
    context.fireErrorCaught(error)
  }

  func handlerRemoved(context: ChannelHandlerContext) { done.fail(reason) }

  private var reason: NodeLinkError {
    refused ? NodeLinkError(.wrongMachine, "Another machine answers at that address. Nothing was sent to it.") : .unreachable
  }
}

/// Gathers one answer at a time. Anything the desktop never sends ends the connection.
private final class ReplyHandler: ChannelInboundHandler, RemovableChannelHandler {
  typealias InboundIn = HTTPClientResponsePart

  private var waiting: EventLoopPromise<(reply: Reply, reusable: Bool)>?
  private var head: HTTPResponseHead?
  private var body = Data()
  private var over = false
  private var most = Most.any

  func expect(_ promise: EventLoopPromise<(reply: Reply, reusable: Bool)>, _ most: Most) -> Bool {
    guard waiting == nil, !over else { return false }
    waiting = promise
    self.most = most
    return true
  }

  /// The answer was a websocket: no body, and the connection is the terminal's from here.
  func became101() {
    waiting?.succeed((Reply(status: 101, body: Data()), false))
    waiting = nil
  }

  func channelRead(context: ChannelHandlerContext, data: NIOAny) {
    guard waiting != nil else { return end(context, .interrupted) }
    switch unwrapInboundIn(data) {
    case .head(let h):
      // The desktop always says the length. Without it, a cut answer would look like a whole one.
      let lengths = h.headers["Content-Length"]
      guard (200...599).contains(h.status.code), h.headers["Transfer-Encoding"].isEmpty,
        let length = lengths.first.flatMap({ Int($0) }), Set(lengths).count == 1, length >= 0
      else { return end(context, .notAnAnswer) }
      if !most.allows(Int(h.status.code), length) {
        if most.quietly {
          waiting?.succeed((Reply(status: 413, body: Data()), false))
          waiting = nil
        }
        return end(context, NodeLinkError(.noReply, "The desktop's answer is too large."))
      }
      head = h
      body = Data(capacity: length)
    case .body(let part):
      body.append(contentsOf: part.readableBytesView)
    case .end:
      guard let h = head, let promise = waiting else { return }
      let reply = Reply(status: Int(h.status.code), body: body, contentType: h.headers.first(name: "Content-Type"))
      (waiting, head, body) = (nil, nil, Data())
      promise.succeed((reply, h.isKeepAlive))
    }
  }

  func errorCaught(context: ChannelHandlerContext, error: Error) { end(context, .interrupted) }
  func channelInactive(context: ChannelHandlerContext) { end(context, .interrupted) }

  private func end(_ context: ChannelHandlerContext, _ error: NodeLinkError) {
    over = true
    let promise = waiting
    waiting = nil
    promise?.fail(error)
    context.close(promise: nil)
  }
}
