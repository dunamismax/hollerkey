import Foundation
import HollerKeyMLS
import Observation
import os

/// The app's voice (P5.3): the port of room.ts's `VoiceRoom` over `VoiceSession`, the
/// native engine. It asks the room server for a voice token (`POST /api/rooms/{id}/voice`),
/// joins the room's voice with it, and when the connection ends for a reason a room comes
/// back from (the service restarting, the network going), joins again with a new token,
/// keeping the person's mutes. A room whose audio never reached the media server twice
/// running ends with `unreachable`. Every failure is said in `failure`, in words.
@MainActor
@Observable
public final class NativeVoice: VoiceEngine {
    public private(set) var phase = VoicePhase.out
    public private(set) var failure: String?
    public private(set) var listening = false
    public private(set) var deafened = false
    public private(set) var muted = false
    /// The microphone's level while sending, 0 to 12, read a few times a second.
    public private(set) var level = 0
    /// The group's epoch, its leaf, and whether it holds anyone the room does not.
    public private(set) var epoch: SFrameEpochs.Epoch?
    /// The room's 4-word safety code in this epoch, as the page shows it; empty while it
    /// is worked out.
    public private(set) var code: [String] = []
    /// The group holds someone the room does not: everything the app sends is held.
    public var strangers: Bool { epoch.map { !$0.check.ok } ?? false }
    /// How many people this app hears, and how many of them it has opened a frame from.
    public private(set) var hearing: [(member: Int?, level: Float, tally: SFrameTally)] = []
    public var heardSummary: String {
        hearing.map { heard in
            let refused = heard.tally.refused.values.reduce(0, +)
            // Why each refused frame was, for ios/voice-crossplay.sh: `unknown-key=3`.
            let why = heard.tally.refused.filter { $0.value > 0 }.map { "\($0.key.rawValue)=\($0.value)" }.sorted()
            let reasons = why.isEmpty ? "" : ":" + why.joined(separator: "+")
            return "\(heard.member.map(String.init) ?? "?"):\(heard.tally.frames):\(refused)\(reasons)"
        }.joined(separator: " ")
    }

    /// Called when something takes the audio away (a phone call): the room screen lets go
    /// of the talk key, and with it the floor.
    @ObservationIgnored public var onInterrupted: (@MainActor () -> Void)?
    /// Everyone else heard speaking just now, by room member number (P4.3b).
    public private(set) var speaking: Set<Int> = []
    /// The telemetry drawer's figures, read with the meter (P4.3b); nil out of voice.
    public private(set) var telemetry: VoiceTelemetry?

    /// The volume this person gave someone, 0 to 2, by their public reference (P5.3):
    /// applied to that person's stream whenever who is heard changes.
    @ObservationIgnored public var volumeOf: (@MainActor (String) -> Double)? {
        didSet { applyVolumes() }
    }

    @ObservationIgnored private let api: APIClient
    @ObservationIgnored private let audio: any VoiceAudio
    @ObservationIgnored private let owner: VoiceAudioSession?
    @ObservationIgnored private let callKit: CallController?
    @ObservationIgnored private let microphoneAllowed: @MainActor () async -> Bool
    @ObservationIgnored private let makeSocket: SocketMaker
    @ObservationIgnored private let secret: @MainActor () -> RoomSecretFragment
    @ObservationIgnored private let diary: VoiceDiary?
    /// Optional spoken passphrase kept strictly in memory on this device (`P5B.2`).
    @ObservationIgnored private var passphrase: String?
    @ObservationIgnored private var session: VoiceSession?
    @ObservationIgnored private var room: String?
    @ObservationIgnored private var roomMode = RoomMode.walkieTalkie
    @ObservationIgnored private var microphone = true
    @ObservationIgnored private var sending = false
    @ObservationIgnored private var held = false
    @ObservationIgnored private var audioStarted = false
    @ObservationIgnored private var members: [LeafIdentity] = []
    @ObservationIgnored private var tries = 0
    @ObservationIgnored private var lostAt: ContinuousClock.Instant?
    @ObservationIgnored private var unreached = 0
    @ObservationIgnored private var retry: Task<Void, Never>?
    @ObservationIgnored private var meter: Task<Void, Never>?
    @ObservationIgnored private var bitrate = Opus.defaultBitrate
    @ObservationIgnored private var codeOf: [UInt8]?

