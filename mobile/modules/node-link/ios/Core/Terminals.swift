import Foundation
import NIOCore
import NIOWebSocket

/// StreamEvents of shared/terminals/stream.ts, in the order they came.
enum TerminalEvent: Sendable {
  case opened
  case output(Data)
  case control(String)
  case ended(TerminalEnd)

  /// What JavaScript hasn't taken yet is counted by this.
  fileprivate var size: Int {
    switch self {
    case .output(let d): return d.count
    case .control(let t): return t.utf8.count
    case .opened, .ended: return 0
    }
  }
}

enum TerminalEnd: Sendable {
  case closed(code: Int, reason: String)
  case refused(Reply)
  case failed(NodeLinkError)
  case dropped
}

/// The live terminals of paired desktops: TerminalStreams of shared/terminals/stream.ts. The Kotlin
/// twin is android/.../core/Terminals.kt; keep them the same.
///
/// Everything goes by the number open() gave. There is no terminal "of a desktop" here and no
/// current one, so an old screen's number reaches nothing but its own stream. Nothing is opened
/// again, and no key is kept for another stream.
///
/// What a terminal says and takes is never logged, nor put in an error: keys may be a password.
final class Terminals: @unchecked Sendable {
  private static let max = 4
  private let lock = NSLock()
  private let limits: Limits
  private var all: [Int: Terminal] = [:]
  private var last = 0
  private var away = false

  init(_ limits: Limits) { self.limits = limits }

  func open(_ id: String, _ heard: @escaping @Sendable (Int) -> Void) -> Terminal {
    lock.withLock {
      last += 1
      let t = Terminal(number: last, id: id, limits: limits, heard: heard)
      all[last] = t
      return t
    }
  }

  func check(_ t: Terminal) throws {
    let others = lock.withLock { all.values.filter { $0.id == t.id } }
    if lock.withLock({ away }) { throw NodeLinkError(.notSent, "The app isn't on the screen.") }
    if others.filter({ !$0.isOver }).count > Self.max {
      throw NodeLinkError(.notSent, "Too many terminals of this desktop are open.")
    }
  }

  func find(_ number: Int) -> Terminal? { lock.withLock { all[number] } }

  func take(_ number: Int) -> [TerminalEvent] {
    let got = find(number)?.take() ?? []
    if case .ended? = got.last { lock.withLock { all[number] = nil } }
    return got
  }

  func close(_ number: Int) { lock.withLock { all.removeValue(forKey: number) }?.leave() }

  func cut(_ id: String?) {
    lock.withLock { all.values.filter { id == nil || $0.id == id } }.forEach { $0.cut() }
  }

  func onScreen(_ yes: Bool) {
    lock.withLock { away = !yes }
    if !yes { cut(nil) }
  }
}

/// One stream, from open() to its end. JavaScript's side may be called from any thread and never
/// waits for the network; TerminalHandler is the connection's side, on its event loop.
final class Terminal: @unchecked Sendable {
  /// Each way.
  static let backlog = 1024 * 1024
  /// So that a million messages of one byte are too much as well.
  private static let maxEvents = 10_000

  let number: Int
  let id: String
  let limits: Limits
  private let heard: @Sendable (Int) -> Void
  private let lock = NSLock()
  private var channel: Channel?
  private var handler: NIOLoopBound<TerminalHandler>?
  /// JavaScript let go of it: no event any more, and what wasn't sent never is.
  private var left = false
  private var over = false

  private var came: [TerminalEvent] = []
  private var waiting = 0
  private var told = false
  private var out = CircularBuffer<Data>()
  private var unsent = 0

  init(number: Int, id: String, limits: Limits, heard: @escaping @Sendable (Int) -> Void) {
    self.number = number
    self.id = id
    self.limits = limits
    self.heard = heard
  }

  var isOver: Bool { lock.withLock { over } }

  // MARK: - What JavaScript calls

  func take() -> [TerminalEvent] {
    lock.withLock {
      told = false
      waiting = 0
      defer { came = [] }
      return came
    }
  }

  /// Whole and in turn, or not at all. True: this stream has it. Not that the desktop does.
  func send(_ message: Data) -> Bool {
    let handler: NIOLoopBound<TerminalHandler>? = lock.withLock {
      guard let handler = self.handler, !over, !left, !message.isEmpty, unsent + message.count <= Self.backlog else { return nil }
      out.append(message)
      unsent += message.count
      return handler
    }
    guard let handler else { return false }
    handler.eventLoop.execute { handler.value.pump() }
    return true
  }

  /// Leaves with 1000. The shell goes on.
  func leave() {
    let handler: NIOLoopBound<TerminalHandler>? = lock.withLock {
      left = true
      came = []
      out.removeAll()
      return over ? nil : self.handler
    }
    guard let handler else { return cut() }
    handler.eventLoop.execute { handler.value.goodbye() }
  }

  /// Ends it from this side, at once. What wasn't taken or sent is gone.
  func cut() {
    let open = lock.withLock {
      if !over { came = [] }
      return handler != nil
    }
    end(open ? .dropped : .failed(.disconnected))
  }

  // MARK: - Its connection

  func hold(_ channel: Channel) throws {
    try lock.withLock {
      if over || left { throw NodeLinkError.disconnected }
      self.channel = channel
    }
  }

