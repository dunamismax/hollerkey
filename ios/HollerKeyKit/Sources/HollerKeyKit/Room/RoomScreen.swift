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
    /// H: the raised hand, up or down (P4.3b, the page's `H`).
    case hand

    /// The key for a key's characters, without modifiers; nil for the rest.
    public init?(_ characters: String) {
        switch characters.lowercased() {
        case " ", "v": self = .talk
        case "d": self = .deafen
        case "m": self = .mute
        case "h": self = .hand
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
    /// Whom this guest blocked (P4.3b), by reference: from the server's relations, kept
    /// as blocks and unblocks are made here.
    public private(set) var blocked: Set<String> = []
    /// Optional spoken room passphrase, kept in memory on this device alone (`P5B.2`, `D-2`).
    public var passphrase = ""

    @ObservationIgnored private var key: TalkKey?
    @ObservationIgnored private let settings: UserDefaults
    @ObservationIgnored private let cue: @MainActor (Cue) -> Void
    @ObservationIgnored private let feel: @MainActor (Feel) -> Void
    @ObservationIgnored private let clock: @MainActor () -> Date

    public static let toggleKey = "hollerkey.talkKey.toggle"
    public static let earconsKey = "hollerkey.earcons"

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
        (voice as? NativeVoice)?.onInterrupted = { [weak self] in self?.interrupted() }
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

    // MARK: - Hands and the host (P4.3b)

    /// Whether this guest is the room's host.
    public var isHost: Bool {
        guard let me, let host = room?.host else { return false }
        return me.member == host
    }

    /// The raised hands, the first raised first.
    public var hands: [RoomMember] {
        guard let room else { return [] }
        return room.hands.compactMap { number in room.members.first { $0.member == number } }
    }

    /// A member's place in the hand queue, from 1; nil with their hand down.
    public func handPlace(of member: RoomMember) -> Int? {
        room?.hands.firstIndex(of: member.member).map { $0 + 1 }
    }

    public var handRaised: Bool { me.map { handPlace(of: $0) != nil } ?? false }

    /// Raises this guest's hand, or lowers it.
    public func toggleHand() {
        connection.raiseHand(!handRaised)
    }

    /// Blocks someone, or unblocks them: audio stops both ways at the voice service.
    public func setBlocked(_ on: Bool, ref: String) async throws {
        if on {
            try await connection.client.setRelation(ref: ref, kind: .block)
            blocked.insert(ref)
        } else {
            try await connection.client.clearRelation(ref: ref)
            blocked.remove(ref)
        }
    }

    /// Reports what someone said in this room's voice.
    public func report(ref: String) async throws {
        guard let room else { return }
        try await connection.client.report(room: room.id, ref: ref)
    }

    /// Whom this guest blocked before, from the server; nothing changes when it cannot say.
    public func loadRelations() async {
        guard let kept = try? await connection.client.relations() else { return }
        blocked = Set(kept.relations.filter { $0.kind == .block }.map(\.ref))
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

    /// Whether a member's speaking ring is lit (P4.3b): this guest's own while their
    /// microphone's level shows on the meter, anyone else's from what this device hears of
    /// them after decryption; none out of voice.
    public func isSpeaking(_ member: RoomMember) -> Bool {
        guard inVoice else { return false }
        if member.ref == me?.ref { return voice.level >= 1 && !voice.listening }
        return voice.speaking.contains(member.member)
    }

    // MARK: - Voice

    /// Joins the room's voice; the join keys stay disabled while it is under way. A Call or
    /// a Meeting has no key: its microphone sends whenever it is not muted, as the page's
    /// (`#sendingNow`), so the engine is told to send before the join (the native session
    /// starts its producer so) and again once in, for an engine that only sends in voice.
    /// A Walkie-Talkie channel sends only while its key holds the floor (`TalkKey`).
    /// Whether this host can trigger Priority Break-In on the current Walkie-Talkie floor (`P5B.2`).
    public var canHostBreakIn: Bool {
        guard isHost, walkie, let floor = room?.floor, floor.control == .single,
            let holder = floor.holder, holder != me?.member
        else { return false }
        return true
    }

    /// Members ordered for the Group Call & Meeting Speaker Stage (`P5B.2`):
    /// active speakers first, then raised hands in queue order, then host, then join order.
    public var stageMembers: [RoomMember] {
        guard let room else { return [] }
        return room.members.sorted { a, b in
            let aSpeak = isSpeaking(a)
            let bSpeak = isSpeaking(b)
            if aSpeak != bSpeak { return aSpeak }
            let aHand = handPlace(of: a)
            let bHand = handPlace(of: b)
            switch (aHand, bHand) {
            case let (x?, y?) where x != y: return x < y
            case (.some, nil): return true
            case (nil, .some): return false
            default: break
            }
            let aHost = a.member == room.host
            let bHost = b.member == room.host
            if aHost != bHost { return aHost }
            return false
        }
    }

    /// The room's host takes the floor from whoever holds it (`D-4`, `P5B.2`).
    public func breakIn() {
        guard walkie else { return }
        if canTalk, let key {
            latched = true
            key.breakIn()
        } else {
            connection.breakIn()
        }
    }

    public func joinVoice(microphone: Bool) async {
        guard let room, voice.phase == .out else { return }
        voice.setPassphrase(passphrase)
        voice.setMode(room.mode)
        connection.keepsConnectedInBackground = true
        voice.setSending(!walkie)
        await voice.join(room: room.id, microphone: microphone)
        syncBackground()
        if !walkie, inVoice { voice.setSending(true) }
    }

    public func leaveVoice() {
        lift()
        voice.leave()
        connection.keepsConnectedInBackground = false
    }

    /// Keeps the room WebSocket alive in the background whenever voice is active (`P5.4`).
    public func syncBackground() {
        connection.keepsConnectedInBackground = inVoice || joining
    }

    /// Wired/AirPods headset media button (`MPRemoteCommandCenter`, P5.4): toggles
    /// Walkie-Talkie latched transmission (`tap()`) or Call/Meeting mute (`toggleMute()`).
    public func headsetToggle() {
        guard inVoice else { return }
        if walkie {
            tap()
        } else {
            toggleMute()
        }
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
        // The hand needs no voice, as the page's `H`.
        if key == .hand {
            if room != nil { toggleHand() }
            return
        }
        guard inVoice else { return }
        switch key {
        case .hand: break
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
            voice.setMode(update.room.mode)
            voice.members(update.room.members.map { LeafIdentity(publicRef: $0.ref, member: $0.member) })
        }
        key?.heard(message)
        switch message {
        case .left: latched = false
        case let .muted(muted) where muted.room == room?.id:
            // The host's mute all: the microphone goes off here, as the page's. It never
            // comes back on by itself.
            if walkie {
                lift()
            } else if inVoice, !voice.muted {
                voice.setMuted(true)
            }
        case .room, .floorState, .floorGranted, .floorRevoked: floorChanged()
        default: break
        }
    }

    /// A call or another app took the audio (P5.3): the key goes up, even latched, and
    /// the floor is released, as docs/ios.md says. Not `socketLost()`: the room's socket
    /// is still there, so the server would keep the floor for this guest and the key,
    /// its floor forgotten, could never be keyed again (the cross-play's `interruption`).
    public func interrupted() {
        lift()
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
                case .floorBreakIn: self.connection.breakIn()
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
