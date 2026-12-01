import Foundation
import Observation

/// A key of a hardware keyboard the room screen answers (the page's `keydown`).
public enum KeyboardKey: Sendable, Hashable {
    /// Space or V, held to talk.
    case talk
    /// D.
    case deafen
    /// M, in a Call or a Meeting.
    case mute

    /// The key for a key's characters, without modifiers; nil for the rest.
    public init?(_ characters: String) {
        switch characters.lowercased() {
        case " ", "v": self = .talk
        case "d": self = .deafen
        case "m": self = .mute
        default: return nil
        }
    }
}

/// What the room screen makes felt (P4.3a): the app plays each as a Core Haptics pattern.
public enum Feel: Sendable, Hashable {
    /// The key went down and this person is on the air.
    case keyDown
    /// The key came up after a transmission.
    case keyUp
    /// The claim was refused, or the floor taken back.
    case busy
    /// Someone else came on the air.
    case receiveStart
}

/// The room screen's state and its keys (P4.3a): the page's half of `RoomVoice`
/// (web/src/lib/room/voice.svelte.ts) that is not audio. It follows the room connection's
/// messages, works the talk key (`TalkKey`) on the room's floor, and says what the status
/// line, the lamps and the key say, in `RoomWords`' words, which are the page's.
///
/// The key's ways in are the page's: held (`press`, `lift`), slid up to latch (`latch`),
/// tapped on and off in Tap mode (`tap`), and Space or V held on a keyboard (`keyDown`,
/// `keyUp`). Whatever takes the screen away (the app leaving the foreground, the socket
/// dropping) lets go of the key, even a latched one, so the microphone is never left open.
@MainActor
@Observable
public final class RoomScreen {
    public let connection: RoomConnection
    public let voice: any VoiceEngine
    /// The talk key's state, as the page's.
    public private(set) var talk = TalkState.standby
    public private(set) var latched = false
    /// Tap mode: the key is tapped on and off instead of held.
    public var toggle: Bool {
        didSet {
            settings.set(toggle, forKey: Self.toggleKey)
            lift()
        }
    }
    /// Radio cues on or off.
    public var earcons: Bool {
        didSet { settings.set(earcons, forKey: Self.earconsKey) }
    }
    /// When the holder's turn ends, by the device's clock; nil when nobody holds the floor.
    public private(set) var floorEnds: Date?

    @ObservationIgnored private var key: TalkKey?
    @ObservationIgnored private let settings: UserDefaults
    @ObservationIgnored private let cue: @MainActor (Cue) -> Void
    @ObservationIgnored private let feel: @MainActor (Feel) -> Void
    @ObservationIgnored private let clock: @MainActor () -> Date

    static let toggleKey = "hollerkey.talkKey.toggle"
    static let earconsKey = "hollerkey.earcons"

    public init(
        connection: RoomConnection, voice: any VoiceEngine, settings: UserDefaults = .standard,
        cue: @escaping @MainActor (Cue) -> Void = { _ in }, feel: @escaping @MainActor (Feel) -> Void = { _ in },
        clock: @escaping @MainActor () -> Date = { Date() }
    ) {
        self.connection = connection
        self.voice = voice
        self.settings = settings
        self.cue = cue
        self.feel = feel
        self.clock = clock
        toggle = settings.bool(forKey: Self.toggleKey)
        earcons = settings.object(forKey: Self.earconsKey) as? Bool ?? true
        if let room = connection.room { heard(.room(RoomMessage(room: room))) }
        // A call or another app took the audio: the key goes up, and the floor with it.
        (voice as? NativeVoice)?.onInterrupted = { [weak self] in self?.socketLost() }
    }

    // MARK: - What the screen shows

    public var room: RoomState? { connection.room }
    public var walkie: Bool { room?.mode == .walkieTalkie }
    public var inVoice: Bool { voice.phase == .inVoice }
    public var joining: Bool { voice.phase == .joining }
    /// The person may key up: in voice, talking, hearing, in a Walkie-Talkie channel.
    public var canTalk: Bool { inVoice && walkie && !voice.listening && !voice.deafened }

    public var me: RoomMember? {
        guard let ref = connection.guest?.ref else { return nil }
        return room?.members.first { $0.ref == ref }
    }

    /// Whoever holds the floor.
    public var holder: RoomMember? {
        guard let number = room?.floor?.holder else { return nil }
        return room?.members.first { $0.member == number }
    }

    public var transmitting: Bool { talk == .transmitting }
    public var busy: Bool { talk == .busy }
    public var receiving: Bool { !transmitting && holder != nil && holder?.ref != me?.ref }
    public var standby: Bool { inVoice && !transmitting && !receiving && !busy }

    public var callout: String {
        guard room != nil else { return "" }
        var input = RoomWords.CalloutInput()
        input.transmitting = transmitting
        input.busy = busy
        input.holder = holder?.callsign
        input.speaker = holder?.callsign
        input.joining = joining
        input.walkie = walkie
        input.open = room?.floor?.control == .open
        input.inVoice = inVoice
        input.listening = voice.listening
        return RoomWords.callout(input)
    }

    public var keyLabel: RoomWords.KeyLabel {
        var input = RoomWords.KeyInput()
        input.inVoice = inVoice
        input.joining = joining
        input.walkie = walkie
        input.listening = voice.listening
        input.selfMuted = voice.muted
        input.deafened = voice.deafened
        input.transmitting = transmitting
        input.latched = latched
        input.busy = busy
        input.waiting = talk == .waiting
        input.toggle = toggle
        return RoomWords.keyLabel(input)
    }

