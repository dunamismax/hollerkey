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

    // MARK: - The Walkie-Talkie screen (P3.2, P4.3a)

    /// What stands when the status line is written (words.ts's `CalloutInput`).
    public struct CalloutInput: Sendable, Hashable {
        public var transmitting = false
        public var busy = false
        /// The callsign of whoever holds the floor, or nil.
        public var holder: String?
        /// Whoever is heard: the floor's holder, or someone speaking in a call.
        public var speaker: String?
        public var joining = false
        public var walkie = false
        /// The channel is Open PTT.
        public var open = false
        public var inVoice = false
        public var listening = false

        public init() {}
    }

    /// The status line of the room screen.
    public static func callout(_ s: CalloutInput) -> String {
        if s.transmitting { return "You are on the air." }
        if s.busy { return s.holder.map { "Busy: \($0) has the floor." } ?? "Busy." }
        if let speaker = s.speaker { return "\(speaker) is on the air." }
        if s.joining { return "Tuning in to voice…" }
        if s.walkie && s.open { return "Open PTT: anyone keys up." }
        if s.walkie { return "Channel clear." }
        if !s.inVoice { return "Not in voice yet." }
        return s.listening ? "Listening only." : "In the call."
    }

    /// What stands when the talk key is labelled (words.ts's `KeyInput`).
    public struct KeyInput: Sendable, Hashable {
        public var inVoice = false
        public var joining = false
        public var walkie = false
        public var listening = false
        public var selfMuted = false
        public var deafened = false
        public var transmitting = false
        public var latched = false
        public var busy = false
        /// The key is down and the floor not answered yet.
        public var waiting = false
        /// The key is tapped on and off instead of held.
        public var toggle = false

        public init() {}
    }

    /// The talk key's word on top and smaller line under it.
    public struct KeyLabel: Sendable, Hashable {
        public let top: String
        public let small: String
    }

    public static func keyLabel(_ s: KeyInput) -> KeyLabel {
        if !s.inVoice { return KeyLabel(top: "Join", small: s.joining ? "Joining…" : "Voice") }
        if !s.walkie {
            if s.listening { return KeyLabel(top: "Listen", small: "Only") }
            return s.selfMuted
                ? KeyLabel(top: "Muted", small: "Tap to talk") : KeyLabel(top: "Live", small: "Tap to mute")
        }
        if s.listening { return KeyLabel(top: "Listen", small: "Only") }
        if s.deafened { return KeyLabel(top: "Deaf", small: "Hear to talk") }
        if s.transmitting { return KeyLabel(top: "TX", small: s.latched ? "Latched · tap" : "On the air") }
        if s.busy { return KeyLabel(top: "Busy", small: "In use") }
        if s.waiting { return KeyLabel(top: "Key", small: "Asking…") }
        return KeyLabel(top: "Key", small: s.toggle ? "Tap to talk" : "Hold to talk")
    }

    /// How a member stands in voice (words.ts's `MemberVoiceState`).
    public enum MemberVoiceState: String, Sendable, Hashable, CaseIterable {
        case talking, muted, deafened, listening, out
    }

    /// The member strip's badge; none while talking or with no voice state.
    public static func memberBadge(_ state: MemberVoiceState?) -> String? {
        switch state {
        case .deafened: "Deafened"
        case .muted: "Muted"
        case .listening: "Listen only"
        case .out: "Not in voice"
        case .talking, nil: nil
        }
    }

    /// The member strip's heading.
    public static func hereCount(_ count: Int, of capacity: Int) -> String { "\(count) of \(capacity) here" }
}
