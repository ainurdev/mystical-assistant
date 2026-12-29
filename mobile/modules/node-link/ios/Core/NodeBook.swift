import Foundation

/// Where the pairings are kept: one sealed item, replaced whole. KeychainVault on a phone.
protocol Vault: Sendable {
  func load() throws -> Data?
  func save(_ data: Data) throws
  func erase() throws
}

/// A paired desktop, secret included. It never leaves native code: JavaScript gets `PairedNode`.
struct NodeRecord: Codable, Sendable {
  let id: String
  var name: String
  var endpoint: Endpoint
  let fingerprint: String
  let secret: String
  let pairedAt: Date

  var shown: PairedNode {
    PairedNode(id: id, name: name, transport: endpoint.network.rawValue, host: endpoint.host, port: endpoint.port)
  }
}

/// PairedNode of shared/node/link.ts. The module nests the last three as `endpoint`.
struct PairedNode: Equatable, Sendable {
  let id, name, transport, host: String
  let port: Int
}

/// This phone's own id and the desktops it is paired with. Saved before it counts.
/// Only NodeLinkClient, an actor, uses one.
struct NodeBook {
  private struct Pages: Codable {
    var v = 1
    let deviceId: String
    var nodes: [NodeRecord] = []
  }

  private let vault: Vault
  private var loaded: Pages?

  init(vault: Vault) { self.vault = vault }

  mutating func deviceId() throws -> String { try read().deviceId }
  mutating func all() throws -> [NodeRecord] { try read().nodes }
  mutating func find(_ id: String) throws -> NodeRecord? { try read().nodes.first { $0.id == id } }

  mutating func put(_ record: NodeRecord) throws {
    var pages = try read()
    if let i = pages.nodes.firstIndex(where: { $0.id == record.id }) { pages.nodes[i] = record } else { pages.nodes.append(record) }
    try write(pages)
  }

  mutating func remove(_ id: String) throws {
    var pages = try read()
    pages.nodes.removeAll { $0.id == id }
    try write(pages)
  }

  mutating func erase() throws {
    try vault.erase()
    loaded = nil
  }

  private mutating func read() throws -> Pages {
    if let loaded { return loaded }
    // What can't be read is an error and never an empty list: saving over it would lose every pairing.
    guard let data = try vault.load() else {
      let new = Pages(deviceId: NodeProtocol.nonce(16))
      try write(new)
      return new
    }
    guard let pages = try? JSONDecoder().decode(Pages.self, from: data) else {
      throw NodeLinkError(.storage, "The saved pairings can't be read.")
    }
    loaded = pages
    return pages
  }

  private mutating func write(_ pages: Pages) throws {
    guard let data = try? JSONEncoder().encode(pages) else {
      throw NodeLinkError(.storage, "The pairings can't be written.")
    }
    try vault.save(data)
    loaded = pages
  }
}
