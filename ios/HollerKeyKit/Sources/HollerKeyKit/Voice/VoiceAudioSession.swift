import Foundation
import Observation

#if os(iOS)
    import AVFoundation
#endif

/// What the phone's audio session is set to.
public enum AudioMode: Sendable, Equatable {
    /// Out of voice: the radio's cues mix with other apps' sound and the ring/silent
    /// switch silences them.
    case ambient
    /// In voice with the microphone: play and record, for voice chat (Apple's voice
    /// processing: echo cancelling, noise suppression, gain).
    case voice
    /// In voice listening only: playback, no microphone.
    case listening
}

/// The active audio output route (P5.4): speakerphone, earpiece, Bluetooth/AirPods, or
/// wired headphones.
public enum AudioRoute: Sendable, Equatable {
    case speaker
    case receiver
    case bluetooth
    case headphones
    case other(String)

    public init(portType: String) {
        switch portType {
        case "Speaker": self = .speaker
        case "Receiver": self = .receiver
        case "BluetoothHFP", "BluetoothA2DP", "BluetoothLE": self = .bluetooth
        case "Headphones", "HeadsetMic", "LineOut", "USBAudio": self = .headphones
        default: self = .other(portType)
        }
    }

    public var label: String {
        switch self {
        case .speaker: "Speaker"
        case .receiver: "Earpiece"
        case .bluetooth: "Bluetooth"
        case .headphones: "Headphones"
        case let .other(name): name.isEmpty || name == "none" ? "Speaker" : name
        }
    }
}

/// The calls the owner makes on the system's audio session: `SystemAudioSession` on an
/// iPhone or iPad, a fake in tests.
@MainActor
public protocol AudioSessionControl: AnyObject {
    func set(_ mode: AudioMode) throws
    func setActive(_ active: Bool) throws
    /// Mutes or unmutes application audio input (low-power standby when unkeyed/muted, P5.4).
    func setInputMuted(_ muted: Bool) throws
    /// Current audio output route (P5.4).
    func currentRoute() -> AudioRoute
    /// Overrides built-in output to speakerphone (`true`) or clears override (`false`, P5.4).
    func setSpeakerOverride(_ on: Bool) throws
}

public extension AudioSessionControl {
    func setInputMuted(_ muted: Bool) throws {}
    func currentRoute() -> AudioRoute { .speaker }
    func setSpeakerOverride(_ on: Bool) throws {}
}

/// The app's one owner of the phone's audio session (P5.3, P5.4; two
/// owners in one app interrupted each other the moment remote audio played, and both
/// iPhones left voice within a second). Every call on `AVAudioSession` in the app is made
/// through this type and `SystemAudioSession`, and `ios/test.sh package` fails if
/// `AVAudioSession.sharedInstance()` appears in any other file. Earcons, haptics and
/// CallKit ask it; none sets a category or activates the session itself.
///
/// For Calls and Meetings managed by CallKit (`P5.4`), `prepareForCallKit` configures the
/// category and mode without activating the session; CallKit activates the session and
/// notifies this owner through `callKitDidActivate()` (called solely from
/// `provider(_:didActivate:)`).
///
/// What the system does to the session comes in as `Event`s:
/// - an interruption that **begins** (a phone call, Siri, an alarm) stops sending and lets
///   go of the floor at once (`onPause`), and never leaves the room by itself: the room
///   connection and the MLS group stay;
/// - one that **ends** with `shouldResume` reactivates the session and audio goes on
///   (`onResume`); one that ends without it leaves the app in voice, paused, until the
///   person acts, and one that outlasts `hold` leaves voice cleanly, with the reason said
///   (`onGiveUp`);
/// - the media services reset (`mediaServicesWereResetNotification`): the session is set
///   again and the audio engine rebuilt (`onRebuild`);
/// - a route that changes or goes away (speakerphone, earpiece, AirPods/Bluetooth HFP,
///   wired headsets): clears stale overrides and keeps voice running seamlessly.
@MainActor
@Observable
public final class VoiceAudioSession {
    public enum Event: Equatable, Sendable {
        case interruptionBegan
        case interruptionEnded(shouldResume: Bool)
        case mediaServicesReset
        case routeLost
        /// The route changed, for a reason, to an output of a kind.
        case routeChanged(reason: String, output: String)
        /// An external accessory (e.g., AirPods stem) changed the system input mute state.
        case externalInputMute(Bool)
    }

