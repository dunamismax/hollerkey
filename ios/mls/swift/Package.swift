// swift-tools-version: 6.2
// HollerKeyMLS: the app's member of a room's voice MLS group (P5.1), mls-rs,
// and its media transport (P5.3), str0m, through the C interface of ../src/ffi.rs. ../build-apple.sh builds the
// XCFramework it links into Frameworks/ (ignored by Git); HollerKeyKit takes it
// as a dependency once the app does voice natively (P5.3).

import PackageDescription

let package = Package(
    name: "HollerKeyMLS",
    platforms: [.iOS(.v26), .macOS(.v26)],
    products: [
        .library(name: "HollerKeyMLS", targets: ["HollerKeyMLS"])
    ],
    targets: [
        .binaryTarget(name: "HollerKeyMLSCore", path: "Frameworks/HollerKeyMLS.xcframework"),
        .target(name: "HollerKeyMLS", dependencies: ["HollerKeyMLSCore"]),
        .testTarget(name: "HollerKeyMLSTests", dependencies: ["HollerKeyMLS"]),
    ],
    swiftLanguageModes: [.v6]
)
