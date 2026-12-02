import Foundation

#if os(iOS)
    import AVFoundation
    import CallKit
#endif

/// The platform-facing surface of CallKit (P5.4): `SystemCallKitDriver` on iOS, a fake in
/// macOS unit tests. Never touches `AVAudioSession` directly — every audio-session step
/// goes through `VoiceAudioSession`.
@MainActor
public protocol CallKitDriver: AnyObject {
    var onStartPerformed: (@MainActor (UUID) -> Void)? { get set }
    var onEndPerformed: (@MainActor (UUID) -> Void)? { get set }
    var onMutePerformed: (@MainActor (UUID, Bool) -> Void)? { get set }
    var onHoldPerformed: (@MainActor (UUID, Bool) -> Void)? { get set }
    var onAudioActivated: (@MainActor () -> Void)? { get set }
    var onAudioDeactivated: (@MainActor () -> Void)? { get set }
    var onReset: (@MainActor () -> Void)? { get set }

    func startCall(uuid: UUID, title: String)
    func endCall(uuid: UUID)
    func setMuted(uuid: UUID, muted: Bool)
    func reportConnected(uuid: UUID)
}

/// Manages CallKit integration for Calls and Meetings (`P5.4`): Lock Screen controls,
/// Bluetooth/AirPods mute & end gestures, and clean yield/resume across incoming
/// cellular/FaceTime calls. Walkie-Talkie channels do not use CallKit (`Q-6`, `P5.4`).
///
/// Audio session activation is routed strictly through `VoiceAudioSession` from
/// `provider(_:didActivate:)` (`onAudioActivated` → `owner.callKitDidActivate()`),
/// never beside it.
@MainActor
public final class CallController {
    public private(set) var activeCallID: UUID?
    public private(set) var isOnHold = false
    public private(set) var isMuted = false

    /// The user muted or unmuted the call from the Lock Screen or AirPods/Bluetooth.
    public var onMuteChanged: (@MainActor (Bool) -> Void)?
    /// The user ended the call from the Lock Screen, Bluetooth, or CallKit reset.
    public var onEndedBySystem: (@MainActor () -> Void)?
    /// An incoming cellular/FaceTime call put HollerKey on hold (`true`) or resumed (`false`).
    public var onHoldChanged: (@MainActor (Bool) -> Void)?

    private let driver: any CallKitDriver
    private let owner: VoiceAudioSession
    private let diary: VoiceDiary?
    /// True while this controller is itself requesting a `CXEndCallAction` so the callback
    /// does not re-trigger `onEndedBySystem`.
    private var endingLocally = false
    /// Tracks a mute state we just requested from UI so CallKit's echo does not loop.
    private var requestedMute: Bool?

    public init(driver: any CallKitDriver, owner: VoiceAudioSession, diary: VoiceDiary? = nil) {
        self.driver = driver
        self.owner = owner
        self.diary = diary
        wire()
    }

    /// Whether a room mode uses CallKit (Calls and Meetings, never Walkie-Talkie).
    public nonisolated static func usesCallKit(for mode: RoomMode) -> Bool {
        mode == .call || mode == .meeting
    }

    /// Privacy-safe display label for the Lock Screen: never a room name, invite code, or callsign (`D-3`).
    public nonisolated static func title(for mode: RoomMode) -> String {
        switch mode {
        case .meeting: "HollerKey Meeting"
        default: "HollerKey Call"
        }
    }

    /// Starts a CallKit outgoing call session for a Call or Meeting.
    public func startCall(mode: RoomMode, muted: Bool = false) {
        guard Self.usesCallKit(for: mode) else { return }
        if activeCallID != nil { return }
        let uuid = UUID()
        activeCallID = uuid
        isOnHold = false
        isMuted = muted
        endingLocally = false
        requestedMute = nil
        diary?.note(.callKitStarted)
        driver.startCall(uuid: uuid, title: Self.title(for: mode))
        if muted {
            requestedMute = true
            driver.setMuted(uuid: uuid, muted: true)
        }
    }

    /// Ends the active CallKit call cleanly (when leaving voice or switching to Walkie-Talkie).
    public func endCall() {
        guard let uuid = activeCallID else { return }
        endingLocally = true
        activeCallID = nil
        isOnHold = false
        requestedMute = nil
        diary?.note(.callKitEnded)
        driver.endCall(uuid: uuid)
    }

    /// Synchronizes an in-app mute toggle with CallKit's Lock Screen button.
    public func syncMute(_ muted: Bool) {
        guard let uuid = activeCallID, isMuted != muted else { return }
        isMuted = muted
        requestedMute = muted
        driver.setMuted(uuid: uuid, muted: muted)
    }