    /// How long an interruption may last before the app leaves voice.
    public static let hold: Duration = .seconds(30)

    public private(set) var mode = AudioMode.ambient
    public private(set) var interrupted = false
    /// Active audio output route (P5.4).
    public private(set) var route = AudioRoute.speaker
    /// True when microphone input is in low-power muted standby (P5.4).
    public private(set) var inputMuted = false
    /// True while CallKit owns activation of the current voice session (Calls & Meetings, P5.4).
    public private(set) var callKitManaged = false
    /// True after CallKit's `provider(_:didActivate:)` has fired for the active call (P5.4).
    public private(set) var callKitActivated = false

    /// Stop sending and let go of the floor: an interruption or CallKit deactivation began.
    @ObservationIgnored public var onPause: (() -> Void)?
    /// The interruption ended and the system says audio may go on.
    @ObservationIgnored public var onResume: (() -> Void)?
    /// CallKit activated the audio session (`provider(_:didActivate:)`, P5.4).
    @ObservationIgnored public var onCallKitActivated: (() -> Void)?
    /// The audio engine must be made again (the media services reset).
    @ObservationIgnored public var onRebuild: (() -> Void)?
    /// The interruption outlasted the hold: leave voice, saying this.
    @ObservationIgnored public var onGiveUp: ((String) -> Void)?
    @ObservationIgnored public var onRouteLost: (() -> Void)?
    /// The output route changed (P5.4).
    @ObservationIgnored public var onRouteChanged: ((AudioRoute) -> Void)?
    /// An external accessory (e.g., AirPods stem) toggled input mute (P5.4).
    @ObservationIgnored public var onExternalMute: ((Bool) -> Void)?
    /// The device's voice diagnostics log (P5.3): every mode set and event, noted.
    @ObservationIgnored public var diary: VoiceDiary?

    @ObservationIgnored private let control: any AudioSessionControl
    @ObservationIgnored private let hold: Duration
    @ObservationIgnored private var timer: Task<Void, Never>?
    /// Tracks the last mute state requested by this owner so external AirPods gestures can
    /// be distinguished from our own `setInputMuted` calls.
    @ObservationIgnored private var requestedInputMuted: Bool?

    public init(control: any AudioSessionControl, hold: Duration = VoiceAudioSession.hold) {
        self.control = control
        self.hold = hold
    }

    /// Out of voice, once at launch: ambient, so cues mix with other apps' sound.
    public func start() {
        try? control.set(.ambient)
        route = control.currentRoute()
    }

    /// Joining voice directly (Walkie-Talkie mode, or when CallKit is not managing the call):
    /// play and record with the microphone, or playback alone.
    public func enterVoice(microphone: Bool) throws {
        let wanted: AudioMode = microphone ? .voice : .listening
        try control.set(wanted)
        try control.setActive(true)
        mode = wanted
        callKitManaged = false
        callKitActivated = false
        interrupted = false
        route = control.currentRoute()
        diary?.note(.session(Self.name(wanted)))
    }

    /// Joining a Call or Meeting managed by CallKit (P5.4): configures the category and mode
    /// without calling `setActive(true)` — CallKit activates the session and calls
    /// `callKitDidActivate()` from `provider(_:didActivate:)`.
    public func prepareForCallKit(microphone: Bool) throws {
        let wanted: AudioMode = microphone ? .voice : .listening
        try control.set(wanted)
        mode = wanted
        callKitManaged = true
        callKitActivated = false
        interrupted = false
        route = control.currentRoute()
        diary?.note(.session(Self.name(wanted)))
    }

    /// Called from `CXStartCallAction` before fulfilling, ensuring the session category and
    /// mode are configured ahead of CallKit's activation. Never activates the session.
    public func configureForCallKit() {
        guard mode != .ambient else { return }
        try? control.set(mode)
        route = control.currentRoute()
    }

