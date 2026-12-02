import Foundation
import Testing

@testable import HollerKeyKit

/// `RoomScreen` (P4.3a): the Walkie-Talkie screen's key on a room connection, with the
/// debug build's `SilentVoice` in place of the native engine (`P5.3`).
@MainActor
@Suite struct RoomScreenTests {
    final class Out {
        var cues: [Cue] = []
        var feels: [Feel] = []
    }

    /// A harness in a room of two (the app's guest is member 0, `ref-1`), a screen on it,
    /// and what the screen made heard and felt. `now` is the screen's clock.
    struct Setup {
        let h: Harness
        let screen: RoomScreen
        let voice: SilentVoice
        let out: Out
        let defaults: UserDefaults
    }

    static var now = Date(timeIntervalSince1970: 1_800_000_000)

    func setUp(holder: Int? = nil, inVoice: Bool = true) async -> Setup {
        let h = Harness()
        let voice = SilentVoice()
        let out = Out()
        let defaults = UserDefaults(suiteName: "RoomScreenTests-\(UUID().uuidString)")!
        let screen = RoomScreen(
            connection: h.connection, voice: voice, settings: defaults,
            cue: { out.cues.append($0) }, feel: { out.feels.append($0) }, clock: { RoomScreenTests.now })
        h.connection.onMessage = { [unowned h] message in
            h.heard += 1
            screen.heard(message)
        }
        h.connection.enter(invite: "code-1")
        await eventually { h.socket.types == ["hello", "join"] && h.connection.connected }
        await h.say(Harness.welcome)
        var room = Harness.room(members: 2)
        if let holder {
            var state = room["room"] as! [String: Any]
            state["floor"] = ["control": "single", "seconds": 60, "holder": holder, "left_ms": 42_000]
            room["room"] = state
        }
        await h.say(room)
        if inVoice { await screen.joinVoice(microphone: true) }
        return Setup(h: h, screen: screen, voice: voice, out: out, defaults: defaults)
    }

    func floorState(_ holder: Int?, left: Int? = nil) -> [String: Any] {
        [
            "type": "floor.state", "room": "r_one",
            "floor": [
                "control": "single", "seconds": 60, "holder": holder ?? NSNull(),
                "left_ms": (left ?? (holder == nil ? nil : 60_000)) ?? NSNull(),
            ] as [String: Any],
        ]
    }

    @Test func aHeldKeyClaimsTheFloorAndSendsOnlyOnceGranted() async {
        let s = await setUp()
        #expect(s.screen.callout == "Channel clear.")
        #expect(s.screen.keyLabel == RoomWords.KeyLabel(top: "Key", small: "Hold to talk"))
        s.screen.press()
        await eventually { s.h.socket.types.last == "floor.claim" }
        #expect(s.screen.talk == .waiting)
        #expect(!s.voice.sending)
        #expect(s.screen.keyLabel.small == "Asking…")
        await s.h.say(["type": "floor.granted", "room": "r_one", "left_ms": 60_000])
        await s.h.say(floorState(0))
        #expect(s.screen.transmitting)
        #expect(s.voice.sending)
        #expect(s.screen.callout == "You are on the air.")
        #expect(s.screen.secondsLeft(at: Self.now) == 60)
        #expect(s.screen.turnLeft(at: Self.now.addingTimeInterval(30)) == 0.5)
        #expect(s.out.cues == [.key])
        #expect(s.out.feels == [.keyDown])
        s.screen.release()
        await eventually { s.h.socket.types.last == "floor.release" }
        #expect(!s.voice.sending)
        #expect(s.out.cues == [.key, .roger])
        #expect(s.out.feels == [.keyDown, .keyUp])
        await s.h.say(floorState(nil))
        #expect(s.screen.secondsLeft(at: Self.now) == nil)
        #expect(s.screen.talk == .standby)
    }

    @Test func outOfVoiceTheKeyDoesNothing() async {
        let s = await setUp(inVoice: false)
        #expect(s.screen.keyLabel == RoomWords.KeyLabel(top: "Join", small: "Voice"))
        #expect(s.screen.callout == "Channel clear.")
        s.screen.press()
        s.screen.latch()
        try? await Task.sleep(for: .milliseconds(50))
        #expect(s.h.socket.types == ["hello", "join"])
        #expect(!s.screen.latched)
    }

    @Test func someoneElseOnTheAirThenBusy() async {
        let s = await setUp(holder: 1)
        #expect(s.screen.receiving)
        #expect(s.screen.talk == .receiving)
        #expect(s.screen.callout == "Name 1 is on the air.")
        #expect(s.screen.secondsLeft(at: Self.now) == 42)
        #expect(s.out.feels == [.receiveStart])
        s.screen.press()
        await eventually { s.h.socket.types.last == "floor.claim" }
        await s.h.say(["type": "floor.busy", "room": "r_one", "holder": 1])
        #expect(s.screen.busy)
        #expect(s.screen.callout == "Busy: Name 1 has the floor.")
        #expect(s.screen.keyLabel == RoomWords.KeyLabel(top: "Busy", small: "In use"))
        #expect(s.out.cues == [.busy])
        #expect(s.out.feels == [.receiveStart, .busy])
        s.screen.release()
        try? await Task.sleep(for: .milliseconds(50))
        // A refused claim is not released.
        #expect(s.h.socket.types.filter { $0 == "floor.release" }.isEmpty)
    }

