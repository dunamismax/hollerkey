import Foundation
import Testing

@testable import HollerKeyKit

/// The app's side of the meeting (P4.3b, on P2.4's protocol): hands, the host's controls,
/// the waiting lobby, mute all, being removed, and blocks and reports through the API.
@MainActor
@Suite struct MeetingTests {
    /// A harness in a meeting of three, this guest (`ref-1`, member 0) its host, with a
    /// screen on it and the debug build's silent voice.
    func meeting(hands: [Int] = [], host: Int = 0, waiting: [[String: Any]] = []) -> [String: Any] {
        var room = Harness.room(members: 3)
        var state = room["room"] as! [String: Any]
        state["mode"] = "meeting"
        state["floor"] = NSNull()
        state["hands"] = hands
        state["host"] = host
        state["waiting"] = waiting
        room["room"] = state
        return room
    }

    func setUp(_ first: [String: Any]? = nil) async -> (h: Harness, screen: RoomScreen, voice: SilentVoice) {
        let h = Harness()
        let voice = SilentVoice()
        let defaults = UserDefaults(suiteName: "MeetingTests-\(UUID().uuidString)")!
        let screen = RoomScreen(connection: h.connection, voice: voice, settings: defaults)
        h.connection.onMessage = { [unowned h] message in
            h.heard += 1
            screen.heard(message)
        }
        h.connection.enter(invite: "code-1")
        await eventually { h.socket.types == ["hello", "join"] && h.connection.connected }
        await h.say(Harness.welcome)
        await h.say(first ?? meeting())
        return (h, screen, voice)
    }

    /// A Call or a Meeting has no key: in voice, its microphone sends at once, as the
    /// page's (ios/voice-crossplay.sh's `call` found the app's producer paused for good).
    @Test func aCallAndAMeetingSendOnceInVoiceWithoutAKey() async {
        var call = meeting()
        var state = call["room"] as! [String: Any]
        state["mode"] = "call"
        call["room"] = state
        for first in [meeting(), call] {
            let (_, screen, voice) = await setUp(first)
            #expect(!screen.walkie)
            await screen.joinVoice(microphone: true)
            #expect(screen.inVoice)
            #expect(voice.sending)
            // Listening only sends nothing.
            screen.leaveVoice()
            await screen.joinVoice(microphone: false)
            #expect(!voice.sending)
        }
    }

    @Test func handsGoUpAndDownInOrderAndHFromAKeyboardRaisesOne() async {
        let (h, screen, _) = await setUp(meeting(hands: [2]))
        #expect(KeyboardKey("h") == .hand)
        #expect(screen.hands.map(\.member) == [2])
        #expect(!screen.handRaised)
        // H needs no voice, as the page's.
        screen.keyDown(.hand)
        await eventually { h.socket.types.last == "hand.raise" }
        await h.say(meeting(hands: [2, 0]))
        #expect(screen.handRaised)
        #expect(screen.handPlace(of: screen.me!) == 2)
        #expect(screen.hands.map(\.callsign) == ["Name 2", "Name 0"])
        screen.toggleHand()
        await eventually { h.socket.types.last == "hand.lower" }
        #expect(h.socket.sent.last == .handLower(HandLowerMessage(room: "r_one")))
    }

