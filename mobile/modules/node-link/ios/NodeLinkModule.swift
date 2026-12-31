import ExpoModulesCore
import UIKit

/// The bridge to JavaScript (src/adapter.ts). Everything it does is in Core/.
public final class NodeLinkModule: Module {
  public func definition() -> ModuleDefinition {
    // The model ("iPhone"): iOS keeps the name its owner gave it from apps.
    let name = UIDevice.current.model
    let link = NodeLinkClient(vault: KeychainVault(), deviceName: name)

    Name("NodeLink")

    AsyncFunction("self") { () async throws -> [String: String] in
      ["deviceId": try await said { try await link.deviceId() }, "name": name]
    }

    AsyncFunction("list") { () async throws -> [[String: Any]] in
      try await said { try await link.list() }.map(shown)
    }

    AsyncFunction("pair") {
      (transport: String, address: String, port: Int?, code: String) async throws -> [String: Any] in
      shown(try await said { try await link.pair(network: transport, address: address, port: port, code: code) })
    }

    AsyncFunction("move") {
      (id: String, transport: String, address: String, port: Int?) async throws -> [String: Any] in
      shown(try await said { try await link.move(id, network: transport, address: address, port: port) })
    }

    AsyncFunction("request") {
      (id: String, method: String, path: String, body: String?) async throws -> [String: Any] in
      let reply = try await said { try await link.request(id, method: method, path: path, body: body) }
      return ["status": reply.status, "body": String(decoding: reply.body, as: UTF8.self)]
    }

    AsyncFunction("bytes") { (id: String, path: String, maxBytes: Int) async throws -> [String: Any] in
      let r = try await said { try await link.bytes(id, path: path, maxBytes: maxBytes) }
      if r.status != 200 { return ["status": r.status, "body": String(decoding: r.body, as: UTF8.self)] }
      return ["status": 200, "contentType": r.contentType ?? "", "base64": r.body.base64EncodedString()]
    }

    AsyncFunction("upload") { (id: String, path: String, data: Data) async throws -> [String: Any] in
      let reply = try await said { try await link.upload(id, path: path, data: data) }
      return ["status": reply.status, "body": String(decoding: reply.body, as: UTF8.self)]
    }

    // A terminal's stream (src/terminals.ts). These four return at once: the network has threads
    // of its own. "onTerminal" says only that there is something to take.
    Events("onTerminal")

    Function("terminalOpen") { (id: String, path: String) -> Int in
      link.openTerminal(id, path: path) { [weak self] in self?.sendEvent("onTerminal", ["stream": $0]) }
    }

    Function("terminalTake") { (stream: Int) -> [[String: Any]] in link.takeTerminal(stream).map(shown) }

    Function("terminalSend") { (stream: Int, message: Data) -> Bool in link.sendTerminal(stream, message) }

    Function("terminalClose") { (stream: Int) -> Void in link.closeTerminal(stream) }

    OnAppEntersBackground { link.onScreen(false) }

    OnAppEntersForeground { link.onScreen(true) }

    AsyncFunction("disconnect") { (id: String?) async throws -> Void in await link.disconnect(id) }

    AsyncFunction("forget") { (id: String) async throws -> Void in
      try await said { try await link.forget(id) }
    }

    AsyncFunction("forgetAll") { () async throws -> Void in
      try await said { try await link.forgetAll() }
    }

    OnDestroy {
      Task { await link.disconnect() }
    }
  }
}

private func said<T: Sendable>(_ work: @Sendable () async throws -> T) async throws -> T {
  do {
    return try await work()
  } catch let e as NodeLinkError {
    throw Exception(name: "NodeLinkError", description: e.message, code: e.code.rawValue)
  }
}

private func shown(_ e: TerminalEvent) -> [String: Any] {
  switch e {
  case .opened: return ["kind": "opened"]
  case .output(let bytes): return ["kind": "output", "bytes": bytes]
  case .control(let text): return ["kind": "control", "text": text]
  case .ended(.closed(let code, let reason)): return ["kind": "closed", "code": code, "reason": reason]
  case .ended(.refused(let r)): return ["kind": "refused", "status": r.status, "body": String(decoding: r.body, as: UTF8.self)]
  case .ended(.failed(let e)): return ["kind": "failed", "code": e.code.rawValue, "message": e.message]
  case .ended(.dropped): return ["kind": "dropped"]
  }
}

private func shown(_ n: PairedNode) -> [String: Any] {
  let endpoint: [String: Any] = ["transport": n.transport, "host": n.host, "port": n.port]
  return ["id": n.id, "name": n.name, "endpoint": endpoint]
}