    private func wire() {
        driver.onStartPerformed = { [weak self] uuid in
            guard let self, self.activeCallID == uuid else { return }
            self.owner.configureForCallKit()
            self.driver.reportConnected(uuid: uuid)
        }
        driver.onEndPerformed = { [weak self] uuid in
            guard let self else { return }
            let wasLocal = self.endingLocally
            self.endingLocally = false
            if self.activeCallID == uuid {
                self.activeCallID = nil
                self.isOnHold = false
            }
            if !wasLocal {
                self.diary?.note(.callKitEnded)
                self.onEndedBySystem?()
            }
        }
        driver.onMutePerformed = { [weak self] uuid, muted in
            guard let self, self.activeCallID == uuid else { return }
            self.isMuted = muted
            if self.requestedMute == muted {
                self.requestedMute = nil
                return
            }
            self.requestedMute = nil
            self.diary?.note(.callKitMuted(muted))
            self.onMuteChanged?(muted)
        }
        driver.onHoldPerformed = { [weak self] uuid, held in
            guard let self, self.activeCallID == uuid else { return }
            self.isOnHold = held
            self.diary?.note(.callKitHeld(held))
            self.onHoldChanged?(held)
        }
        driver.onAudioActivated = { [weak self] in
            self?.owner.callKitDidActivate()
        }
        driver.onAudioDeactivated = { [weak self] in
            self?.owner.callKitDidDeactivate()
        }
        driver.onReset = { [weak self] in
            guard let self else { return }
            let hadCall = self.activeCallID != nil
            self.activeCallID = nil
            self.isOnHold = false
            self.endingLocally = false
            self.requestedMute = nil
            if hadCall {
                self.diary?.note(.callKitEnded)
                self.onEndedBySystem?()
            }
        }
    }
}

#if os(iOS)
    /// Real iOS `CXProvider` + `CXCallController` driver (P5.4).
    /// Privacy-safe: `includesCallsInRecents = false`, `supportsVideo = false`, and generic
    /// `"HollerKey"` handle so nothing enters Phone Recents (`D-3`).
    /// Never touches the shared audio session directly — audio activation routes solely to
    /// `VoiceAudioSession.callKitDidActivate()` via `onAudioActivated`.
    @MainActor
    public final class SystemCallKitDriver: NSObject, CallKitDriver {
        public var onStartPerformed: (@MainActor (UUID) -> Void)?
        public var onEndPerformed: (@MainActor (UUID) -> Void)?
        public var onMutePerformed: (@MainActor (UUID, Bool) -> Void)?
        public var onHoldPerformed: (@MainActor (UUID, Bool) -> Void)?
        public var onAudioActivated: (@MainActor () -> Void)?
        public var onAudioDeactivated: (@MainActor () -> Void)?
        public var onReset: (@MainActor () -> Void)?

        private let provider: CXProvider
        private let controller = CXCallController()

        public override init() {
            let configuration = CXProviderConfiguration()
            configuration.includesCallsInRecents = false
            configuration.supportsVideo = false
            configuration.maximumCallsPerCallGroup = 1
            configuration.maximumCallGroups = 1
            configuration.supportedHandleTypes = [.generic]
            provider = CXProvider(configuration: configuration)
            super.init()
            provider.setDelegate(self, queue: .main)
        }

        public func startCall(uuid: UUID, title: String) {
            let handle = CXHandle(type: .generic, value: title)
            let start = CXStartCallAction(call: uuid, handle: handle)
            start.isVideo = false
            start.contactIdentifier = title
            controller.request(CXTransaction(action: start)) { _ in }
        }

        public func reportConnected(uuid: UUID) {
            provider.reportOutgoingCall(with: uuid, startedConnectingAt: nil)
            provider.reportOutgoingCall(with: uuid, connectedAt: Date())
        }

        public func endCall(uuid: UUID) {
            let end = CXEndCallAction(call: uuid)
            controller.request(CXTransaction(action: end)) { _ in }
        }

        public func setMuted(uuid: UUID, muted: Bool) {
            let mute = CXSetMutedCallAction(call: uuid, muted: muted)
            controller.request(CXTransaction(action: mute)) { _ in }
        }
    }

    extension SystemCallKitDriver: CXProviderDelegate {
        nonisolated public func providerDidReset(_ provider: CXProvider) {
            MainActor.assumeIsolated { onReset?() }
        }

        nonisolated public func provider(_ provider: CXProvider, perform action: CXStartCallAction) {
            let uuid = action.callUUID
            MainActor.assumeIsolated { onStartPerformed?(uuid) }
            action.fulfill()
        }

        nonisolated public func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
            let uuid = action.callUUID
            MainActor.assumeIsolated { onEndPerformed?(uuid) }
            action.fulfill()
        }

        nonisolated public func provider(_ provider: CXProvider, perform action: CXSetMutedCallAction) {
            let uuid = action.callUUID
            let muted = action.isMuted
            MainActor.assumeIsolated { onMutePerformed?(uuid, muted) }
            action.fulfill()
        }

        nonisolated public func provider(_ provider: CXProvider, perform action: CXSetHeldCallAction) {
            let uuid = action.callUUID
            let held = action.isOnHold
            MainActor.assumeIsolated { onHoldPerformed?(uuid, held) }
            action.fulfill()
        }

        nonisolated public func provider(_ provider: CXProvider, didActivate audioSession: AVAudioSession) {
            MainActor.assumeIsolated { onAudioActivated?() }
        }

        nonisolated public func provider(_ provider: CXProvider, didDeactivate audioSession: AVAudioSession) {
            MainActor.assumeIsolated { onAudioDeactivated?() }
        }
    }
#endif
