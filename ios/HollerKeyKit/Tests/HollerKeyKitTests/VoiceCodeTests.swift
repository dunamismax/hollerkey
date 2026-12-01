import Foundation
import Testing

@testable import HollerKeyKit

/// The safety code (P4.3a) word for word as the page makes it: `voice-code.json`, written by
/// `pnpm ios:fixtures` from voice-code.ts.
struct VoiceCodeTests {
    struct Fixture: Decodable {
        struct Case: Decodable {
            let authenticator: String
            let code: [String]
        }

        let words: Int
        let rounds: Int
        let iterations: Int
        let cases: [Case]
    }

    static func bytes(_ hex: String) -> [UInt8] {
        var bytes: [UInt8] = []
        var at = hex.startIndex
        while at < hex.endIndex {
            let next = hex.index(at, offsetBy: 2)
            bytes.append(UInt8(hex[at..<next], radix: 16)!)
            at = next
        }
        return bytes
    }

    @Test func matchesThePagesCodes() async throws {
        let fixture = try JSONDecoder().decode(
            Fixture.self, from: Data(contentsOf: fixtures.appending(path: "voice-code.json")))
        #expect(fixture.words == VoiceCode.words)
        #expect(fixture.rounds == VoiceCode.rounds)
        #expect(fixture.iterations == VoiceCode.iterationsARound)
        #expect(fixture.cases.count >= 8)
        for one in fixture.cases {
            let code = await VoiceCode.code(for: Self.bytes(one.authenticator))
            #expect(code == one.code, "authenticator \(one.authenticator)")
        }
    }

    @Test func theListIsBIP39s() {
        #expect(VoiceWords.all.count == 2048)
        #expect(VoiceWords.all.first == "abandon")
        #expect(VoiceWords.all.last == "zoo")
        #expect(Set(VoiceWords.all).count == 2048)
    }
}
