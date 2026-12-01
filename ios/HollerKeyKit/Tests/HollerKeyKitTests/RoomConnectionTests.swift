import Foundation
import Testing

@testable import HollerKeyKit

/// A socket the test drives: what the app sent, and what the server says next
/// (RiverMind Poker's, with the close code the server ends it with).
final class FakeSocket: RoomSocket, @unchecked Sendable {
    let request: URLRequest
    private let lock = NSLock()
    private var _sent: [String] = []
    private var queued: [Result<String, any Error>] = []
    private var waiting: CheckedContinuation<String, any Error>?
    private var _closed = false
    private var _closeCode: Int?

    init(request: URLRequest) { self.request = request }

    var texts: [String] { lock.withLock { _sent } }
    var sent: [ClientMessage] { texts.map { try! JSONDecoder().decode(ClientMessage.self, from: Data($0.utf8)) } }
    var types: [String] {
        texts.map { (try! JSONSerialization.jsonObject(with: Data($0.utf8)) as! [String: Any])["type"] as! String }
    }
    var closed: Bool { lock.withLock { _closed } }
    var closeCode: Int? { lock.withLock { _closeCode } }

    func open() async throws {}

    /// A closed socket sends nothing, as a cancelled `URLSessionWebSocketTask` does.
    func send(_ text: String) async throws {
        try lock.withLock {
            if _closed { throw URLError(.cancelled) }
            _sent.append(text)
        }
    }

    func receive() async throws -> String {
        try await withCheckedThrowingContinuation { continuation in
            lock.lock()
            if !queued.isEmpty {
                let next = queued.removeFirst()
                lock.unlock()
                continuation.resume(with: next)
            } else {
                waiting = continuation
                lock.unlock()
            }
        }
    }

    func close() {
        lock.withLock { _closed = true }
        finish(.failure(URLError(.cancelled)))
    }

    /// The server sends `text`, a JSON message.
    func deliver(_ text: String) { finish(.success(text)) }

    func deliver(_ message: [String: Any]) {
        deliver(String(decoding: try! JSONSerialization.data(withJSONObject: message), as: UTF8.self))
    }

    /// The connection drops under the app, or the server closes it with `code`.
    func drop(code: Int? = nil) {
        lock.withLock { _closeCode = code }
        finish(.failure(URLError(.networkConnectionLost)))
    }

    private func finish(_ result: Result<String, any Error>) {
        lock.lock()
        if let waiting {
            self.waiting = nil
            lock.unlock()
            waiting.resume(with: result)
        } else {
            queued.append(result)
            lock.unlock()
        }
    }
}

/// Timers the test fires by hand.
@MainActor
final class ManualScheduler {
    struct Timer {
        let seconds: Double
        let work: @MainActor () -> Void
        var cancelled = false
    }
    private(set) var timers: [Timer] = []

    var scheduler: Scheduler {
        { [self] seconds, work in
            let index = timers.count
            timers.append(Timer(seconds: seconds, work: work))
            return { [self] in timers[index].cancelled = true }
        }
    }

    var pending: [Double] { timers.filter { !$0.cancelled }.map(\.seconds) }

    /// Runs every timer still pending, in the order they were set.
    func fire() {
        for index in timers.indices where !timers[index].cancelled {
            timers[index].cancelled = true
            timers[index].work()
        }
    }
}

/// Waits until `condition` holds, for at most `seconds`: bounded by time, never only by
/// turns of the loop (AGENTS.md section 9). It returns as soon as the condition holds.
@MainActor
func eventually(_ seconds: Double = 15, _ condition: @MainActor () -> Bool) async {
    let end = Date().addingTimeInterval(seconds)
    while !condition() && Date() < end { try? await Task.sleep(for: .milliseconds(2)) }
    #expect(condition())
}

final class Sockets: @unchecked Sendable {
    private let lock = NSLock()
    private var list: [FakeSocket] = []
    func add(_ socket: FakeSocket) { lock.withLock { list.append(socket) } }
    var all: [FakeSocket] { lock.withLock { list } }
}