    /// Called solely from `CXProviderDelegate.provider(_:didActivate:)` (P5.4).
    public func callKitDidActivate() {
        timer?.cancel()
        timer = nil
        let wasPaused = interrupted || (callKitManaged && !callKitActivated)
        callKitActivated = true
        interrupted = false
        route = control.currentRoute()
        if mode == .voice {
            requestedInputMuted = inputMuted
            try? control.setInputMuted(inputMuted)
        }
        diary?.note(.callKitActivated)
        onCallKitActivated?()
        if wasPaused, mode != .ambient { onResume?() }
    }

    /// Called solely from `CXProviderDelegate.provider(_:didDeactivate:)` (P5.4).
    public func callKitDidDeactivate() {
        callKitActivated = false
        diary?.note(.callKitDeactivated)
        if mode != .ambient, !interrupted {
            interrupted = true
            onPause?()
        }
    }

    /// Places the microphone input into low-power muted standby (`true`, e.g., unkeyed in
    /// Walkie-Talkie mode or muted in a Call) or live capture (`false`, orange indicator on).
    public func setInputMuted(_ muted: Bool) {
        let changed = inputMuted != muted
        inputMuted = muted
        guard mode == .voice else { return }
        requestedInputMuted = muted
        try? control.setInputMuted(muted)
        if changed { diary?.note(.inputMuted(muted)) }
    }

    /// Routes built-in audio to speakerphone (`true`) or clears override (`false`).
    public func setSpeaker(_ on: Bool) {
        guard mode == .voice else { return }
        try? control.setSpeakerOverride(on)
        route = control.currentRoute()
    }

    /// Out of voice, before a radio cue plays: the ambient session made active, by this
    /// owner, never by the cue's player. False in voice, where cues play through the voice.
    @discardableResult
    public func readyForCues() -> Bool {
        guard mode == .ambient else { return false }
        return (try? control.setActive(true)) != nil
    }

    /// Leaving voice: back to ambient, and the session let go so other apps' audio
    /// comes back to full.
    public func leaveVoice() {
        timer?.cancel()
        timer = nil
        interrupted = false
        let wasCallKit = callKitManaged
        callKitManaged = false
        callKitActivated = false
        if inputMuted {
            inputMuted = false
            requestedInputMuted = false
            try? control.setInputMuted(false)
        }
        guard mode != .ambient else { return }
        mode = .ambient
        if !wasCallKit { try? control.setActive(false) }
        try? control.set(.ambient)
        route = control.currentRoute()
        diary?.note(.session(Self.name(.ambient)))
    }

    static func name(_ mode: AudioMode) -> String {
        switch mode {
        case .ambient: "ambient"
        case .voice: "voice (play and record)"
        case .listening: "listening (playback)"
        }
    }

    public static let interruptedTooLong =
        "Another app or a call took the phone’s audio for a while, so you left voice. Join again when you are ready."

