import AVFoundation
import ExpoModulesCore
import UIKit

/// The bridge to JavaScript (src/adapter.ts). One microphone at a time, open only between `open` and `close`.
public final class VoiceMicModule: Module {
  /// Opening and closing take a moment and must not cross.
  private let queue = DispatchQueue(label: "expo.modules.voicemic")
  private var ear: Ear?
  private var last = 0

  /// The words of the end still have to come when a recording is finished off the screen, and iOS stops
  /// an app there as soon as its microphone is closed. This asks for a little longer.
  private func linger() {
    DispatchQueue.main.async {
      let app = UIApplication.shared
      var task = UIBackgroundTaskIdentifier.invalid
      let end = {
        guard task != .invalid else { return }
        app.endBackgroundTask(task)
        task = .invalid
      }
      task = app.beginBackgroundTask(withName: "voice-mic", expirationHandler: end)
      DispatchQueue.main.asyncAfter(deadline: .now() + 20, execute: end)
    }
  }

  public func definition() -> ModuleDefinition {
    Name("VoiceMic")

    // Says only that there is something to take.
    Events("onVoice")

    Function("has") { () -> Bool in true }

    Function("allowed") { () -> Bool in AVAudioSession.sharedInstance().recordPermission == .granted }

    AsyncFunction("ask") { () async -> Bool in
      await withCheckedContinuation { next in
        AVAudioSession.sharedInstance().requestRecordPermission { next.resume(returning: $0) }
      }
    }

    AsyncFunction("open") { () throws -> Int in
      guard AVAudioSession.sharedInstance().recordPermission == .granted else { throw said("denied") }
      self.ear?.close()
      self.last += 1
      let id = self.last
      do {
        self.ear = try Ear(id: id) { [weak self] in self?.sendEvent("onVoice", ["id": id]) }
      } catch {
        self.ear = nil
        throw said("broken")
      }
      return id
    }.runOnQueue(queue)

    Function("take") { (id: Int) -> [[String: Any]] in
      self.queue.sync { self.ear?.id == id ? self.ear?.take() ?? [] : [] }
    }

    // Nothing to do here: an open microphone and the "audio" background mode let it go on, and iOS
    // shows its own orange mark.
    Function("keep") { (_: Int, _: String, _: String, _: String) -> Void in }

    Function("close") { (id: Int) -> Void in
      self.linger()
      self.queue.async {
        guard self.ear?.id == id else { return }
        self.ear?.close()
        self.ear = nil
      }
    }

    // JavaScript's own timers can stop while the app is off the screen.
    AsyncFunction("delay") { (ms: Double) async -> Void in
      try? await Task.sleep(nanoseconds: UInt64(max(0, ms) * 1_000_000))
    }

    OnDestroy {
      self.queue.sync {
        self.ear?.close()
        self.ear = nil
      }
    }
  }
}

/// MicCode in src/adapter.ts.
private func said(_ code: String) -> Exception { Exception(name: "VoiceMicError", description: code, code: code) }
