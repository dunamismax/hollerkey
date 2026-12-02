import Foundation
import Testing

@testable import HollerKeyKit

/// Background audio, CallKit, route changes, headset media buttons, and Action Button
/// App Intents (`P5.4`): every state machine verified deterministically on macOS without
/// a simulator.
@MainActor
struct BackgroundAndCallKitTests {
    final class FakeSession: AudioSessionControl {
        var calls: [String] = []
        var route: AudioRoute = .speaker

        func set(_ mode: AudioMode) throws { calls.append("set \(mode)") }
        func setActive(_ active: Bool) throws { calls.append("active \(active)") }
        func setInputMuted(_ muted: Bool) throws { calls.append("inputMuted \(muted)") }
        func currentRoute() -> AudioRoute { route }
        func setSpeakerOverride(_ on: Bool) throws { calls.append("speakerOverride \(on)") }
    }

    final class FakeCallKitDriver: CallKitDriver {
        var onStartPerformed: (@MainActor (UUID) -> Void)?
        var onEndPerformed: (@MainActor (UUID) -> Void)?
        var onMutePerformed: (@MainActor (UUID, Bool) -> Void)?
        var onHoldPerformed: (@MainActor (UUID, Bool) -> Void)?
        var onAudioActivated: (@MainActor () -> Void)?
        var onAudioDeactivated: (@MainActor () -> Void)?
        var onReset: (@MainActor () -> Void)?

        var started: [(UUID, String)] = []
        var ended: [UUID] = []
        var muted: [(UUID, Bool)] = []
        var connected: [UUID] = []

        func startCall(uuid: UUID, title: String) { started.append((uuid, title)) }
        func endCall(uuid: UUID) { ended.append(uuid) }
        func setMuted(uuid: UUID, muted: Bool) { self.muted.append((uuid, muted)) }
        func reportConnected(uuid: UUID) { connected.append(uuid) }
    }

    final class FakeRemoteCommands: RemoteCommandBinding {
        var enabledTitle: String?
        var disabledCount = 0
        var onToggle: (@MainActor () -> Void)?

        func enable(title: String, onToggle: @escaping @MainActor () -> Void) {
            enabledTitle = title
            self.onToggle = onToggle
        }

        func disable() {
            enabledTitle = nil
            onToggle = nil
            disabledCount += 1
        }

        func press() { onToggle?() }
    }

    @Test func callKitActivatesAudioSolelyThroughVoiceAudioSession() throws {
        let fake = FakeSession()
        let owner = VoiceAudioSession(control: fake)
        let diary = VoiceDiary()
        owner.diary = diary
        let driver = FakeCallKitDriver()
        let callKit = CallController(driver: driver, owner: owner, diary: diary)

        var activations = 0
        var pauses = 0
        var resumes = 0
        owner.onCallKitActivated = { activations += 1 }
        owner.onPause = { pauses += 1 }
        owner.onResume = { resumes += 1 }

        // Preparing for CallKit configures category/mode WITHOUT calling setActive(true).
        try owner.prepareForCallKit(microphone: true)
        #expect(owner.mode == .voice)
        #expect(owner.callKitManaged)
        #expect(!owner.callKitActivated)
        #expect(fake.calls == ["set voice"])

        // Starting a Call uses privacy-safe generic title (never room name/code).
        callKit.startCall(mode: .call, muted: false)
        let uuid = try #require(callKit.activeCallID)
        #expect(driver.started.count == 1)
        #expect(driver.started[0].1 == "HollerKey Call")

        // CXStartCallAction configures category and reports connected, still no setActive(true).
        driver.onStartPerformed?(uuid)
        #expect(driver.connected == [uuid])
        #expect(fake.calls == ["set voice", "set voice"])

        // provider(_:didActivate:) notifies VoiceAudioSession.
        driver.onAudioActivated?()
        #expect(owner.callKitActivated)
        #expect(activations == 1)
        #expect(resumes == 1)

        // Incoming cellular call deactivates CallKit audio: pauses without leaving.
        driver.onAudioDeactivated?()
        #expect(!owner.callKitActivated)
        #expect(owner.interrupted)
        #expect(pauses == 1)
        #expect(owner.mode == .voice)

        // Cellular call ends: provider(_:didActivate:) resumes cleanly.
        driver.onAudioActivated?()
        #expect(owner.callKitActivated)
        #expect(!owner.interrupted)
        #expect(activations == 2)
        #expect(resumes == 2)

        // Ending call leaves CallKit and resets session to ambient without conflicting setActive(false).
        callKit.endCall()
        owner.leaveVoice()
        #expect(callKit.activeCallID == nil)
        #expect(driver.ended == [uuid])
        #expect(owner.mode == .ambient)
        #expect(!owner.callKitManaged)
        #expect(!fake.calls.contains("active true"))
        #expect(!fake.calls.contains("active false"))
    }