    /// Close codes after which a room comes back by itself (room.ts's `COME_BACK`).
    static let comeBack: Set<Int> = [1001, 1005, 1006, 1011, 1012, 1013]
    static let retryWaits: [Duration] = [.milliseconds(250), .milliseconds(500), .seconds(1), .seconds(2), .seconds(4), .seconds(8)]
    static let giveUp: Duration = .seconds(120)
    static let unreachedLimit = 2

    /// `owner` is the app's one owner of the audio session (nil on a Mac, in checks),
    /// `callKit` manages CallKit for Calls and Meetings (`P5.4`), and
    /// `microphoneAllowed` asks the system for the microphone.
    public init(
        api: APIClient, audio: any VoiceAudio, owner: VoiceAudioSession? = nil,
        callKit: CallController? = nil,
        microphoneAllowed: @escaping @MainActor () async -> Bool = { true },
        socket: @escaping SocketMaker = URLSessionRoomSocket.maker,
        secret: @escaping @MainActor () -> RoomSecretFragment = { .none },
        diary: VoiceDiary? = nil
    ) {
        self.api = api
        self.audio = audio
        self.owner = owner
        self.callKit = callKit
        self.microphoneAllowed = microphoneAllowed
        makeSocket = socket
        self.secret = secret
        self.diary = diary
    }

    /// Takes the audio session owner's and CallKit's word (an interruption, its end, a
    /// CallKit activation/mute/hold/end, a reset, too long away) for this engine. Done on
    /// joining, never on making: SwiftUI makes a room view's engine again each time it
    /// rebuilds the view and keeps only the first, so an engine that claimed the owner when
    /// made left it telling one nobody used, and a phone call never let go of the key
    /// (ios/voice-crossplay.sh's `interruption`).
    private func claimOwner() {
        owner?.onPause = { [weak self] in self?.interrupted() }
        owner?.onResume = { [weak self] in self?.resumed() }
        owner?.onCallKitActivated = { [weak self] in self?.callKitActivated() }
        owner?.onRebuild = { [weak self] in self?.rebuild() }
        owner?.onGiveUp = { [weak self] reason in self?.leave(because: reason) }
        owner?.onExternalMute = { [weak self] muted in self?.externalMute(muted) }
        callKit?.onMuteChanged = { [weak self] muted in self?.setMuted(muted) }
        callKit?.onEndedBySystem = { [weak self] in self?.leave() }
        callKit?.onHoldChanged = { [weak self] held in self?.setHeld(held) }
    }

    public static let noMicrophone =
        "HollerKey may not use the microphone, so you joined listening only. To talk, allow the microphone for HollerKey in Settings."

    public func setPassphrase(_ phrase: String?) {
        let trimmed = phrase?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        passphrase = trimmed.isEmpty ? nil : trimmed
    }

    public func setMode(_ mode: RoomMode) {
        guard roomMode != mode else { return }
        roomMode = mode
        guard phase == .inVoice, let callKit else { return }
        if CallController.usesCallKit(for: mode), callKit.activeCallID == nil {
            callKit.startCall(mode: mode, muted: muted)
        } else if !CallController.usesCallKit(for: mode), callKit.activeCallID != nil {
            callKit.endCall()
            try? owner?.enterVoice(microphone: microphone)
            owner?.setInputMuted(!(sending && !muted && !listening && !held))
        }
    }

    public func join(room: String, microphone: Bool) async {
        guard phase == .out else { return }
        failure = nil
        phase = .joining
        diary?.note(.joining(microphone: microphone))
        var microphone = microphone
        if microphone, !(await microphoneAllowed()) {
            microphone = false
            failure = Self.noMicrophone
            diary?.note(.failure(Self.noMicrophone))
        }
        self.room = room
        self.microphone = microphone
        listening = !microphone
        held = false
        audioStarted = false
        tries = 0
        unreached = 0
        let useCallKit = callKit != nil && CallController.usesCallKit(for: roomMode)
        do {
            claimOwner()
            let wantSend = sending && !muted && !listening && !held
            if useCallKit {
                // CallKit activates the audio session via `provider(_:didActivate:)`,
                // never beside it (`P5.4`).
                try owner?.prepareForCallKit(microphone: microphone)
                owner?.setInputMuted(!wantSend)
                callKit?.startCall(mode: roomMode, muted: muted)
            } else {
                try owner?.enterVoice(microphone: microphone)
                owner?.setInputMuted(!wantSend)
                try audio.start(microphone: microphone)
                audioStarted = true
            }
            try await connect()
            guard self.room == room else { return }
            #if targetEnvironment(simulator)
                // The iOS Simulator's mock telephony daemon does not always fire
                // `provider(_:didActivate:)` for outgoing CallKit calls: start the audio
                // engine directly if CallKit did not activate it yet so Simulator cross-play
                // runs reliably.
                if useCallKit, !audioStarted {
                    try audio.start(microphone: microphone)
                    audioStarted = true
                }
            #endif
            phase = .inVoice
            diary?.note(.joined)
            startMeter()
        } catch {
            stopAudio()
            phase = .out
            self.room = nil
            failure = Self.words(for: error)
            if let closed = error as? VoiceSignalsClosed { diary?.note(.closed(closed.code)) }
            diary?.note(.failure(Self.words(for: error)))
        }
    }

