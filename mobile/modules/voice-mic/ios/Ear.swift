import AVFoundation

/// The open microphone: PCM16 mono at 16 kHz, and the one word that it was taken away. What it heard
/// waits here for `take`, so nothing is lost while JavaScript is busy.
///
/// shortcut: the iPhone's own microphone, or a wired headset's, which iOS picks by itself. A Bluetooth
/// headset's needs the call profile, which spoils what plays on it. Add `.allowBluetoothHFP` when
/// somebody asks to dictate through one.
final class Ear {
  let id: Int
  private let heard: () -> Void
  private let engine = AVAudioEngine()
  private let lock = NSLock()
  private var waiting: [[String: Any]] = []
  private var over = false
  private var watching: [NSObjectProtocol] = []
  /// A new headset stops the engine. It starts again, on the thread that the system's notices come on.
  private let notices = OperationQueue()

  private struct Unusable: Error {}
  private static let shape = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16_000, channels: 1, interleaved: true)!

  init(id: Int, heard: @escaping () -> Void) throws {
    self.id = id
    self.heard = heard
    notices.maxConcurrentOperationCount = 1
    let session = AVAudioSession.sharedInstance()
    try session.setCategory(.record, mode: .default)
    try session.setActive(true)
    do {
      try start()
    } catch {
      try? session.setActive(false, options: .notifyOthersOnDeactivation)
      throw error
    }
    watch()
  }

  private func start() throws {
    let input = engine.inputNode, from = input.outputFormat(forBus: 0)
    guard from.sampleRate > 0, from.channelCount > 0, let converter = AVAudioConverter(from: from, to: Self.shape) else { throw Unusable() }
    input.removeTap(onBus: 0)
    input.installTap(onBus: 0, bufferSize: AVAudioFrameCount(from.sampleRate / 10), format: from) { [weak self] buffer, _ in
      self?.take(buffer, by: converter)
    }
    engine.prepare()
    try engine.start()
  }

  private func take(_ buffer: AVAudioPCMBuffer, by converter: AVAudioConverter) {
    let room = AVAudioFrameCount(Double(buffer.frameLength) * Self.shape.sampleRate / buffer.format.sampleRate) + 32
    guard let out = AVAudioPCMBuffer(pcmFormat: Self.shape, frameCapacity: room) else { return }
    var given = false
    var failed: NSError?
    // "No data now" and not "the end", so what the converter still holds starts the next piece.
    converter.convert(to: out, error: &failed) { _, status in
      status.pointee = given ? .noDataNow : .haveData
      defer { given = true }
      return given ? nil : buffer
    }
    guard failed == nil, out.frameLength > 0, let samples = out.int16ChannelData else { return }
    say(["kind": "sound", "bytes": Data(bytes: samples[0], count: Int(out.frameLength) * 2)])
  }

  private func watch() {
    let center = NotificationCenter.default, session = AVAudioSession.sharedInstance()
    func on(_ name: Notification.Name, of object: Any?, _ work: @escaping (Notification) -> Void) {
      watching.append(center.addObserver(forName: name, object: object, queue: notices, using: work))
    }
    // A call, Siri or an alarm. It isn't taken up again by itself: nobody would know that it is.
    on(AVAudioSession.interruptionNotification, of: session) { [weak self] note in
      let kind = (note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt).flatMap(AVAudioSession.InterruptionType.init)
      if kind == .began { self?.gone("taken") }
    }
    on(AVAudioSession.mediaServicesWereResetNotification, of: session) { [weak self] _ in self?.gone("broken") }
    // Another microphone, so another shape of sound.
    on(.AVAudioEngineConfigurationChange, of: engine) { [weak self] _ in
      guard let self, !self.isOver else { return }
      do { try self.start() } catch { self.gone("broken") }
    }
  }

  private var isOver: Bool {
    lock.lock()
    defer { lock.unlock() }
    return over
  }

  /// `why`: Gone in src/adapter.ts. Once, and nothing after it.
  private func gone(_ why: String) {
    lock.lock()
    let first = !over
    over = true
    if first { waiting.append(["kind": "gone", "why": why]) }
    lock.unlock()
    if first { heard() }
  }

  private func say(_ what: [String: Any]) {
    lock.lock()
    let open = !over
    if open { waiting.append(what) }
    lock.unlock()
    if open { heard() }
  }

  func take() -> [[String: Any]] {
    lock.lock()
    defer { lock.unlock() }
    let all = waiting
    waiting = []
    return all
  }

  func close() {
    lock.lock()
    over = true
    waiting = []
    lock.unlock()
    watching.forEach(NotificationCenter.default.removeObserver)
    watching = []
    notices.waitUntilAllOperationsAreFinished()
    engine.inputNode.removeTap(onBus: 0)
    engine.stop()
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }
}
