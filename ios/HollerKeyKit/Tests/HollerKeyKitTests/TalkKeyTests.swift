import Foundation
import Testing

@testable import HollerKeyKit

/// `TalkKey` (P4.3a): every script of `talk-key.json`, which `pnpm ios:fixtures` plays
/// through the page's talk key (talk-key.ts), played through the app's, step by step: the
/// same messages sent, the same sending switched, the same cues and states, in the same
/// order, and the same floor after each step.
@MainActor
struct TalkKeyParityTests {
    struct Fixture: Decodable {
        struct Step: Decodable {
            let `do`: String?
            let hear: JSONValue?
            let did: [String]
            let state: String
            let transmitting: Bool
            let holder: Int?
        }
        struct Script: Decodable { let name: String; let steps: [Step] }
        let room: String
        let ref: String
        let scripts: [Script]
    }

    @Test func everyScriptAsThePagePlaysIt() throws {
        let fixture = try JSONDecoder().decode(
            Fixture.self, from: Data(contentsOf: fixtures.appending(path: "talk-key.json")))
        #expect(fixture.scripts.count >= 15)
        for script in fixture.scripts {
            var did: [String] = []
            let key = TalkKey(
                room: fixture.room, ref: fixture.ref,
                send: { did.append("send \($0.type)") },
                sending: { did.append("sending \($0)") },
                cue: { did.append("cue \($0.rawValue)") },
                onChange: { did.append("state \($0.rawValue)") })
            for (at, step) in script.steps.enumerated() {
                did = []
                switch step.do {
                case "press": key.press()
                case "lift": key.lift()
                case "reset": key.reset()
                default:
                    let message = try JSONDecoder().decode(
                        ServerMessage.self, from: JSONEncoder().encode(try #require(step.hear)))
                    key.heard(message)
                }
                let label = "\(script.name), step \(at + 1)"
                #expect(did == step.did, "\(label)")
                #expect(key.state.rawValue == step.state, "\(label)")
                #expect(key.transmitting == step.transmitting, "\(label)")
                #expect(key.floor?.holder == step.holder, "\(label)")
            }
        }
    }
}