    /// Leaves voice and says why.
    public func leave(because reason: String) {
        leave()
        failure = reason
        diary?.note(.failure(reason))
    }

    /// The app went to the background: `UIBackgroundModes: ["audio"]` keeps voice and the
    /// room connection alive (`P5.4`).
    public func backgrounded() {
        guard phase != .out else { return }
        diary?.note(.backgrounded)
    }

    private func stopAudio() {
        audio.stop()
        audioStarted = false
        callKit?.endCall()
        owner?.leaveVoice()
    }

    private func callKitActivated() {
        guard room != nil else { return }
        if !audioStarted {
            if (try? audio.start(microphone: microphone)) != nil {
                audioStarted = true
            }
        } else {
            try? (audio as? EngineAudio)?.ensureRunning()
        }
        let want = sending && !muted && !listening && !held
        owner?.setInputMuted(!want)
        if roomMode != .walkieTalkie, want, let session {
            Task { try? await session.setSending(true) }
        }
    }

    private func interrupted() {
        owner?.setInputMuted(true)
        if let session { Task { try? await session.setSending(false) } }
        onInterrupted?()
    }

    private func resumed() {
        if !audioStarted {
            if (try? audio.start(microphone: microphone)) != nil {
                audioStarted = true
            }
        } else {
            try? (audio as? EngineAudio)?.ensureRunning()
        }
        // In a Walkie-Talkie channel the key stays up after an interruption; in a Call or
        // Meeting an unmuted microphone resumes automatically once the other call ends.
        let want = roomMode != .walkieTalkie && sending && !muted && !listening && !held
        owner?.setInputMuted(!want)
        if want, let session {
            Task { try? await session.setSending(true) }
        }
    }

    private func setHeld(_ on: Bool) {
        held = on
        setSending(sending)
    }

    private func externalMute(_ on: Bool) {
        guard phase == .inVoice else { return }
        if roomMode == .walkieTalkie {
            if on { onInterrupted?() }
        } else if !listening, muted != on {
            setMuted(on)
        }
    }

    private func rebuild() {
        do {
            try (audio as? EngineAudio)?.rebuild()
            audioStarted = true
        } catch {
            leave(because: Self.words(for: error))
        }
    }

    public func leave() {
        if phase != .out { diary?.note(.left) }
        retry?.cancel()
        retry = nil
        meter?.cancel()
        session?.close()
        session = nil
        room = nil
        held = false
        stopAudio()
        phase = .out
        level = 0
        epoch = nil
        hearing = []
        speaking = []
        telemetry = nil
        code = []
        codeOf = nil
    }

    public func setSending(_ on: Bool) {
        sending = on
        let want = on && !muted && !listening && !held
        owner?.setInputMuted(!want)
        guard let session else { return }
        Task {
            do {
                try await session.setSending(want)
            } catch let refusal as VoiceRefusal where refusal.error.rawValue == "too-many" {
                // The room carries as many speakers as it can: this app stays silent.
            } catch {}
        }
    }

    public func setDeafened(_ on: Bool) {
        deafened = on
        session?.deafen(on)
        tellStatus()
    }

    public func setMuted(_ on: Bool) {
        muted = on
        callKit?.syncMute(on)
        setSending(sending)
        tellStatus()
    }

    public func setListening(_ on: Bool) {
        listening = on || !microphone
        setSending(sending)
        tellStatus()
    }

    public func members(_ members: [LeafIdentity]) {
        self.members = members
        session?.members(members)
        epoch = session?.epoch
    }

    /// Plays a radio cue through the voice's output; false out of voice, when the cue is
    /// the caller's to play (`RadioSounds`, under the ambient session).
    public func playCue(_ samples: [Float]) -> Bool {
        guard phase == .inVoice else { return false }
        return audio.playCue(samples)
    }