    @Test func callKitWalkieTalkieSkippedAndMuteHoldEndSyncCleanly() throws {
        let fake = FakeSession()
        let owner = VoiceAudioSession(control: fake)
        let driver = FakeCallKitDriver()
        let callKit = CallController(driver: driver, owner: owner)

        // Walkie-Talkie channels do not use CallKit.
        #expect(!CallController.usesCallKit(for: .walkieTalkie))
        #expect(CallController.usesCallKit(for: .call))
        #expect(CallController.usesCallKit(for: .meeting))
        callKit.startCall(mode: .walkieTalkie)
        #expect(callKit.activeCallID == nil)

        var muteEvents: [Bool] = []
        var holdEvents: [Bool] = []
        var systemEnds = 0
        callKit.onMuteChanged = { muteEvents.append($0) }
        callKit.onHoldChanged = { holdEvents.append($0) }
        callKit.onEndedBySystem = { systemEnds += 1 }

        callKit.startCall(mode: .meeting)
        let uuid = try #require(callKit.activeCallID)
        #expect(driver.started.last?.1 == "HollerKey Meeting")

        // In-app mute syncs to CallKit without looping back into onMuteChanged.
        callKit.syncMute(true)
        #expect(driver.muted.count == 1)
        #expect(driver.muted[0].1 == true)
        driver.onMutePerformed?(uuid, true)
        #expect(muteEvents.isEmpty)

        // Lock Screen / AirPods unmute invokes onMuteChanged.
        driver.onMutePerformed?(uuid, false)
        #expect(muteEvents == [false])
        #expect(!callKit.isMuted)

        // Incoming cellular call hold/unhold.
        driver.onHoldPerformed?(uuid, true)
        #expect(callKit.isOnHold)
        driver.onHoldPerformed?(uuid, false)
        #expect(!callKit.isOnHold)
        #expect(holdEvents == [true, false])

        // Lock Screen End button triggers onEndedBySystem.
        driver.onEndPerformed?(uuid)
        #expect(callKit.activeCallID == nil)
        #expect(systemEnds == 1)
    }

    @Test func inputMutedStandbyAndRouteChangesAcrossHeadsets() throws {
        let fake = FakeSession()
        let owner = VoiceAudioSession(control: fake)
        var routes: [AudioRoute] = []
        var externalMutes: [Bool] = []
        owner.onRouteChanged = { routes.append($0) }
        owner.onExternalMute = { externalMutes.append($0) }

        try owner.enterVoice(microphone: true)
        fake.calls = []

        // Low-power standby when unkeyed, live when transmitting.
        owner.setInputMuted(true)
        #expect(owner.inputMuted)
        #expect(fake.calls == ["inputMuted true"])
        // Echo of our own mute request is ignored as an external mute.
        owner.handle(.externalInputMute(true))
        #expect(externalMutes.isEmpty)

        // External AirPods stem gesture unmuting fires onExternalMute.
        owner.handle(.externalInputMute(false))
        #expect(externalMutes == [false])
        #expect(!owner.inputMuted)

        // Route changes: AirPods connect -> clears override, updates route to .bluetooth.
        fake.calls = []
        fake.route = .bluetooth
        owner.handle(.routeChanged(reason: "new device", output: "BluetoothHFP"))
        #expect(owner.route == .bluetooth)
        #expect(fake.calls == ["speakerOverride false"])

        // Wired headphones connected.
        fake.route = .headphones
        owner.handle(.routeChanged(reason: "new device", output: "Headphones"))
        #expect(owner.route == .headphones)

        // Headphones unplugged -> falls back to speaker, never leaves voice.
        fake.route = .speaker
        owner.handle(.routeChanged(reason: "device gone", output: "Speaker"))
        owner.handle(.routeLost)
        #expect(owner.route == .speaker)
        #expect(owner.mode == .voice)
        #expect(routes == [.bluetooth, .headphones, .speaker])
    }

    @Test func headsetMediaButtonTogglesPTTAndMuteAndReleasesOnLeave() {
        let binding = FakeRemoteCommands()
        let diary = VoiceDiary()
        let headset = HeadsetControls(binding: binding, diary: diary)
        var toggles = 0

        headset.activate(walkie: true) { toggles += 1 }
        #expect(headset.active)
        #expect(binding.enabledTitle == "HollerKey")
        binding.press()
        #expect(toggles == 1)
        #expect(diary.entries.last?.note == .headsetAction("toggle transmit"))

        // Switching room mode updates action label without dropping binding.
        headset.update(walkie: false)
        binding.press()
        #expect(toggles == 2)
        #expect(diary.entries.last?.note == .headsetAction("toggle mute"))

        // Leaving voice disables remote commands so Music/Podcasts reclaims buttons.
        headset.deactivate()
        #expect(!headset.active)
        #expect(binding.enabledTitle == nil)
        #expect(binding.disabledCount == 1)
    }