/// A server that answers every `POST /api/session` with the same guest, and counts them.
func guestServer() -> StandIn {
    let session = #"{"ref":"ref-1","callsign":"Echo Heron 42","created":false}"#
    return StandIn(Array(repeating: .init(status: 200, body: session), count: 50))
}

@MainActor
final class Harness {
    let sockets = Sockets()
    let sessions = guestServer()
    let memory = MemoryRoomMemory()
    let clock = ManualScheduler()
    let connection: RoomConnection
    /// How many server messages the connection has taken in.
    var heard = 0

    init() {
        let client = APIClient(
            server: Server(origin: "https://example.org")!, session: MemorySessionStore("cookie-1"),
            transport: sessions.transport)
        let made = sockets
        connection = RoomConnection(
            client: client,
            makeSocket: { request in
                let socket = FakeSocket(request: request)
                made.add(socket)
                return socket
            },
            memory: memory, schedule: clock.scheduler)
        connection.onMessage = { [unowned self] _ in heard += 1 }
    }

    /// The newest socket, or until the first is made (after the session answers) a stand-in
    /// that has sent nothing, so a test waiting for its messages waits on.
    var socket: FakeSocket {
        sockets.all.last ?? Self.none
    }

    private static let none = FakeSocket(request: URLRequest(url: URL(string: "wss://example.org/none")!))

    var count: Int { sockets.all.count }

    /// The server says `message`; waits until the connection has taken it in.
    func say(_ message: [String: Any]) async {
        let before = heard
        socket.deliver(message)
        await eventually { heard == before + 1 }
    }

    func say(_ text: String) async {
        let before = heard
        socket.deliver(text)
        await eventually { heard == before + 1 }
    }

    static let welcome: [String: Any] = ["type": "welcome", "protocol": 1, "ref": "ref-1", "callsign": "Echo Heron 42"]

    static func room(_ id: String = "r_one", members: Int = 1) -> [String: Any] {
        [
            "type": "room",
            "room": [
                "id": id, "name": "Channel Kilo 27", "mode": "walkie_talkie", "persistent": false, "direct": false,
                "status": "open", "capacity": 50, "expires_at": NSNull(), "host": 0,
                "floor": ["control": "single", "seconds": 60, "holder": NSNull(), "left_ms": NSNull()],
                "members": (0..<members).map { ["member": $0, "ref": "ref-\($0 + 1)", "callsign": "Name \($0)"] },
                "locked": false, "lobby": false, "hands": [Int](), "waiting": [[String: Any]](),
            ] as [String: Any],
        ]
    }

    /// Enters through `invite` and waits for hello and join, then the room.
    func entered(_ invite: String = "code-1", room: String = "r_one") async {
        connection.enter(invite: invite)
        await eventually { count > 0 && socket.types == ["hello", "join"] && connection.connected }
        await say(Self.welcome)
        await say(Self.room(room))
    }
}

/// `RoomConnection` (P4.2): the page's socket state machine with RiverMind's rejoin.
@MainActor
@Suite struct RoomConnectionTests {
    @Test func backoffDoublesToEightSeconds() {
        #expect((0..<6).map(RoomConnection.backoff) == [1, 2, 4, 8, 8, 8])
        #expect(RoomConnection.backoff(1_000) == 8)
    }

    @Test func itSaysHelloAndJoinsThroughTheInviteThenRemembersTheRoom() async {
        let h = Harness()
        await h.entered()
        #expect(h.socket.sent == [.hello(.first), .join(JoinMessage(room: nil, invite: "code-1"))])
        #expect(h.socket.request.url?.absoluteString == "wss://example.org/ws")
        #expect(h.socket.request.value(forHTTPHeaderField: "Cookie") == "hk_session=cookie-1")
        #expect(h.connection.status == .open)
        #expect(h.connection.guest?.callsign == "Echo Heron 42")
        #expect(h.connection.room?.id == "r_one")
        #expect(h.memory.room(for: "code-1") == "r_one")
    }

