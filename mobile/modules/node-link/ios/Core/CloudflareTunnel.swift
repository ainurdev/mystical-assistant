import Foundation
import NIOCore
import NIOHTTP1
import NIOSSL
import NIOWebSocket

/// A desktop behind Cloudflare Tunnel (docs/superpowers/specs/node-cloudflare-transport.md at
/// 89bc66d1): a websocket whose binary messages, joined, are the stream the desktop's own TLS
/// runs on.
///
/// The outer HTTPS is checked by the system's CAs and the hostname. It keeps the route from the
/// network and nothing more, because Cloudflare ends it and reads what is in it.
enum CloudflareTunnel {
  static let proto = "mystical-node.v1"
  static let maxFrame = 256 * 1024 // node_cloudflare_ws.MAX_FRAME

  /// No stream was opened. `status`: the HTTP answer that came instead, 0 for none.
  struct Failure: Error {
    let status: Int
    var badCertificate = false

    static let offForNow: Set<Int> = [429, 500, 502, 503, 504, 521, 522, 523, 530]

    var why: String {
      switch status {
      case 0 where badCertificate: return "The HTTPS certificate at that address doesn't check, so nothing was sent."
      case 0: return "The desktop's Cloudflare address doesn't answer."
      case 300...399: return "That address leads somewhere else: a login page or a redirect is in front of the desktop."
      case 403: return "Cloudflare's own security settings refused this phone."
      case 404: return "The desktop doesn't accept this address any more, or it leads somewhere else."
      case 429, 503: return "The desktop has too many connections open through Cloudflare."
      case _ where Self.offForNow.contains(status): return "The desktop's tunnel isn't running."
      default: return "That address isn't a Mystical desktop."
      }
    }
  }

  /// Adds the outer TLS and the upgrade. `inside` puts the desktop's TLS on the open stream.
  static func add(
    to pipeline: ChannelPipeline.SynchronousOperations, endpoint: Endpoint, roots: NIOSSLTrustRoots,
    failed: @escaping @Sendable (Failure) -> Void,
    inside: @escaping @Sendable (ChannelPipeline.SynchronousOperations) throws -> Void
  ) throws {
    var tls = TLSConfiguration.makeClientConfiguration()
    tls.minimumTLSVersion = .tlsv12
    tls.trustRoots = roots
    tls.applicationProtocols = ["http/1.1"]
    try pipeline.addHandler(NIOSSLClientHandler(context: NIOSSLContext(configuration: tls), serverHostname: endpoint.host))

    let asking = UpgradeHandler(endpoint: endpoint, failed: failed)
    let bound = NIOLoopBound(asking, eventLoop: pipeline.eventLoop)
    let upgrader = NIOWebSocketClientUpgrader(maxFrameSize: maxFrame, automaticErrorHandling: false) { channel, head in
      channel.eventLoop.makeCompletedFuture {
        guard head.headers["Sec-WebSocket-Protocol"] == [proto] else {
          bound.value.fail(Failure(status: 101))
          throw Failure(status: 101)
        }
        bound.value.isOpen = true
        let pipeline = channel.pipeline.syncOperations
        pipeline.removeHandler(bound.value, promise: nil)
        try pipeline.addHandler(StreamHandler())
        try inside(pipeline)
      }
    }
    try pipeline.addHTTPClientHandlers(withClientUpgrade: (upgraders: [upgrader], completionHandler: { _ in }))
    try pipeline.addHandler(asking)
  }
}

/// Sends the upgrade, and says what came instead of a stream.
private final class UpgradeHandler: ChannelInboundHandler, RemovableChannelHandler {
  typealias InboundIn = HTTPClientResponsePart
  typealias OutboundOut = HTTPClientRequestPart

  private let endpoint: Endpoint
  private let failed: @Sendable (CloudflareTunnel.Failure) -> Void
  var isOpen = false

  init(endpoint: Endpoint, failed: @escaping @Sendable (CloudflareTunnel.Failure) -> Void) {
    self.endpoint = endpoint
    self.failed = failed
  }

  func fail(_ f: CloudflareTunnel.Failure) { if !isOpen { failed(f) } }

  func channelActive(context: ChannelHandlerContext) {
    var head = HTTPRequestHead(version: .http1_1, method: .GET, uri: "/node/cf")
    head.headers.add(name: "Host", value: endpoint.host)
    head.headers.add(name: "User-Agent", value: "Mystical-App/1")
    head.headers.add(name: "Sec-WebSocket-Protocol", value: "\(CloudflareTunnel.proto), route.\(endpoint.route ?? "")")
    // Held back by the TLS handler until the certificate checked.
    context.write(wrapOutboundOut(.head(head)), promise: nil)
    context.writeAndFlush(wrapOutboundOut(.end(nil)), promise: nil)
    context.fireChannelActive()
  }