    /// Seconds left of the holder's turn, rounded up; nil when nobody holds the floor.
    public func secondsLeft(at now: Date) -> Int? {
        guard let floorEnds else { return nil }
        return max(0, Int((floorEnds.timeIntervalSince(now)).rounded(.up)))
    }

    /// How much of the holder's turn is left, 0 to 1, for the ring.
    public func turnLeft(at now: Date) -> Double {
        guard let seconds = secondsLeft(at: now), let floor = room?.floor, floor.control == .single,
            floor.seconds > 0
        else { return 0 }
        return min(1, Double(seconds) / Double(floor.seconds))
    }

    /// A member's voice state, as the strip's badge says it; nil while this app is out of voice.
    public func voiceState(of member: RoomMember) -> RoomWords.MemberVoiceState? {
        guard inVoice else { return nil }
        if member.ref == me?.ref {
            return voice.deafened
                ? .deafened : voice.listening ? .listening : !walkie && voice.muted ? .muted : .talking
        }
        // Who else is in voice comes with the native engine's member list (P5.3).
        return nil
    }

    // MARK: - Voice

    /// Joins the room's voice; the join keys stay disabled while it is under way.
    public func joinVoice(microphone: Bool) async {
        guard let room, voice.phase == .out else { return }
        await voice.join(room: room.id, microphone: microphone)
    }

    public func leaveVoice() {
        lift()
        voice.leave()
    }

    public func toggleDeafen() {
        guard inVoice else { return }
        voice.setDeafened(!voice.deafened)
        if voice.deafened { lift() }
    }

    /// A Call's or a Meeting's key: mutes and unmutes the microphone.
    public func toggleMute() {
        guard inVoice, !walkie, !voice.listening else { return }
        voice.setMuted(!voice.muted)
    }

    public func toggleListening() {
        guard inVoice else { return }
        voice.setListening(!voice.listening)
        if voice.listening { lift() }
    }

    // MARK: - The key

    /// The key went down: the finger, Space or V.
    public func press() {
        guard canTalk else { return }
        key?.press()
    }

    /// Keep the key down without holding it: a slide up the key, or a tap in Tap mode.
    public func latch() {
        guard canTalk else { return }
        latched = true
        key?.press()
    }

    /// The key came up, or the screen let it go.
    public func lift() {
        latched = false
        key?.lift()
    }

    /// A finger came up off the key: a held key comes up, a latched one stays.
    public func release() {
        if !latched { key?.lift() }
    }

    /// A tap in Tap mode, or on a latched key: on if it was off, off if it was on.
    public func tap() {
        if latched || talk == .transmitting || talk == .waiting { lift() } else { latch() }
    }

    /// A key of a hardware keyboard went down (`TalkKeyReader`): Space or V held talks, D
    /// deafens, M mutes in a Call. Never while a field has the keyboard, or with a modifier.
    public func keyDown(_ key: KeyboardKey) {
        guard inVoice else { return }
        switch key {
        case .talk: if walkie { press() }
        case .deafen: toggleDeafen()
        case .mute: toggleMute()
        }
    }

    /// A key came up: only Space and V do anything, and a latched key stays down.
    public func keyUp(_ key: KeyboardKey) {
        if key == .talk { release() }
    }

    // MARK: - Following the room

    /// A message from the room socket: the app sends every one here.
    public func heard(_ message: ServerMessage) {
        if case let .room(update) = message, key?.room != update.room.id {
            makeKey(for: update.room.id)
        }
        if case let .room(update) = message {
            voice.members(update.room.members.map { LeafIdentity(publicRef: $0.ref, member: $0.member) })
        }
        key?.heard(message)
        switch message {
        case .left: latched = false
        case .room, .floorState, .floorGranted, .floorRevoked: floorChanged()
        default: break
        }
    }

    /// The socket dropped, or the app left the foreground: the key goes up, even latched.
    public func socketLost() {
        latched = false
        key?.reset()
        floorChanged()
    }

    private func makeKey(for room: String) {
        key?.reset()
        latched = false
        guard let ref = connection.guest?.ref else {
            key = nil
            return
        }
        key = TalkKey(
            room: room, ref: ref,
            send: { [weak self] message in
                guard let self else { return }
                switch message {
                case .floorClaim: self.connection.claimFloor()
                case .floorRelease: self.connection.releaseFloor()
                default: break
                }
            },
            sending: { [weak self] on in self?.voice.setSending(on) },
            cue: { [weak self] cue in self?.cued(cue) },
            onChange: { [weak self] state in self?.changed(to: state) })
    }

    private func cued(_ cue: Cue) {
        switch cue {
        case .key: feel(.keyDown)
        case .roger: feel(.keyUp)
        case .busy: feel(.busy)
        default: break
        }
        if earcons { self.cue(cue) }
    }

    private func changed(to state: TalkState) {
        let was = talk
        talk = state
        if state == .receiving && was != .receiving { feel(.receiveStart) }
    }

    private func floorChanged() {
        let floor = key?.floor ?? room?.floor
        if let floor, floor.holder != nil, let left = floor.leftMS {
            floorEnds = clock().addingTimeInterval(Double(left) / 1000)
        } else {
            floorEnds = nil
        }
    }
}
