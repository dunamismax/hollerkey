// swift-tools-version: 6.2
// HollerKeyKit: everything of the iPhone and iPad app that is not a screen
// (docs/ios.md). `swift test` runs it on a Mac without a simulator. Swift 6.2
// is the oldest toolchain it must build with, Xcode 26's, which CI's runner has.
// No third-party dependency. HollerKeyMLS (ios/mls/swift: the MLS member and
// the media transport, in Rust) since the app does voice natively (P5.3); its
// XCFramework is built by ios/mls/build-apple.sh, which ios/test.sh runs when
// it is missing or older than the crate.

import PackageDescription

let package = Package(
    name: "HollerKeyKit",
    platforms: [.iOS(.v26), .macOS(.v26)],
    products: [
        .library(name: "HollerKeyKit", targets: ["HollerKeyKit"])
    ],
    dependencies: [
        .package(path: "../mls/swift")
    ],
    targets: [
        .target(name: "HollerKeyKit", dependencies: [.product(name: "HollerKeyMLS", package: "swift")]),
        .testTarget(name: "HollerKeyKitTests", dependencies: ["HollerKeyKit"]),
        // The app's voice on this Mac for web/voice/check/native.check.ts (P5.3).
        .executableTarget(
            name: "hollerkey-voice-peer",
            dependencies: ["HollerKeyKit", .product(name: "HollerKeyMLS", package: "swift")], path: "Peer"),
    ],
    swiftLanguageModes: [.v6]
)