  func channelRead(context: ChannelHandlerContext, data: NIOAny) {
    if case .head(let head) = unwrapInboundIn(data) {
      fail(.init(status: Int(head.status.code)))
      context.close(promise: nil)
    }
  }

  func errorCaught(context: ChannelHandlerContext, error: Error) {
    var bad = false
    if case .handshakeFailed? = error as? NIOSSLError { bad = true }
    if error is NIOSSLExtraError { bad = true }
    fail(.init(status: 0, badCertificate: bad))
    context.close(promise: nil)
  }

  func channelInactive(context: ChannelHandlerContext) {
    fail(.init(status: 0))
    context.fireChannelInactive()
  }
}

/// Bytes to binary frames and back, and the pings that keep Cloudflare from closing a quiet stream.
private final class StreamHandler: ChannelDuplexHandler {
  typealias InboundIn = WebSocketFrame
  typealias InboundOut = ByteBuffer
  typealias OutboundIn = ByteBuffer
  typealias OutboundOut = WebSocketFrame

  private static let chunk = 64 * 1024
  private var heard = NIODeadline.now()
  private var pinging: RepeatedTask?

  func handlerAdded(context: ChannelHandlerContext) {
    let bound = NIOLoopBound((self, context), eventLoop: context.eventLoop)
    pinging = context.eventLoop.scheduleRepeatedTask(initialDelay: .seconds(20), delay: .seconds(20)) { _ in
      let (handler, context) = bound.value
      if NIODeadline.now() - handler.heard > .seconds(75) { return context.channel.hangUp() }
      handler.send(context, .ping, ByteBuffer(), promise: nil)
      context.flush()
    }
  }

  func handlerRemoved(context: ChannelHandlerContext) { pinging?.cancel() }

  func write(context: ChannelHandlerContext, data: NIOAny, promise: EventLoopPromise<Void>?) {
    var bytes = unwrapOutboundIn(data)
    while bytes.readableBytes > Self.chunk, let part = bytes.readSlice(length: Self.chunk) {
      send(context, .binary, part, promise: nil)
    }
    send(context, .binary, bytes, promise: promise)
  }

  func channelRead(context: ChannelHandlerContext, data: NIOAny) {
    let frame = unwrapInboundIn(data)
    heard = .now()
    switch frame.opcode {
    case .binary, .continuation: context.fireChannelRead(wrapInboundOut(frame.unmaskedData))
    case .ping:
      send(context, .pong, frame.unmaskedData, promise: nil)
      context.flush()
    case .pong: break
    default: // closed, or something this protocol doesn't have
      context.fireChannelReadComplete() // the TLS inside may still hold what came before it
      context.channel.hangUp()
    }
  }

  private func send(_ context: ChannelHandlerContext, _ op: WebSocketOpcode, _ data: ByteBuffer, promise: EventLoopPromise<Void>?) {
    context.write(wrapOutboundOut(WebSocketFrame(fin: true, opcode: op, maskKey: .random(), data: data)), promise: promise)
  }
}

/// When a tunnel's address may be tried again. Every try hands the route to whoever answers at
/// that name. So after a failure it waits, 1 s and doubling to 60 s, and after four answers that
/// weren't the desktop's it stops until a person pairs or moves again, as
/// bridge/node_cloudflare_client.py does.
struct TunnelWaits {
  private struct Failed { var times = 0, strangers = 0, until = NIODeadline.now(), why = "" }
  private var failed: [String: Failed] = [:]

  mutating func forget(_ e: Endpoint) { failed[key(e)] = nil }

  func check(_ e: Endpoint) throws {
    guard let f = failed[key(e)] else { return }
    if f.strangers >= 4 { throw NodeLinkError(.address, "\(f.why) Check this desktop's address.") }
    let left = (f.until - .now()).nanoseconds
    if left > 0 { throw NodeLinkError(.notSent, "\(f.why) Trying again in \(left / 1_000_000_000 + 1) s.") }
  }

  mutating func note(_ e: Endpoint, _ failure: CloudflareTunnel.Failure) {
    var f = failed[key(e)] ?? Failed()
    f.times += 1
    f.why = failure.why
    f.until = .now() + .seconds(min(60, 1 << Int64(min(f.times - 1, 10))))
    // Without a status nobody took the route: offline, or a certificate that doesn't check.
    let offForNow = CloudflareTunnel.Failure.offForNow.contains(failure.status) && !e.host.hasSuffix(".trycloudflare.com")
    if failure.status > 0, !offForNow { f.strangers += 1 }
    failed[key(e)] = f
  }

  private func key(_ e: Endpoint) -> String { NodeProtocol.sha256(Data("\(e.host) \(e.route ?? "")".utf8)) }
}