    @Test func theHostSendsEachControlForThisRoom() async {
        let (h, screen, _) = await setUp()
        #expect(screen.isHost)
        let c = h.connection
        c.dismissHand(member: 2)
        c.lock(true)
        c.setLobby(true)
        c.setMode(.call)
        c.muteAll()
        c.askUnmute(member: 1)
        c.kick(member: 2)
        c.makeHost(member: 1)
        c.admit(ref: "ref-9")
        c.decline(ref: "ref-8")
        await eventually { h.socket.sent.count == 12 }
        #expect(
            Array(h.socket.sent.dropFirst(2)) == [
                .handDismiss(HandDismissMessage(room: "r_one", member: 2)),
                .roomLock(RoomLockMessage(room: "r_one", locked: true)),
                .roomLobby(RoomLobbyMessage(room: "r_one", lobby: true)),
                .roomMode(RoomModeMessage(room: "r_one", mode: .call)),
                .muteAll(MuteAllMessage(room: "r_one")),
                .unmuteAsk(UnmuteAskMessage(room: "r_one", member: 1)),
                .memberKick(MemberKickMessage(room: "r_one", member: 2)),
                .hostTransfer(HostTransferMessage(room: "r_one", member: 1)),
                .lobbyAdmit(LobbyAdmitMessage(room: "r_one", ref: "ref-9")),
                .lobbyDecline(LobbyDeclineMessage(room: "r_one", ref: "ref-8")),
            ])
        // Handed on: someone else is host now.
        await h.say(meeting(host: 1))
        #expect(!screen.isHost)
    }

    @Test func theHostsMuteAllMutesTheMicrophoneAndAnUnmuteAskedOnlySaysSo() async {
        let (h, screen, voice) = await setUp()
        await screen.joinVoice(microphone: true)
        #expect(screen.inVoice && !voice.muted)
        await h.say(["type": "muted", "room": "r_one"])
        #expect(voice.muted)
        #expect(h.connection.notice?.text == RoomConnection.mutedByHost)
        await h.say(["type": "unmute.asked", "room": "r_one"])
        // Only the person's own gesture unmutes them.
        #expect(voice.muted)
        #expect(h.connection.notice?.text == RoomConnection.unmuteAsked)
        // Another room's says nothing here.
        await h.say(["type": "muted", "room": "r_other"])
        #expect(h.connection.notice?.text == RoomConnection.unmuteAsked)
    }

    @Test func aKnockWaitsInTheLobbyAndIsLetInOrTurnedDown() async {
        let h = Harness()
        h.connection.enter(invite: "code-1")
        await eventually { h.socket.types == ["hello", "join"] && h.connection.connected }
        await h.say(Harness.welcome)
        await h.say(["type": "waiting", "room": "r_one", "name": "Channel Kilo 27"])
        #expect(h.connection.waiting == "Channel Kilo 27")
        #expect(h.connection.room == nil)
        #expect(h.connection.ended == nil)
        // Let in: the room arrives and the wait ends.
        await h.say(meeting(host: 1))
        #expect(h.connection.waiting == nil)
        #expect(h.connection.room?.id == "r_one")

        let turned = Harness()
        turned.connection.enter(invite: "code-2")
        await eventually { turned.socket.types == ["hello", "join"] && turned.connection.connected }
        await turned.say(Harness.welcome)
        await turned.say(["type": "waiting", "room": "r_one", "name": "Channel Kilo 27"])
        await turned.say(["type": "left", "room": "r_one", "reason": "declined"])
        #expect(turned.connection.ended == .removed(RoomConnection.declined))
        #expect(turned.connection.waiting == nil)
    }

    @Test func removedByTheHostEndsTheRoomInThePagesWords() async {
        let (h, _, _) = await setUp()
        await h.say(["type": "left", "room": "r_one", "reason": "kicked"])
        #expect(h.connection.ended == .removed("The host removed you from this room."))
        #expect(h.connection.room == nil)
    }

    @Test func blocksAndReportsGoThroughTheAPIAndAreKept() async throws {
        let server = StandIn([
            .init(status: 200, body: #"{"relations":[{"ref":"ref-3","kind":"block"},{"ref":"ref-4","kind":"mute"}]}"#),
            .init(status: 204), .init(status: 204), .init(status: 204),
        ])
        let client = APIClient(
            server: Server(origin: "https://example.org")!, session: MemorySessionStore("cookie-1"),
            transport: server.transport)
        let connection = RoomConnection(client: client, makeSocket: { FakeSocket(request: $0) })
        let screen = RoomScreen(connection: connection, voice: SilentVoice())
        await screen.loadRelations()
        #expect(screen.blocked == ["ref-3"])
        try await screen.setBlocked(true, ref: "ref-2")
        try await screen.setBlocked(false, ref: "ref-3")
        #expect(screen.blocked == ["ref-2"])
        try await client.report(room: "r_one", ref: "ref-2")
        let sent = server.sent
        #expect(sent.map { "\($0.httpMethod!) \($0.url!.path)" } == [
            "GET /api/relations", "PUT /api/relations/ref-2", "DELETE /api/relations/ref-3", "POST /api/reports",
        ])
        #expect(String(decoding: sent[1].httpBody!, as: UTF8.self) == #"{"kind":"block"}"#)
        let report = try JSONSerialization.jsonObject(with: sent[3].httpBody!) as! [String: String]
        #expect(report == ["room": "r_one", "ref": "ref-2"])
    }

    @Test func mutedHereIsKeptAndPlaysAtNothingWithTheVolumeKept() {
        let defaults = UserDefaults(suiteName: "MeetingTests-\(UUID().uuidString)")!
        let preferences = VoicePreferences(defaults: defaults)
        preferences.setVolume(1.5, for: "ref-2")
        preferences.setMuted(true, for: "ref-2")
        #expect(preferences.gain(for: "ref-2") == 0)
        #expect(preferences.volume(for: "ref-2") == 1.5)
        let again = VoicePreferences(defaults: defaults)
        #expect(again.isMuted("ref-2"))
        again.setMuted(false, for: "ref-2")
        #expect(again.gain(for: "ref-2") == 1.5)
        #expect(!VoicePreferences(defaults: defaults).isMuted("ref-2"))
    }
}
