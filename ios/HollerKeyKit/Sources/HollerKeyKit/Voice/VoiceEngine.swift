import Foundation
import Observation

/// Where the app stands in a room's voice.
public enum VoicePhase: Sendable, Hashable {
    case out
    /// A join is under way: the join keys are disabled until it ends (P4.3a).
    case joining
    case inVoice
}

/// What the room screen asks of the room's voice (P4.3a). The real one is `NativeVoice`
/// (P5.3): the native transport, SFrame under the MLS group's keys, and the one owner of
/// the audio session. `NoVoice` says in words that voice is not in a build, and a debug
/// build's `SilentVoice` joins and sends nothing, so the floor and the screen can be tried
/// against a real server without audio.
///
/// Every failure is said in `failure`, in words for the person, never only logged
/// (a spinner once hid a voice bridge's errors).
@MainActor
public protocol VoiceEngine: AnyObject {
    var phase: VoicePhase { get }
    /// What went wrong, in words, until the next join.
    var failure: String? { get }
    /// In voice without a microphone.
    var listening: Bool { get }
    var deafened: Bool { get }
    /// A Call's or a Meeting's own mute; a Walkie-Talkie channel has the talk key instead.
    var muted: Bool { get }
    /// The microphone's level, 0 to 12, for the meter.
    var level: Int { get }
    /// The room's 4-word safety code in this epoch (P4.3a), empty until worked out.
    var code: [String] { get }
    /// The group holds someone the room does not: the app's microphone is held, and the
    /// screen says so (the stranger alert).
    var strangers: Bool { get }
    /// Joins the room's voice, with the microphone or listening only.
    func join(room: String, microphone: Bool) async
    func leave()
    /// The talk key's word: the microphone's audio is sent only while this is on.
    func setSending(_ on: Bool)
    func setDeafened(_ on: Bool)
    func setMuted(_ on: Bool)
    /// Moves between talking and listening only, in voice.
    func setListening(_ on: Bool)
    /// Sets an optional spoken passphrase used to derive the room's External PSK when no `#k=`
    /// link fragment is present (`P5B.2`, never sent to any server).
    func setPassphrase(_ phrase: String?)
    /// Informs the voice engine of the room's mode (Walkie-Talkie vs Call/Meeting, P5.4).
    func setMode(_ mode: RoomMode)
    /// The room's members changed (the room server's list): the group's leaves are
    /// checked against them, and a stranger stops the app sending.
    func members(_ members: [LeafIdentity])
    /// Who this device hears, for the checks (`ios/voice-crossplay.sh`, P5.6a): each stream
    /// as `member:frames:refused`, frames being those opened and played; empty out of voice.
    var heardSummary: String { get }
    /// The room member numbers of everyone else heard speaking just now, from what this
    /// device decrypts (the strip's speaking rings, P4.3b).
    var speaking: Set<Int> { get }
    /// The telemetry drawer's figures (P4.3b); nil out of voice.
    var telemetry: VoiceTelemetry? { get }
}

public extension VoiceEngine {
    func setPassphrase(_ phrase: String?) {}
    func setMode(_ mode: RoomMode) {}
    func members(_ members: [LeafIdentity]) {}
    var code: [String] { [] }
    var strangers: Bool { false }
    var heardSummary: String { "" }
    var speaking: Set<Int> { [] }
    var telemetry: VoiceTelemetry? { nil }
}

/// The voice of a build without the native engine (until `P5.3`): joining fails, in words.
@MainActor
@Observable
public final class NoVoice: VoiceEngine {
    public static let notYet = "Voice is not in this build of the app yet. The room works; to talk, open the link on hollerkey.com."

    public private(set) var phase = VoicePhase.out
    public private(set) var failure: String?
    public let listening = false
    public let deafened = false
    public let muted = false
    public let level = 0

    public init() {}

    public func join(room: String, microphone: Bool) async { failure = Self.notYet }
    public func leave() { phase = .out }
    public func setSending(_ on: Bool) {}
    public func setDeafened(_ on: Bool) {}
    public func setMuted(_ on: Bool) {}
    public func setListening(_ on: Bool) {}
}

#if DEBUG
    /// A debug build's stand-in voice (`HOLLERKEY_VOICE=silent`): it joins at once and sends
    /// nothing, so UI tests and checks by hand can work the floor, the key and the screen
    /// against a real server before the native engine (`P5.3`). `sending` shows what the
    /// talk key asked for.
    @MainActor
    @Observable
    public final class SilentVoice: VoiceEngine {
        public private(set) var phase = VoicePhase.out
        public private(set) var failure: String?
        public private(set) var listening = false
        public private(set) var deafened = false
        public private(set) var muted = false
        public private(set) var sending = false
        public var level: Int { sending ? 6 : 0 }

        public init() {}

        public func join(room: String, microphone: Bool) async {
            failure = nil
            phase = .joining
            // A moment, as a real join takes, so the disabled join keys can be seen.
            try? await Task.sleep(for: .milliseconds(300))
            listening = !microphone
            phase = .inVoice
        }

        public func leave() {
            phase = .out
            sending = false
        }

        public func setSending(_ on: Bool) { sending = on && phase == .inVoice && !listening }
        public func setDeafened(_ on: Bool) { deafened = on }
        public func setMuted(_ on: Bool) { muted = on }
        public func setListening(_ on: Bool) {
            listening = on
            if on { sending = false }
        }
    }
#endif
