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
}