    @Test func aLatchedKeyStaysDownUntilTappedAndTheSocketLetsItGo() async {
        let s = await setUp()
        s.screen.latch()
        await s.h.say(["type": "floor.granted", "room": "r_one", "left_ms": 60_000])
        s.screen.release()
        #expect(s.screen.latched)
        #expect(s.screen.transmitting)
        #expect(s.screen.keyLabel.small == "Latched · tap")
        s.screen.tap()
        #expect(!s.screen.latched)
        #expect(!s.screen.transmitting)
        s.screen.latch()
        await s.h.say(["type": "floor.granted", "room": "r_one", "left_ms": 60_000])
        #expect(s.voice.sending)
        s.screen.socketLost()
        #expect(!s.screen.latched)
        #expect(!s.screen.transmitting)
        #expect(!s.voice.sending)
    }

    /// A call takes the audio: the latched key goes up and the floor is released, and once
    /// the call is over the key keys up again (the cross-play's `interruption` found it
    /// stuck waiting, its floor forgotten as if the socket had dropped).
    @Test func anInterruptionReleasesTheFloorAndTheKeyWorksAfter() async {
        let s = await setUp()
        s.screen.latch()
        await s.h.say(["type": "floor.granted", "room": "r_one", "left_ms": 60_000])
        await s.h.say(floorState(0))
        #expect(s.voice.sending)
        s.screen.interrupted()
        await eventually { s.h.socket.types.last == "floor.release" }
        #expect(!s.screen.latched)
        #expect(!s.voice.sending)
        await s.h.say(floorState(nil))
        s.screen.latch()
        await eventually { s.h.socket.types.last == "floor.claim" }
        await s.h.say(["type": "floor.granted", "room": "r_one", "left_ms": 60_000])
        await s.h.say(floorState(0))
        #expect(s.screen.transmitting)
        #expect(s.screen.keyLabel.small == "Latched · tap")
    }

    @Test func tapModeIsKeptAndTapsOnAndOff() async {
        let s = await setUp()
        s.screen.toggle = true
        #expect(s.defaults.bool(forKey: RoomScreen.toggleKey))
        #expect(s.screen.keyLabel.small == "Tap to talk")
        s.screen.tap()
        await s.h.say(["type": "floor.granted", "room": "r_one", "left_ms": 60_000])
        #expect(s.screen.transmitting)
        s.screen.tap()
        #expect(!s.screen.transmitting)
        let again = RoomScreen(connection: s.h.connection, voice: s.voice, settings: s.defaults)
        #expect(again.toggle)
    }

    @Test func deafenedOrListeningTheKeyIsDeadAndBeepsCanBeTurnedOff() async {
        let s = await setUp()
        s.screen.earcons = false
        s.screen.latch()
        await s.h.say(["type": "floor.granted", "room": "r_one", "left_ms": 60_000])
        #expect(s.out.cues.isEmpty)
        #expect(s.out.feels == [.keyDown])
        s.screen.toggleDeafen()
        #expect(!s.screen.transmitting)
        #expect(!s.screen.canTalk)
        #expect(s.screen.keyLabel == RoomWords.KeyLabel(top: "Deaf", small: "Hear to talk"))
        #expect(s.screen.voiceState(of: s.screen.me!) == .deafened)
        s.screen.toggleDeafen()
        s.screen.toggleListening()
        #expect(s.screen.keyLabel == RoomWords.KeyLabel(top: "Listen", small: "Only"))
        #expect(s.screen.voiceState(of: s.screen.me!) == .listening)
        s.screen.press()
        try? await Task.sleep(for: .milliseconds(50))
        #expect(s.h.socket.types.filter { $0 == "floor.claim" }.count == 1)
    }

    @Test func aRefusedJoinIsSaidInWords() async {
        let h = Harness()
        let voice = NoVoice()
        let screen = RoomScreen(connection: h.connection, voice: voice)
        h.connection.onMessage = { [unowned h] message in
            h.heard += 1
            screen.heard(message)
        }
        await h.entered()
        await screen.joinVoice(microphone: true)
        #expect(voice.failure == NoVoice.notYet)
        #expect(!screen.inVoice)
    }

    @Test func keyboardKeysAsThePageReadsThem() async {
        #expect(KeyboardKey(" ") == .talk)
        #expect(KeyboardKey("V") == .talk)
        #expect(KeyboardKey("d") == .deafen)
        #expect(KeyboardKey("M") == .mute)
        #expect(KeyboardKey("x") == nil)
        let s = await setUp()
        s.screen.keyDown(.talk)
        await eventually { s.h.socket.types.last == "floor.claim" }
        await s.h.say(["type": "floor.granted", "room": "r_one", "left_ms": 60_000])
        #expect(s.screen.transmitting)
        s.screen.keyUp(.talk)
        #expect(!s.screen.transmitting)
        // M mutes only in a Call; in a channel it does nothing.
        s.screen.keyDown(.mute)
        #expect(!s.voice.muted)
        s.screen.keyDown(.deafen)
        #expect(s.voice.deafened)
        s.screen.keyDown(.talk)
        try? await Task.sleep(for: .milliseconds(50))
        #expect(s.h.socket.types.filter { $0 == "floor.claim" }.count == 1)
    }

    @Test func hostBreakInTakesTheFloorAndLatchesTransmission() async {
        let s = await setUp()
        // Someone else holds the floor; as host (member 0), breakIn takes it and latches TX.
        await s.h.say(floorState(1))
        #expect(s.screen.canHostBreakIn)
        s.screen.breakIn()
        await eventually { s.h.socket.types.last == "floor.break_in" }
        await s.h.say(["type": "floor.granted", "room": "r_one", "left_ms": 60_000])
        await s.h.say(floorState(0))
        #expect(s.screen.transmitting)
        #expect(s.screen.latched)
        #expect(!s.screen.canHostBreakIn)
        s.screen.tap()
        await eventually { s.h.socket.types.last == "floor.release" }
        #expect(!s.screen.transmitting)
    }
}
