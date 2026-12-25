import Foundation
import Security

/// The pairings as one Keychain item: readable only while this phone is unlocked, never synced,
/// and never restored to another phone.
struct KeychainVault: Vault {
  private static let query: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: "mystical.node-link",
    kSecAttrAccount as String: "pairings.v1",
    kSecAttrSynchronizable as String: false
  ]

  func load() throws -> Data? {
    try Self.clearAfterReinstall()
    var query = Self.query
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    var found: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &found)
    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess, let data = found as? Data else { throw Self.failed(status) }
    return data
  }

  func save(_ data: Data) throws {
    let new: [String: Any] = [
      kSecValueData as String: data,
      kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    ]
    var status = SecItemUpdate(Self.query as CFDictionary, new as CFDictionary)
    if status == errSecItemNotFound {
      status = SecItemAdd(Self.query.merging(new) { $1 } as CFDictionary, nil)
    }
    if status != errSecSuccess { throw Self.failed(status) }
  }

  func erase() throws {
    let status = SecItemDelete(Self.query as CFDictionary)
    if status != errSecSuccess, status != errSecItemNotFound { throw Self.failed(status) }
  }

  /// A Keychain item outlives its app. A file doesn't, so the first start of an install erases
  /// what an earlier one left. A file and not UserDefaults: those read as empty while the phone
  /// is locked, which would erase pairings that are still in use.
  private static func clearAfterReinstall() throws {
    do {
      let folder = try FileManager.default.url(
        for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true
      )
      var mark = folder.appendingPathComponent("node-link.installed")
      if FileManager.default.fileExists(atPath: mark.path) { return }
      try KeychainVault().erase()
      try Data().write(to: mark, options: .noFileProtection)
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      try mark.setResourceValues(values)
    } catch let e as NodeLinkError {
      throw e
    } catch {
      throw NodeLinkError(.storage, "This phone's storage failed.")
    }
  }

  private static func failed(_ status: OSStatus) -> NodeLinkError {
    NodeLinkError(.storage, "This phone's Keychain failed (\(status)).")
  }
}
