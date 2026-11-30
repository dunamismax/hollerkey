// swift-tools-version: 6.2
// HollerKeyKit: everything of the iPhone and iPad app that is not a screen
// (docs/ios.md). `swift test` runs it on a Mac without a simulator. Swift 6.2
// is the oldest toolchain it must build with, Xcode 26's, which CI's runner has.
// No third-party dependency; HollerKeyMLS (ios/mls) joins when the app does
// voice natively (P5.3).

import PackageDescription

let package = Package(
    name: "HollerKeyKit",
    platforms: [.iOS(.v26), .macOS(.v26)],
    products: [
        .library(name: "HollerKeyKit", targets: ["HollerKeyKit"])
    ],
    targets: [
        .target(name: "HollerKeyKit"),
        .testTarget(name: "HollerKeyKitTests", dependencies: ["HollerKeyKit"]),
    ],
    swiftLanguageModes: [.v6]
)
