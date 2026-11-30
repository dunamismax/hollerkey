import Foundation

/// What the console and the room screen say (web/src/lib/room/words.ts, P4.1): the app
/// says the same as the site, word for word. `DisplayParityTests` checks every value
/// here against display.json, which `pnpm ios:fixtures` writes from the TypeScript.
public enum RoomWords {
    /// A key of the console: what it makes, its label, its line of hint and its glyph.
    public struct ConsoleAction: Sendable, Hashable, Identifiable {
        public let id: String
        public let label: String
        public let hint: String
        /// A piece of `ArtLibrary`.
        public let glyph: String
    }

    /// The console's keys, in order.
    public static let consoleActions: [ConsoleAction] = [
        ConsoleAction(
            id: "walkie_talkie", label: "New Walkie-Talkie", hint: "Push to talk, one speaker at a time",
            glyph: "radio"),
        ConsoleAction(id: "line", label: "Drop a Line", hint: "A 1-on-1 call with a one-time link", glyph: "line"),
        ConsoleAction(id: "call", label: "Start Group Call", hint: "Everyone talks at once, up to 50", glyph: "call"),
        ConsoleAction(id: "meeting", label: "Start Group Meeting", hint: "Raise a hand to speak", glyph: "meeting"),
    ]

    /// A mode as a room's tag names it.
    public static func modeName(_ mode: RoomMode) -> String {
        switch mode {
        case .walkieTalkie: "Walkie-Talkie"
        case .call: "Group Call"
        case .meeting: "Group Meeting"
        default: mode.rawValue
        }
    }

    /// A room's tag: a Drop a Line call, or its mode.
    public static func roomKind(direct: Bool, mode: RoomMode) -> String {
        direct ? "Drop a Line" : modeName(mode)
    }

    public static func roomKind(_ room: RoomState) -> String {
        roomKind(direct: room.direct, mode: room.mode)
    }

    /// How long a room is kept, as the console's choice names it, and what it means.
    public static func keepName(persistent: Bool) -> String {
        persistent ? "Persistent" : "Ephemeral"
    }

    public static func keepHint(persistent: Bool) -> String {
        persistent
            ? "A Persistent Channel is kept, with a link that keeps working, until nobody joins it for 30 days."
            : "An ephemeral room is never written down, and is gone the moment it empties."
    }

    /// How a Walkie-Talkie channel shares the air, and what it means.
    public static func controlName(_ control: FloorControl) -> String {
        switch control {
        case .single: "Floor control"
        case .open: "Open PTT"
        default: control.rawValue
        }
    }

    public static func controlHint(_ control: FloorControl) -> String {
        control == .single
            ? "One speaker at a time, for up to 60 seconds; others hear a busy tone."
            : "Anyone keys up at any time."
    }
}
