import ExpoModulesCore
import UIKit

/// The bridge to JavaScript (src/adapter.ts). It reads when asked and at no other time, and writes nothing.
public final class PicturePasteModule: Module {
  public func definition() -> ModuleDefinition {
    Name("PicturePaste")

    // A count of changes. It reads no content and iOS asks nothing for it.
    Function("mark") { () -> Int in UIPasteboard.general.changeCount }

    // iOS asks "Allow Paste?" here, and `itemProviders` waits for the answer. Expo doesn't run this on the main thread.
    AsyncFunction("read") { (maxBytes: Int) async throws -> String? in
      let board = UIPasteboard.general
      let items = board.itemProviders
      guard let picture = items.first(where: isPicture) else {
        if items.isEmpty && board.hasImages { throw said(.denied) }
        return nil
      }
      return try await base64(picture, maxBytes)
    }

    AsyncFunction("take") { (id: Int, maxBytes: Int) async throws -> String in
      guard let picture = Pasted.take(id) else { throw said(.gone) }
      return try await base64(picture, maxBytes)
    }

    View(PicturePasteBox.self) {
      Events("onPicture")
      Prop("on") { (view: PicturePasteBox, on: Bool) in view.on = on }
    }
  }
}

/// PasteCode in src/adapter.ts. The system's own words are left out: they can hold a path.
enum PasteCode: String, Error { case kind, tooBig = "too_big", denied, gone }

private func said(_ code: PasteCode) -> Exception {
  Exception(name: "PicturePasteError", description: code.rawValue, code: code.rawValue)
}

func isPicture(_ item: NSItemProvider) -> Bool { item.hasItemConformingToTypeIdentifier("public.image") }

/// What the app can also show. src/adapter.ts checks the bytes themselves.
private let kinds: Set<String> = ["public.png", "public.jpeg", "com.compuserve.gif", "org.webmproject.webp"]

/// The system lends the picture as a file and removes it when the block ends, so its size is known before a byte is in memory.
private func base64(_ item: NSItemProvider, _ maxBytes: Int) async throws -> String {
  // The other app lists its best one first.
  guard let type = item.registeredTypeIdentifiers.first(where: kinds.contains) else { throw said(.kind) }
  return try await withCheckedThrowingContinuation { next in
    _ = item.loadFileRepresentation(forTypeIdentifier: type) { file, _ in
      do {
        guard let file else { throw PasteCode.gone }
        next.resume(returning: try upTo(maxBytes, file).base64EncodedString())
      } catch {
        next.resume(throwing: said(error as? PasteCode ?? .gone))
      }
    }
  }
}

private func upTo(_ maxBytes: Int, _ file: URL) throws -> Data {
  if let size = try file.resourceValues(forKeys: [.fileSizeKey]).fileSize, size > maxBytes { throw PasteCode.tooBig }
  let handle = try FileHandle(forReadingFrom: file)
  defer { try? handle.close() }
  let data = try handle.read(upToCount: maxBytes + 1) ?? Data()
  if data.count > maxBytes { throw PasteCode.tooBig }
  return data
}
