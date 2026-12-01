import Foundation
import Testing
@testable import HollerKeyKit

/// The app says what the site says (P4.1): `RoomWords` against display.json, which
/// `pnpm ios:fixtures` writes from web/src/lib/room/words.ts.
struct DisplayParityTests {
    struct Display: Decodable {
        struct Action: Decodable {
            let id, label, hint, glyph: String
        }
        struct Mode: Decodable {
            let mode: RoomMode
            let name: String
        }
        struct Kind: Decodable {
            let mode: RoomMode
            let direct: Bool
            let kind: String
        }
        struct Keep: Decodable {
            let persistent: Bool
            let name, hint: String
        }
        struct Control: Decodable {
            let control: FloorControl
            let name, hint: String
        }
        let consoleActions: [Action]
        let modes: [Mode]
        let roomKinds: [Kind]
        let keeps: [Keep]
        let controls: [Control]
        struct Names: Decodable { let holder, speaker: String }
        struct Badge: Decodable {
            let state: String?
            let badge: String?
        }
        struct Count: Decodable {
            let count, capacity: Int
            let text: String
        }
        let calloutFlags: [String]
        let calloutNames: Names
        let callouts: [String]
        let keyFlags: [String]
        let keyLabels: [String]
        let badges: [Badge]
        let hereCounts: [Count]
    }

    let display: Display

    init() throws {
        display = try JSONDecoder().decode(
            Display.self, from: Data(contentsOf: fixtures.appending(path: "display.json")))
    }

    @Test func theConsoleKeysMatch() {
        #expect(display.consoleActions.map(\.id) == RoomWords.consoleActions.map(\.id))
        for (theirs, ours) in zip(display.consoleActions, RoomWords.consoleActions) {
            #expect(theirs.label == ours.label)
            #expect(theirs.hint == ours.hint)
            #expect(theirs.glyph == ours.glyph)
            #expect(ArtLibrary.pieces[ours.glyph] != nil, "no art \(ours.glyph)")
        }
    }

    @Test func modesAndRoomKindsMatch() {
        #expect(display.modes.map(\.mode) == RoomMode.known)
        for mode in display.modes { #expect(RoomWords.modeName(mode.mode) == mode.name) }
        for kind in display.roomKinds {
            #expect(RoomWords.roomKind(direct: kind.direct, mode: kind.mode) == kind.kind)
        }
    }

    @Test func roomOptionsMatch() {
        for keep in display.keeps {
            #expect(RoomWords.keepName(persistent: keep.persistent) == keep.name)
            #expect(RoomWords.keepHint(persistent: keep.persistent) == keep.hint)
        }
        #expect(display.controls.map(\.control) == FloorControl.known)
        for control in display.controls {
            #expect(RoomWords.controlName(control.control) == control.name)
            #expect(RoomWords.controlHint(control.control) == control.hint)
        }
    }

    /// A case line's flags, by name, from its bits.
    func flags(_ bits: Substring, _ names: [String]) -> Set<String> {
        Set(zip(bits, names).compactMap { $0.0 == "1" ? $0.1 : nil })
    }

    @Test func everyCalloutMatches() throws {
        #expect(display.callouts.count == 512)
        for line in display.callouts {
            let parts = line.split(separator: " ", maxSplits: 2)
            let on = flags(parts[0], display.calloutFlags)
            var input = RoomWords.CalloutInput()
            input.transmitting = on.contains("transmitting")
            input.busy = on.contains("busy")
            input.joining = on.contains("joining")
            input.walkie = on.contains("walkie")
            input.open = on.contains("open")
            input.inVoice = on.contains("inVoice")
            input.listening = on.contains("listening")
            #expect(on.isSubset(of: ["transmitting", "busy", "joining", "walkie", "open", "inVoice", "listening"]))
            let named = Array(parts[1])
            input.holder = named[0] == "1" ? display.calloutNames.holder : nil
            input.speaker = named[1] == "1" ? display.calloutNames.speaker : nil
            #expect(RoomWords.callout(input) == String(parts[2]), "\(line)")
        }
    }

    @Test func everyKeyLabelMatches() throws {
        #expect(display.keyLabels.count == 2048)
        let known: Set = [
            "inVoice", "joining", "walkie", "listening", "selfMuted", "deafened", "transmitting", "latched", "busy",
            "waiting", "toggle",
        ]
        #expect(Set(display.keyFlags) == known)
        for line in display.keyLabels {
            let parts = line.split(separator: " ", maxSplits: 1)
            let on = flags(parts[0], display.keyFlags)
            var input = RoomWords.KeyInput()
            input.inVoice = on.contains("inVoice")
            input.joining = on.contains("joining")
            input.walkie = on.contains("walkie")
            input.listening = on.contains("listening")
            input.selfMuted = on.contains("selfMuted")
            input.deafened = on.contains("deafened")
            input.transmitting = on.contains("transmitting")
            input.latched = on.contains("latched")
            input.busy = on.contains("busy")
            input.waiting = on.contains("waiting")
            input.toggle = on.contains("toggle")
            let label = RoomWords.keyLabel(input)
            #expect("\(label.top)|\(label.small)" == String(parts[1]), "\(line)")
        }
    }

    @Test func badgesAndCountsMatch() {
        for badge in display.badges {
            let state = badge.state.map { RoomWords.MemberVoiceState(rawValue: $0) }
            #expect(state != .some(nil), "unknown state \(badge.state ?? "")")
            #expect(RoomWords.memberBadge(state ?? nil) == badge.badge)
        }
        for count in display.hereCounts {
            #expect(RoomWords.hereCount(count.count, of: count.capacity) == count.text)
        }
    }
}