    /// A guest's first socket carries the cookie the session answer set: the handshake is
    /// made after the session, not before (found recording build 1's session, P4.3a; before,
    /// a first-time guest's socket went with no cookie and was refused once).
    @Test func aFirstTimeGuestsSocketCarriesTheCookieTheSessionSet() async {
        let session = #"{"ref":"ref-1","callsign":"Echo Heron 42","created":true}"#
        let server = StandIn([.init(status: 200, body: session, headers: ["Set-Cookie": "hk_session=new-1; Path=/; HttpOnly"])])
        let sockets = Sockets()
        let connection = RoomConnection(
            client: APIClient(server: Server(origin: "https://example.org")!, session: MemorySessionStore(), transport: server.transport),
            makeSocket: { request in
                let socket = FakeSocket(request: request)
                sockets.add(socket)
                return socket
            },
            schedule: ManualScheduler().scheduler)
        connection.enter(invite: "code-1")
        await eventually { sockets.all.first?.types == ["hello", "join"] }
        #expect(server.sent.map { $0.url?.path() } == ["/api/session"])
        #expect(sockets.all.count == 1)
        #expect(sockets.all.first?.request.value(forHTTPHeaderField: "Cookie") == "hk_session=new-1")
    }

    /// The session is asked for once before the first socket of a room, as the page asks
    /// before its socket: without it a first-time guest's socket is refused (found in the
    /// Simulator, P4.2). A rejoin after a drop does not ask again.
    @Test func theSessionComesBeforeTheSocket() async {
        let h = Harness()
        await h.entered()
        #expect(h.sessions.sent.map { $0.url!.path } == ["/api/session"])
        h.socket.drop()
        await eventually { h.connection.status == .closed }
        h.clock.fire()
        await eventually { h.count == 2 && h.socket.types == ["hello", "join"] }
        #expect(h.sessions.sent.count == 1)
    }

    /// A socket told its session ended makes the guest again once and joins again; told
    /// twice in a row, the connection stops and says so in the app's words.
    @Test func anEndedSessionIsMadeAgainOnce() async {
        let h = Harness()
        await h.entered()
        await h.say(["type": "error", "code": "unauthorized", "message": "Your session has ended. Reload the page to start a new one."])
        await eventually { h.count == 2 && h.socket.types == ["hello", "join"] }
        #expect(h.sessions.sent.count == 2)
        #expect(h.sockets.all[0].closed)
        #expect(h.socket.sent[1] == .join(JoinMessage(room: "r_one", invite: nil)))
        await h.say(["type": "error", "code": "unauthorized", "message": "Your session has ended. Reload the page to start a new one."])
        #expect(h.connection.ended == .unauthorized(RoomConnection.sessionEnded))
        #expect(h.count == 2)
    }

    @Test func aDroppedSocketRejoinsByTheRoomsIdWithBackoff() async {
        let h = Harness()
        await h.entered()
        h.socket.drop()
        await eventually { h.connection.status == .closed }
        #expect(h.clock.pending == [1])
        #expect(h.connection.room?.id == "r_one")  // shown while it comes back
        h.clock.fire()
        await eventually { h.count == 2 && h.socket.types == ["hello", "join"] }
        #expect(h.socket.sent[1] == .join(JoinMessage(room: "r_one", invite: nil)))
        // It fails again before the room comes back: 2 seconds, then 4.
        h.socket.drop()
        await eventually { h.clock.pending == [2] }
        h.clock.fire()
        await eventually { h.count == 3 }
        h.socket.drop()
        await eventually { h.clock.pending == [4] }
        h.clock.fire()
        await eventually { h.count == 4 }
        await h.say(Harness.welcome)
        await h.say(Harness.room())
        #expect(h.connection.retries == 0)
        #expect(h.connection.status == .open)
    }