    public func handle(_ event: Event) {
        switch event {
        case .interruptionBegan:
            guard mode != .ambient, !interrupted else { return }
            diary?.note(.interruptionBegan)
            interrupted = true
            onPause?()
            // Under CallKit, an incoming cellular/FaceTime call may last longer than 30 s
            // and resumes cleanly via `provider(_:didActivate:)` when the other call ends;
            // only apply the 30 s hold timeout for non-CallKit interruptions.
            if !callKitManaged {
                let hold = self.hold
                timer = Task { [weak self] in
                    try? await Task.sleep(for: hold)
                    guard !Task.isCancelled, let self, self.interrupted else { return }
                    self.timer = nil
                    self.diary?.note(.interruptionTooLong)
                    self.onGiveUp?(Self.interruptedTooLong)
                }
            }
        case let .interruptionEnded(shouldResume):
            if interrupted { diary?.note(.interruptionEnded(shouldResume: shouldResume)) }
            guard interrupted, shouldResume else { return }
            timer?.cancel()
            timer = nil
            if callKitManaged {
                // CallKit reactivates the session itself via `provider(_:didActivate:)`.
                return
            }
            do {
                try control.setActive(true)
                interrupted = false
                if mode == .voice {
                    requestedInputMuted = inputMuted
                    try? control.setInputMuted(inputMuted)
                }
                onResume?()
            } catch {
                // The system will not give the session back yet: stay paused until the
                // hold runs out or the person acts.
            }
        case .mediaServicesReset:
            diary?.note(.mediaServicesReset)
            guard mode != .ambient else {
                try? control.set(.ambient)
                return
            }
            let wanted = mode
            try? control.set(wanted)
            if !callKitManaged { try? control.setActive(true) }
            onRebuild?()
        case .routeLost:
            diary?.note(.routeLost)
            if mode == .voice { try? control.setSpeakerOverride(false) }
            route = control.currentRoute()
            onRouteLost?()
        case let .routeChanged(reason, output):
            diary?.note(.route(reason: reason, output: output))
            if mode == .voice, reason == "new device" || reason == "device gone" {
                try? control.setSpeakerOverride(false)
            }
            let parsed = AudioRoute(portType: output)
            route = output == "none" ? control.currentRoute() : parsed
            onRouteChanged?(route)
        case let .externalInputMute(muted):
            if requestedInputMuted == muted {
                requestedInputMuted = nil
                return
            }
            requestedInputMuted = nil
            guard mode == .voice else { return }
            inputMuted = muted
            onExternalMute?(muted)
        }
    }
}