  /// The first end is the end.
  func end(_ e: TerminalEnd) {
    let channel: Channel?? = lock.withLock {
      if over { return nil }
      over = true
      out.removeAll()
      return .some(self.channel)
    }
    guard let channel else { return }
    channel?.hangUp()
    tell(.ended(e))
  }

  fileprivate func opened(_ h: NIOLoopBound<TerminalHandler>) -> Bool {
    let fine = lock.withLock {
      if over || left { return false }
      handler = h
      return true
    }
    if fine { tell(.opened) }
    return fine
  }

  /// Output nobody takes ends the stream: attaching again gets the last of it from the desktop.
  fileprivate func say(_ e: TerminalEvent) {
    let full = lock.withLock {
      let full = waiting + e.size > Self.backlog || came.count >= Self.maxEvents
      if full, !over { came = [] }
      return full
    }
    if full { end(.dropped) } else { tell(e) }
  }

  private func tell(_ e: TerminalEvent) {
    let first = lock.withLock {
      if case .ended = e {} else if over { return false }
      if left { return false }
      came.append(e)
      waiting += e.size
      defer { told = true }
      return !told
    }
    if first { heard(number) }
  }

  fileprivate func next() -> Data? { lock.withLock { out.popFirst() } }
  fileprivate func sent(_ bytes: Int) { lock.withLock { unsent -= bytes } }
}

/// The frames of an open stream. NIOWebSocket does the framing.
final class TerminalHandler: ChannelInboundHandler {
  typealias InboundIn = WebSocketFrame
  typealias OutboundOut = WebSocketFrame

  private let terminal: Terminal
  private var context: ChannelHandlerContext?
  private var ponged = NIODeadline.now()
  private var pings: RepeatedTask?

  init(_ terminal: Terminal) { self.terminal = terminal }

  func handlerAdded(context: ChannelHandlerContext) {
    self.context = context
    let me = NIOLoopBound(self, eventLoop: context.eventLoop)
    guard terminal.opened(me) else { return context.channel.hangUp() }
    let every = TimeAmount.milliseconds(Int64(terminal.limits.ping * 1000))
    pings = context.eventLoop.scheduleRepeatedTask(initialDelay: every, delay: every) { _ in me.value.ping() }
  }

  func handlerRemoved(context: ChannelHandlerContext) {
    pings?.cancel()
    self.context = nil
    terminal.end(.dropped)
  }

  func channelRead(context: ChannelHandlerContext, data: NIOAny) {
    let frame = unwrapInboundIn(data)
    var bytes = frame.unmaskedData
    switch frame.opcode {
    // The desktop sends no fragments. Half a message must not pass for a whole one.
    case .binary where frame.fin: terminal.say(.output(Data(bytes.readableBytesView)))
    case .text where frame.fin: terminal.say(.control(String(decoding: bytes.readableBytesView, as: UTF8.self)))
    case .ping: send(context, .pong, bytes)
    case .pong: ponged = .now()
    case .connectionClose:
      let code = bytes.readInteger(as: UInt16.self).map(Int.init) ?? 1005 // RFC 6455: none was given
      terminal.end(.closed(code: code, reason: String(decoding: bytes.readableBytesView, as: UTF8.self)))
    default: terminal.end(.dropped)
    }
  }

  func channelWritabilityChanged(context: ChannelHandlerContext) {
    pump()
    context.fireChannelWritabilityChanged()
  }

  func channelInactive(context: ChannelHandlerContext) {
    terminal.end(.dropped)
    context.fireChannelInactive()
  }

  func errorCaught(context: ChannelHandlerContext, error: Error) { terminal.end(.dropped) }

  /// As much as the connection takes now. The rest waits in the terminal, where close() drops it.
  func pump() {
    guard let context else { return }
    let terminal = terminal
    while context.channel.isWritable, let message = terminal.next() {
      let done = context.eventLoop.makePromise(of: Void.self)
      done.futureResult.whenComplete { _ in terminal.sent(message.count) }
      send(context, .binary, ByteBuffer(bytes: message), done) // one message, one masked frame
    }
  }

  func goodbye() {
    guard let context else { return terminal.cut() }
    let terminal = terminal
    // The desktop answers it and closes. Closing first could overtake it. This is for one that
    // doesn't answer, or takes nothing.
    context.eventLoop.scheduleTask(in: .seconds(1)) { terminal.cut() }
    var code = ByteBuffer()
    code.writeInteger(UInt16(1000))
    send(context, .connectionClose, code)
  }

  private func ping() {
    guard let context else { return }
    let sent = NIODeadline.now()
    send(context, .ping, ByteBuffer())
    // From here and not from when it left: a write that is stuck is a dead link too.
    let me = NIOLoopBound(self, eventLoop: context.eventLoop)
    context.eventLoop.scheduleTask(in: .milliseconds(Int64(terminal.limits.pong * 1000))) {
      if me.value.ponged < sent { me.value.terminal.end(.dropped) }
    }
  }

  private func send(_ context: ChannelHandlerContext, _ op: WebSocketOpcode, _ data: ByteBuffer, _ done: EventLoopPromise<Void>? = nil) {
    context.writeAndFlush(wrapOutboundOut(WebSocketFrame(fin: true, opcode: op, maskKey: .random(), data: data)), promise: done)
  }
}