    /// A Room Secret is bound into the group as an External PSK.
    private var isLocked: Bool { if case .secret = secret() { true } else { false } }

    public func setBitrate(_ bitrate: Int) {
        self.bitrate = bitrate
        session?.setBitrate(bitrate)
    }

    /// The device moved to another network.
    public func networkChanged() {
        if phase != .out { diary?.note(.networkChanged) }
        if let session {
            session.networkChanged()
        } else if retry != nil {
            retry?.cancel()
            again(now: true)
        }
    }

    private var status: VoicePeerStatus {
        VoicePeerStatus(muted: muted, deafened: deafened, listening: listening ? true : nil)
    }

    private func tellStatus() {
        session?.setStatus(status)
    }

    // MARK: - Connecting and coming back

    /// The session's own account of what went wrong (a transport connected or lost, the
    /// service closing): in the system log, as the page's goes to its console. Its words
    /// never hold a room id, token or key; a release keeps them private all the same.
    private static let logger = Logger(subsystem: "com.hollerkey.app", category: "voice")
    private static let log: @MainActor (String) -> Void = { message in
        #if DEBUG
            logger.notice("\(message, privacy: .public)")
        #else
            logger.notice("\(message, privacy: .private)")
        #endif
    }

    private func connect() async throws {
        guard let room else { return }
        let psk: VoiceRoomPsk?
        switch secret() {
        case .none:
            if let passphrase {
                let normalized = RoomSecretFragment.normalizePassphrase(passphrase)
                guard normalized.count >= RoomSecretFragment.passphraseMinChars else {
                    throw NativeVoiceError.shortPassphrase
                }
                let roomID = room
                psk = try await Task.detached(priority: .userInitiated) {
                    try VoiceRoomPsk.passphrase(room: roomID, normalized: normalized)
                }.value
            } else {
                psk = nil
            }
        case .invalid: throw NativeVoiceError.badSecret
        case let .secret(bytes): psk = try VoiceRoomPsk.link(room: room, secret: Data(bytes))
        }
        let grant = try await api.voiceGrant(room: room)
        var options = VoiceSession.Options(
            request: api.webSocketRequest(grant.url), room: grant.room, token: grant.token, psk: psk,
            members: members, microphone: microphone, sending: sending && !muted && !listening, status: status,
            deafened: deafened, bitrate: bitrate)
        options.log = Self.log
        let session = try await VoiceSession.join(options, socket: makeSocket(options.request), audio: audio)
        guard self.room == room else {
            session.close()
            return
        }
        session.onClose = { [weak self, weak session] code in
            guard let self, let session else { return }
            self.lost(session, code: code)
        }
        session.onChange = { [weak self, weak session] in
            guard let self, let session, self.session === session else { return }
            self.epoch = session.epoch
            self.applyVolumes()
            self.workOutCode(session.authenticator)
        }
        session.onCheck = { [weak self, weak session] _ in
            guard let self, let session, self.session === session else { return }
            self.epoch = session.epoch
        }
        self.session = session
        epoch = session.epoch
        tries = 0
        applyVolumes()
        workOutCode(session.authenticator)
    }

    /// Works out the safety code of a new epoch's authenticator, off the main actor; an
    /// epoch passed meanwhile wins.
    private func workOutCode(_ authenticator: [UInt8]?) {
        guard authenticator != codeOf else { return }
        codeOf = authenticator
        code = []
        guard let authenticator else { return }
        Task { [weak self] in
            let words = await VoiceCode.code(for: authenticator)
            guard let self, self.codeOf == authenticator else { return }
            self.code = words
        }
    }

    /// Gives each person's stream the volume this person gave them.
    public func applyVolumes() {
        guard let session, let volumeOf else { return }
        for person in session.people where !person.peer.isEmpty {
            audio.setGain(Float(volumeOf(person.publicRef)), stream: person.peer)
        }
    }

    private func lost(_ session: VoiceSession, code: Int) {
        guard self.session === session else { return }
        self.session = nil
        guard room != nil else { return }
        diary?.note(.closed(code))
        guard Self.comeBack.contains(code) else {
            end(code)
            return
        }
        unreached = session.gaveUp && !session.reached ? unreached + 1 : 0
        if unreached >= Self.unreachedLimit {
            end(VoiceSignalling.Close.unreachable)
            return
        }
        lostAt = .now
        phase = .joining
        again(now: false)
    }