#if os(iOS)
    /// The system's audio session, as `VoiceAudioSession` sets it, and what the system
    /// says of it, handed to `VoiceAudioSession.handle`. The only place in the app that
    /// touches `AVAudioSession` (`ios/test.sh package` checks).
    @MainActor
    public final class SystemAudioSession: AudioSessionControl {
        private let session = AVAudioSession.sharedInstance()
        private var observers: [NSObjectProtocol] = []

        public init() {}

        public func set(_ mode: AudioMode) throws {
            switch mode {
            case .ambient:
                try session.setCategory(.ambient, mode: .default, options: [.mixWithOthers])
            case .voice:
                try session.setCategory(
                    .playAndRecord, mode: .voiceChat, options: [.allowBluetoothHFP, .defaultToSpeaker])
            case .listening:
                try session.setCategory(.playback, mode: .spokenAudio, options: [])
            }
        }

        public func setActive(_ active: Bool) throws {
            try session.setActive(active, options: active ? [] : [.notifyOthersOnDeactivation])
        }

        public func setInputMuted(_ muted: Bool) throws {
            try AVAudioApplication.shared.setInputMuted(muted)
        }

        public func currentRoute() -> AudioRoute {
            let port = session.currentRoute.outputs.first?.portType.rawValue ?? "Speaker"
            return AudioRoute(portType: port)
        }

        public func setSpeakerOverride(_ on: Bool) throws {
            try session.overrideOutputAudioPort(on ? .speaker : .none)
        }

        /// Hands the system's notifications about the session to `owner`.
        public func watch(for owner: VoiceAudioSession) {
            let center = NotificationCenter.default
            observers.append(
                center.addObserver(forName: AVAudioSession.interruptionNotification, object: session, queue: .main) {
                    note in
                    let info = note.userInfo ?? [:]
                    let type = (info[AVAudioSessionInterruptionTypeKey] as? UInt).flatMap(
                        AVAudioSession.InterruptionType.init(rawValue:))
                    let options = AVAudioSession.InterruptionOptions(
                        rawValue: info[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0)
                    MainActor.assumeIsolated {
                        switch type {
                        case .began: owner.handle(.interruptionBegan)
                        case .ended: owner.handle(.interruptionEnded(shouldResume: options.contains(.shouldResume)))
                        default: break
                        }
                    }
                })
            observers.append(
                center.addObserver(
                    forName: AVAudioSession.mediaServicesWereResetNotification, object: session, queue: .main
                ) { _ in MainActor.assumeIsolated { owner.handle(.mediaServicesReset) } })
            observers.append(
                center.addObserver(forName: AVAudioSession.routeChangeNotification, object: session, queue: .main) {
                    note in
                    let reason = (note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt).flatMap(
                        AVAudioSession.RouteChangeReason.init(rawValue:))
                    MainActor.assumeIsolated {
                        let output =
                            AVAudioSession.sharedInstance().currentRoute.outputs.first?.portType.rawValue ?? "none"
                        owner.handle(.routeChanged(reason: Self.words(reason), output: output))
                        if reason == .oldDeviceUnavailable { owner.handle(.routeLost) }
                    }
                })
            observers.append(
                center.addObserver(
                    forName: AVAudioApplication.inputMuteStateChangeNotification, object: nil, queue: .main
                ) { note in
                    let muted = (note.userInfo?[AVAudioApplication.muteStateKey] as? NSNumber)?.boolValue ?? false
                    MainActor.assumeIsolated {
                        owner.handle(.externalInputMute(muted))
                    }
                })
        }

        private nonisolated static func words(_ reason: AVAudioSession.RouteChangeReason?) -> String {
            switch reason {
            case .newDeviceAvailable: "new device"
            case .oldDeviceUnavailable: "device gone"
            case .categoryChange: "category change"
            case .override: "override"
            case .wakeFromSleep: "wake from sleep"
            case .noSuitableRouteForCategory: "no suitable route"
            case .routeConfigurationChange: "configuration change"
            default: "unknown"
            }
        }

        #if DEBUG
            /// A debug build's hook (P5.3): posts the notification the system would for
            /// `event` (`began`, `ended`, `resume`, `reset`, `gone`), so the Simulator, which
            /// never interrupts, drives the same path a phone call does. Opened as
            /// `hollerkey-test://audio?event=<event>`. False for an unknown event.
            @discardableResult
            public static func post(_ event: String) -> Bool {
                let session = AVAudioSession.sharedInstance()
                let center = NotificationCenter.default
                switch event {
                case "began":
                    center.post(
                        name: AVAudioSession.interruptionNotification, object: session,
                        userInfo: [AVAudioSessionInterruptionTypeKey: AVAudioSession.InterruptionType.began.rawValue])
                case "ended", "resume":
                    let options: AVAudioSession.InterruptionOptions = event == "resume" ? .shouldResume : []
                    center.post(
                        name: AVAudioSession.interruptionNotification, object: session,
                        userInfo: [
                            AVAudioSessionInterruptionTypeKey: AVAudioSession.InterruptionType.ended.rawValue,
                            AVAudioSessionInterruptionOptionKey: options.rawValue,
                        ])
                case "reset":
                    center.post(name: AVAudioSession.mediaServicesWereResetNotification, object: session)
                case "gone":
                    center.post(
                        name: AVAudioSession.routeChangeNotification, object: session,
                        userInfo: [
                            AVAudioSessionRouteChangeReasonKey: AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue
                        ])
                default:
                    return false
                }
                return true
            }

            /// The prefix of the same hook as a Darwin notification,
            /// `com.hollerkey.test.audio.<event>`, which a UI test posts with no system dialog
            /// in between: the link's “Open in HollerKey?” never came while the app was in
            /// voice in ios/voice-crossplay.sh's `interruption` run.
            public static let testEventPrefix = "com.hollerkey.test.audio."

            @MainActor private static var watching = false

            /// Starts listening for the hook's Darwin notifications, once.
            @MainActor public static func watchTestEvents() {
                guard !watching else { return }
                watching = true
                let center = CFNotificationCenterGetDarwinNotifyCenter()
                for event in ["began", "ended", "resume", "reset", "gone"] {
                    CFNotificationCenterAddObserver(
                        center, nil,
                        { _, _, name, _, _ in
                            guard let name = name?.rawValue as String?,
                                  name.hasPrefix(SystemAudioSession.testEventPrefix)
                            else { return }
                            let event = String(name.dropFirst(SystemAudioSession.testEventPrefix.count))
                            DispatchQueue.main.async { SystemAudioSession.post(event) }
                        },
                        "\(testEventPrefix)\(event)" as CFString, nil, .deliverImmediately)
                }
            }
        #endif

        /// Asks for the microphone once; true when allowed.
        public static func microphoneAllowed() async -> Bool {
            await AVAudioApplication.requestRecordPermission()
        }
    }
#endif
