// swift-tools-version:5.9
// Builds and checks Core/ alone, on a Mac or on Linux (checks/run.sh ios). The app builds the
// same files through NodeLink.podspec, together with the Expo module and the Keychain.
import PackageDescription

let package = Package(
  name: "NodeLinkCore",
  platforms: [.iOS("16.4"), .macOS(.v13)],
  dependencies: [
    .package(url: "https://github.com/apple/swift-nio.git", from: "2.106.1"),
    .package(url: "https://github.com/apple/swift-nio-ssl.git", from: "2.39.1"),
    // The same API as CryptoKit, where there is no CryptoKit.
    .package(url: "https://github.com/apple/swift-crypto.git", "3.0.0"..<"6.0.0")
  ],
  targets: [
    .target(
      name: "NodeLinkCore",
      dependencies: [
        .product(name: "NIOCore", package: "swift-nio"),
        .product(name: "NIOPosix", package: "swift-nio"),
        .product(name: "NIOHTTP1", package: "swift-nio"),
        .product(name: "NIOTLS", package: "swift-nio"),
        .product(name: "NIOWebSocket", package: "swift-nio"),
        .product(name: "NIOSSL", package: "swift-nio-ssl"),
        .product(name: "Crypto", package: "swift-crypto", condition: .when(platforms: [.linux]))
      ],
      path: "Core"
    ),
    .testTarget(name: "NodeLinkCoreTests", dependencies: ["NodeLinkCore"], path: "Tests/NodeLinkCoreTests")
  ]
)