    private func again(now: Bool) {
        let wait = now ? .zero : Self.retryWaits[min(tries, Self.retryWaits.count - 1)]
        tries += 1
        diary?.note(.rejoining(tries))
        retry = Task { [weak self] in
            try? await Task.sleep(for: wait)
            guard let self, !Task.isCancelled, self.room != nil else { return }
            self.retry = nil
            do {
                try await self.connect()
                self.phase = .inVoice
                self.diary?.note(.joined)
            } catch {
                if let closed = error as? VoiceSignalsClosed, !Self.comeBack.contains(closed.code) {
                    self.end(closed.code)
                } else if let refusal = error as? VoiceRefusal, Self.refusals[refusal.error.rawValue] != nil {
                    self.end(Self.refusals[refusal.error.rawValue]!)
                } else if let lostAt = self.lostAt, ContinuousClock.now - lostAt >= Self.giveUp {
                    self.end(1006)
                } else {
                    self.again(now: false)
                }
            }
        }
    }

    private func end(_ code: Int) {
        leave()
        failure = Self.words(closed: code)
        diary?.note(.failure(Self.words(closed: code)))
    }

    private func startMeter() {
        meter?.cancel()
        meter = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .milliseconds(100))
                guard let self, let session = self.session else { continue }
                self.level = Int((session.level * 12).rounded())
                self.hearing = session.heard
                let speaking = Set(session.speaking)
                if speaking != self.speaking { self.speaking = speaking }
                let received = VoiceTelemetry.received(session.received)
                let telemetry = VoiceTelemetry(
                    epoch: self.epoch?.epoch, leaf: self.epoch?.leaf, secret: self.isLocked, bitrate: self.bitrate,
                    loss: received.loss, jitter: received.jitter, roundTrip: session.roundTripMs,
                    transport: session.activeTransport)
                if telemetry != self.telemetry { self.telemetry = telemetry }
            }
        }
    }

    // MARK: - Words

    static let refusals: [String: Int] = [
        "full": VoiceSignalling.Close.full,
        "not-member": VoiceSignalling.Close.removedFromRoom,
        "bad-token": VoiceSignalling.Close.unauthorised,
        "unsupported-version": VoiceSignalling.Close.protocol,
    ]

    static func words(for error: any Error) -> String {
        if let closed = error as? VoiceSignalsClosed { return words(closed: closed.code) }
        if let refusal = error as? VoiceRefusal, let code = refusals[refusal.error.rawValue] {
            return words(closed: code)
        }
        if let nativeError = error as? NativeVoiceError {
            switch nativeError {
            case .badSecret:
                return "This room’s link has a Room Secret that is not one, so the app joins no voice under it. Ask for the room’s link again."
            case .shortPassphrase:
                return "A room passphrase needs at least 12 characters."
            }
        }
        if error is OpusError {
            return "This device could not start its audio for voice. Leave the room and try again."
        }
        return words(closed: 1006)
    }

    /// Why a room's voice ended, as room.ts's `explainClose` says it, for the app.
    static func words(closed code: Int) -> String {
        switch code {
        case VoiceSignalling.Close.mismatch:
            "The Room Secret you have does not match the one the people in this room are using, so you could not join their voice. Ask them for the room’s link again, with its secret."
        case VoiceSignalling.Close.unreachable:
            "Your network let the app reach the voice service but not its audio. Try another network, or turn off a VPN or firewall that blocks it."
        case VoiceSignalling.Close.full:
            "The voice service is carrying as many people as it can just now. Try again in a little while."
        case VoiceSignalling.Close.removedFromRoom, VoiceSignalling.Close.removed:
            "You are no longer in this room’s voice."
        case VoiceSignalling.Close.replaced:
            "You joined this room’s voice from another page or device, so this one left."
        case VoiceSignalling.Close.unauthorised, VoiceSignalling.Close.protocol:
            "The voice service did not let the app in. Leave the room and join again."
        case VoiceSignalling.Close.rate:
            "The app asked the voice service for too much too quickly. Leave the room and join again."
        default:
            "The voice service could not be reached. Check your connection, then join again."
        }
    }
}

enum NativeVoiceError: Error {
    /// The link's `#k=` is not a Room Secret.
    case badSecret
    /// The spoken passphrase is shorter than `RoomSecretFragment.passphraseMinChars`.
    case shortPassphrase
}