    @Test func actionButtonIntentsControlRoomAndSavedPresets() async throws {
        let dial = ChannelDial(store: MemoryDialStore())
        let server = try #require(Server(origin: "https://hollerkey.com"))
        let savedLink = RoomLink(server: server, code: "AbCdEfGhIjKlMnOp", secret: .none)
        dial.save(savedLink, label: "Trail Crew", mode: .walkieTalkie)

        let router = AppActionRouter(dial: dial)
        // Out of voice: clear refusal.
        #expect(!router.toggleTransmit().ok)
        #expect(!router.toggleDeafen().ok)

        // Empty slot vs saved slot (cold-launch queued until openLink is registered).
        #expect(!router.openPreset(slot: 1).ok)
        let opened = router.openPreset(slot: 0)
        #expect(opened.ok)
        #expect(router.pendingLink == savedLink)
        var delivered: [RoomLink] = []
        router.openLink = { delivered.append($0) }
        router.flushPending()
        #expect(delivered == [savedLink])
        #expect(router.pendingLink == nil)

        // Live Walkie-Talkie room: Action Button latches/unlatches and keeps socket alive in background.
        let (connection, getSocket) = RoomHarness.make()
        let voice = SilentVoice()
        let screen = RoomScreen(connection: connection, voice: voice)
        router.register(screen: screen)
        connection.enter(invite: "AbCdEfGhIjKlMnOp")
        await eventually { getSocket() != nil }
        let socket = try #require(getSocket())
        socket.deliver(["type": "welcome", "protocol": 1, "ref": "g_me", "callsign": "Alpha 1"])
        socket.deliver([
            "type": "room",
            "room": [
                "id": "r_1", "name": "Channel Kilo 27", "mode": "walkie_talkie", "persistent": false, "direct": false,
                "status": "open", "capacity": 50, "expires_at": NSNull(), "host": 0,
                "floor": ["control": "single", "seconds": 60, "holder": NSNull(), "left_ms": NSNull()],
                "members": [["member": 0, "ref": "g_me", "callsign": "Alpha 1"]],
                "locked": false, "lobby": false, "hands": [Int](), "waiting": [[String: Any]](),
            ] as [String: Any],
        ])
        await eventually { connection.room != nil }
        let room = try #require(connection.room)
        screen.heard(.room(RoomMessage(room: room)))
        await screen.joinVoice(microphone: true)
        #expect(connection.keepsConnectedInBackground)

        // Backgrounding while in voice keeps the room socket open (not suspended!).
        connection.phase(.background)
        #expect(!connection.suspended)
        #expect(connection.status == .open)

        // Toggle transmit latches PTT on, then unlatches off.
        #expect(router.toggleTransmit().ok)
        #expect(screen.latched)
        #expect(router.toggleTransmit().ok)
        #expect(!screen.latched)

        // Explicit latch / unlatch and deafen.
        #expect(router.setLatch(true).ok)
        #expect(screen.latched)
        #expect(router.setLatch(false).ok)
        #expect(!screen.latched)
        #expect(router.toggleDeafen().ok)
        #expect(voice.deafened)
        #expect(router.toggleDeafen().ok)
        #expect(!voice.deafened)

        // Leaving voice drops keepsConnectedInBackground so backgrounding suspends the socket.
        screen.leaveVoice()
        #expect(!connection.keepsConnectedInBackground)
        connection.phase(.background)
        #expect(connection.suspended)
    }
}

/// Minimal room harness reusing `FakeSocket` so AppActionRouter tests stay fast and isolated.
@MainActor
private enum RoomHarness {
    static func make() -> (RoomConnection, () -> FakeSocket?) {
        let server = Server(origin: "https://example.org")!
        let client = APIClient(server: server) { request in
            let url = request.url!
            let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!
            let body = Data(#"{"ref":"g_me","callsign":"Alpha 1","created":false}"#.utf8)
            return (body, response)
        }
        final class Box: @unchecked Sendable { var socket: FakeSocket? }
        let box = Box()
        let connection = RoomConnection(client: client, makeSocket: { request in
            let s = FakeSocket(request: request)
            box.socket = s
            return s
        })
        return (connection, { box.socket })
    }
}