    @Test func aRoomThatForgotTheGuestIsJoinedThroughTheInvite() async {
        let h = Harness()
        h.memory.save(room: "r_gone", for: "code-1")
        h.connection.enter(invite: "code-1")
        await eventually { h.count > 0 && h.socket.types == ["hello", "join"] }
        #expect(h.socket.sent[1] == .join(JoinMessage(room: "r_gone", invite: nil)))
        await h.say(Harness.welcome)
        await h.say(["type": "error", "code": "not_found", "message": "That room is not open."])
        await eventually { h.socket.types.count == 3 }
        #expect(h.socket.sent[2] == .join(JoinMessage(room: nil, invite: "code-1")))
        #expect(h.memory.room(for: "code-1") == nil)
        #expect(h.connection.ended == nil)
        // The invite opens nothing either: the connection stops, in the server's words.
        await h.say(["type": "error", "code": "not_found", "message": "That invite opens no room."])
        #expect(h.connection.ended == .notFound("That invite opens no room."))
        #expect(h.socket.closed)
        #expect(h.clock.pending.isEmpty)
    }

    @Test func aFullRoomStops() async {
        let h = Harness()
        h.connection.enter(invite: "code-1")
        await eventually { h.count > 0 && h.socket.types == ["hello", "join"] }
        await h.say(["type": "error", "code": "room_full", "message": "That room is full."])
        #expect(h.connection.ended == .full("That room is full."))
    }

    @Test func leavingSendsTheLeaveBeforeTheSocketCloses() async {
        let h = Harness()
        await h.entered()
        h.connection.leave()
        await eventually { h.socket.closed }
        #expect(h.socket.types == ["hello", "join", "leave"])
        #expect(h.connection.ended == .left)
        #expect(h.connection.room == nil)
        #expect(h.memory.room(for: "code-1") == nil)
        #expect(h.clock.pending.isEmpty)
    }

    @Test func aBurnedIdentityIsNotRejoined() async {
        let h = Harness()
        await h.entered()
        h.socket.drop(code: 4401)
        await eventually { h.connection.ended != nil }
        #expect(h.connection.ended == .unauthorized(RoomConnection.burned))
        #expect(h.clock.pending.isEmpty)
        #expect(h.count == 1)
    }

    @Test func theBackgroundLetsGoAndTheForegroundRejoins() async {
        let h = Harness()
        await h.entered()
        h.connection.phase(.inactive)
        #expect(!h.socket.closed)
        h.connection.phase(.background)
        await eventually { h.socket.closed }
        #expect(h.connection.suspended)
        #expect(h.connection.status == .idle)
        h.connection.phase(.active)
        await eventually { h.count == 2 && h.socket.types == ["hello", "join"] }
        #expect(h.socket.sent[1] == .join(JoinMessage(room: "r_one", invite: nil)))
        // Voice keeps it connected.
        h.connection.keepsConnectedInBackground = true
        h.connection.phase(.background)
        #expect(!h.socket.closed)
    }

    @Test func aNewNetworkPathRejoinsAtOnce() async {
        let h = Harness()
        await h.entered()
        h.connection.networkChanged()
        await eventually { h.count == 2 && h.socket.types == ["hello", "join"] }
        #expect(h.sockets.all[0].closed)
        #expect(h.clock.pending.isEmpty)
    }

    @Test func theFloorAndRefusalsAreTheRooms() async {
        let h = Harness()
        await h.entered()
        #expect(h.connection.claimFloor())
        await eventually { h.socket.types.last == "floor.claim" }
        await h.say([
            "type": "floor.state", "room": "r_one",
            "floor": ["control": "single", "seconds": 60, "holder": 0, "left_ms": 60000],
        ])
        #expect(h.connection.room?.floor?.holder == 0)
        // Another room's floor is not this one's.
        await h.say([
            "type": "floor.state", "room": "r_other",
            "floor": ["control": "open", "seconds": 60, "holder": NSNull(), "left_ms": NSNull()],
        ])
        #expect(h.connection.room?.floor?.control == .single)
        await h.say(["type": "error", "code": "not_allowed", "message": "Only the host may do that."])
        #expect(h.connection.notice?.text == "Only the host may do that.")
        #expect(h.connection.ended == nil)
        // A message this build does not know is kept whole and changes nothing.
        await h.say(["type": "aurora", "room": "r_one"])
        #expect(h.connection.room?.id == "r_one")
    }
}

