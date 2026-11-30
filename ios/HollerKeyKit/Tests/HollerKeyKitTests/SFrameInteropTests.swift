import CryptoKit
import Foundation
import Testing

@testable import HollerKeyKit

/// The app's key store against the page's (P5.2): `sframe.json`, written by
/// `pnpm ios:fixtures` from `sframe.ts` (`web/src/lib/voice/sframe-ios.spec.ts`).
/// What the page seals the app seals byte for byte from the same key, key id and
/// counter, and a listener run through the same script of frames makes the same
/// of every one: opened as the same sender's same bytes, or refused for the same
/// reason. So a frame either side seals, the other opens.
struct SFrameInteropTests {
    struct Fixture: Decodable {
        struct Layout: Decodable { let epochBits, senderBits: Int }
        struct Kid: Decodable { let sender: Int; let epoch, kid: String }
        struct Sent: Decodable {
            struct Frame: Decodable { let ctr: Int; let pt, ct: String }
            let epoch: String
            let sender: Int
            let frames: [Frame]
        }
        struct Step: Decodable {
            struct Result: Decodable { let pt: String?; let sender: Int?; let epoch: String?; let refusal: String? }
            let op: String
            let epoch: String?
            let sender: Int?
            let held: Bool?
            let pt: String?
            let ct: String?
            let frame: String?
            let from: Int?
            let result: Result?
        }
        let layout: Layout
        let replayWindow: Int
        let baseKeys: [String: String]
        let kids: [Kid]
        let sent: [Sent]
        let script: [Step]
    }

    static let fixture: Fixture = try! JSONDecoder().decode(
        Fixture.self, from: Data(contentsOf: fixtures.appending(path: "sframe.json")))

    func baseKey(_ epoch: String) -> SymmetricKey { SymmetricKey(data: unhex(Self.fixture.baseKeys[epoch]!)) }

    @Test func theLayoutIsThePagesLayout() {
        #expect(Self.fixture.layout.epochBits == SFrame.epochBits)
        #expect(Self.fixture.layout.senderBits == SFrame.senderBits)
        #expect(Self.fixture.replayWindow == SFrameKeyStore.replayWindow)
        for one in Self.fixture.kids {
            #expect(String(SFrame.kid(sender: one.sender, epoch: UInt64(one.epoch)!), radix: 16) == one.kid)
        }
    }

    /// Sealed by the app, frame for frame what the page sealed: the counters run
    /// from 0 one at a time, through a header's one-byte counters to two-byte ones.
    @Test func theAppSealsWhatThePageSeals() throws {
        for sent in Self.fixture.sent {
            let epoch = UInt64(sent.epoch)!
            let store = SFrameKeyStore()
            try store.add(epoch: epoch, baseKey: baseKey(sent.epoch))
            try store.send(as: sent.sender, epoch: epoch)
            let last = sent.frames.map(\.ctr).max()!
            var kept = sent.frames.makeIterator()
            var next = kept.next()
            for n in 0...last {
                let frame = Self.plaintext(n)
                let sealed = try #require(store.seal(frame))
                if let want = next, want.ctr == n {
                    #expect(hex(frame) == want.pt)
                    #expect(hex(sealed) == want.ct, "sender \(sent.sender) epoch \(epoch) counter \(n)")
                    next = kept.next()
                }
            }
            // And a listener opens the page's frames as that sender's.
            let listener = SFrameKeyStore()
            try listener.add(epoch: epoch, baseKey: baseKey(sent.epoch))
            for frame in sent.frames {
                #expect(listener.open(unhex(frame.ct), from: sent.sender)
                    == .opened(data: unhex(frame.pt), sender: sent.sender, epoch: epoch))
            }
        }
    }

    /// The page's n-th frame (`plaintext` in sframe-ios.spec.ts).
    static func plaintext(_ n: Int) -> [UInt8] {
        let length = [0, 1, 3, 20, 161, 320][n % 6]
        return (0..<length).map { UInt8((n * 31 + $0 * 7) & 0xff) }
    }

    /// The page's listener script, step for step.
    @Test func aListenerMakesOfEveryFrameWhatThePageMakes() throws {
        let listener = SFrameKeyStore()
        var opens = 0
        for (n, step) in Self.fixture.script.enumerated() {
            switch step.op {
            case "add": try listener.add(epoch: UInt64(step.epoch!)!, baseKey: baseKey(step.epoch!))
            case "sendAs": try listener.send(as: step.sender!, epoch: UInt64(step.epoch!)!)
            case "retire": listener.retire(epoch: UInt64(step.epoch!)!)
            case "hold": listener.hold(step.held!)
            case "seal":
                let sealed = listener.seal(unhex(step.pt!))
                #expect(sealed.map(hex) == step.ct, "step \(n)")
            case "open":
                opens += 1
                let got = listener.open(unhex(step.frame!), from: step.from)
                let result = step.result!
                if let refusal = result.refusal {
                    #expect(got == .refused(SFrameRefusal(rawValue: refusal)!), "step \(n)")
                } else {
                    #expect(got == .opened(data: unhex(result.pt!), sender: result.sender!, epoch: UInt64(result.epoch!)!),
                        "step \(n)")
                }
            default: Issue.record("unknown step \(step.op)")
            }
        }
        #expect(opens == 30)
        let refusals = Set(Self.fixture.script.compactMap { $0.result?.refusal })
        #expect(refusals == Set(SFrameRefusal.allCases.map(\.rawValue)), "the script covers every refusal")
    }
}
