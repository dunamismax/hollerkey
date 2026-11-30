import Foundation
import Testing

/// The repository's root, from this file's place in it.
let repository = URL(filePath: #filePath)
    .deletingLastPathComponent()  // HollerKeyKitTests
    .deletingLastPathComponent()  // Tests
    .deletingLastPathComponent()  // HollerKeyKit
    .deletingLastPathComponent()  // ios
    .deletingLastPathComponent()

/// HollerKeyKit's fixtures, written by `pnpm ios:fixtures` from the TypeScript.
let fixtures = repository.appending(path: "ios/HollerKeyKit/Fixtures")

/// JSON parsed into Foundation values, so two documents compare by value and never as text.
func parsed(_ data: Data) throws -> NSObject {
    try JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed]) as! NSObject
}