/// The room connection against `session.json` (P4.2): each recorded socket of the real
/// room server's scripted session replayed through `RoomConnection`. What the app sends
/// is what the page sent at each point, and what it shows after each server message is
/// what that message says.
@MainActor
@Suite struct RoomConnectionSessionTests {
    struct Recording: Decodable {
        struct Said: Decodable {
            let from: String
            let type: String
            let json: JSONValue
        }
        let sockets: [String: [Said]]
    }

    static let recording: Recording = try! JSONDecoder().decode(
        Recording.self, from: Data(contentsOf: fixtures.appending(path: "session.json")))

    static func text(_ value: JSONValue) -> String {
        String(decoding: try! JSONEncoder().encode(value), as: UTF8.self)
    }

    @Test(arguments: ["alpha", "bravo"]) func replay(_ name: String) async throws {
        let said = try #require(Self.recording.sockets[name])
        let h = Harness()
        // The maker comes back by the room's id; the other joins through the invite.
        let firstJoin = try JSONDecoder().decode(JoinMessage.self, from: Data(Self.text(said[2].json).utf8))
        let invite = firstJoin.invite ?? "code-1"
        if let room = firstJoin.room { h.memory.save(room: room, for: invite) }
        h.connection.enter(invite: invite)
        var expectedSent = 0
        var left = false
        for (n, one) in said.enumerated() {
            let text = Self.text(one.json)
            if one.from == "client" {
                let message = try JSONDecoder().decode(ClientMessage.self, from: Data(text.utf8))
                if expectedSent >= 2 { try act(message, on: h.connection) }
                if case .leave = message { left = true }
                expectedSent += 1
                await eventually { h.count > 0 && h.socket.texts.count >= expectedSent }
                let sent = h.socket.sent
                #expect(sent.count >= expectedSent && sent[expectedSent - 1] == message, "\(name) step \(n): \(one.type)")
                continue
            }
            if left { continue }  // the socket has closed: the leave was the last thing said
            await h.say(text)
            let message = try JSONDecoder().decode(ServerMessage.self, from: Data(text.utf8))
            switch message {
            case let .room(room): #expect(h.connection.room == room.room, "\(name) step \(n)")
            case let .floorState(state): #expect(h.connection.room?.floor == state.floor, "\(name) step \(n)")
            case let .guest(guest): #expect(h.connection.guest?.callsign == guest.callsign, "\(name) step \(n)")
            case let .welcome(welcome): #expect(h.connection.guest == welcome)
            case let .error(error): #expect(h.connection.notice?.text == error.message, "\(name) step \(n)")
            case .floorGranted, .floorBusy, .floorRevoked, .left, .waiting, .muted, .unmuteAsked, .unknown: break
            }
            #expect(h.connection.ended == nil, "\(name) step \(n)")
        }
        #expect(h.socket.sent.count == said.filter { $0.from == "client" }.count)
        if left {
            await eventually { h.socket.closed }
            #expect(h.connection.ended == .left)
        } else {
            #expect(h.connection.status == .open)
        }
    }

    /// Asks the connection for what the page sent.
    func act(_ message: ClientMessage, on connection: RoomConnection) throws {
        switch message {
        case let .floorClaim(m): #expect(m.room == connection.room?.id); #expect(connection.claimFloor())
        case let .floorRelease(m): #expect(m.room == connection.room?.id); #expect(connection.releaseFloor())
        case let .floorBreakIn(m): #expect(m.room == connection.room?.id); #expect(connection.breakIn())
        case let .floorPolicy(m): #expect(connection.setFloor(m.control, seconds: m.seconds))
        case let .join(m): #expect(connection.join(invite: try #require(m.invite)))
        case let .leave(m): #expect(m.room == connection.room?.id); connection.leave()
        case .hello: Issue.record("a second hello")
        // Moderation (P2.4) is in the recording's other sockets: the app sends it from P4.3b.
        case .handRaise, .handLower, .handDismiss, .hostTransfer, .roomLock, .roomLobby,
             .lobbyAdmit, .lobbyDecline, .muteAll, .unmuteAsk, .roomMode, .memberKick:
            Issue.record("moderation in the replayed sockets")
        }
    }
}
