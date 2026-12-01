import Foundation
import Synchronization
import Testing

@testable import HollerKeyKit

/// A server played by hand: each request is recorded and answered from a list.
final class StandIn: Sendable {
    struct Answer: Sendable {
        var status: Int
        var body: String = ""
        var headers: [String: String] = [:]
    }

    let requests = Mutex<[URLRequest]>([])
    let answers: Mutex<[Answer]>
    let failure: (any Error & Sendable)?

    init(_ answers: [Answer], failure: (any Error & Sendable)? = nil) {
        self.answers = Mutex(answers)
        self.failure = failure
    }

    var transport: Transport {
        { [self] request in
            requests.withLock { $0.append(request) }
            if let failure { throw failure }
            let answer = answers.withLock { $0.isEmpty ? Answer(status: 500) : $0.removeFirst() }
            let response = HTTPURLResponse(
                url: request.url!, statusCode: answer.status, httpVersion: "HTTP/1.1", headerFields: answer.headers)!
            return (Data(answer.body.utf8), response)
        }
    }

    var sent: [URLRequest] { requests.withLock { $0 } }
}

/// `APIClient` (P4.2): the cookie kept per server and sent back, the build named and no
/// `Origin`, a guest made again once on a 401, a 429 reported and never retried, the
/// server's sentence carried, and Burn Identity forgetting the session.
struct APIClientTests {
    let server = Server(origin: "https://example.org")!
    let session = #"{"ref":"3f1c9a0b7d2e4a68","callsign":"Echo Heron 42","created":true}"#
    let cookie = "hk_session=s1.g_abc.1700000000.ff; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=15552000"

    @Test func theSessionIsKeptAndSentBack() async throws {
        let store = MemorySessionStore()
        let standIn = StandIn([
            .init(status: 200, body: session, headers: ["Set-Cookie": cookie]),
            .init(status: 200, body: #"{"protocol":1,"callsign_min":2,"callsign_max":24,"oldest_app_build":1}"#),
        ])
        let client = APIClient(server: server, session: store, transport: standIn.transport)
        let me = try await client.startSession()
        #expect(me.callsign == "Echo Heron 42")
        #expect(store.load() == "s1.g_abc.1700000000.ff")
        let config = try await client.config()
        #expect(AppBuild.isSupported(by: config))
        let sent = standIn.sent
        #expect(sent[0].url?.absoluteString == "https://example.org/api/session")
        #expect(sent[0].httpMethod == "POST")
        #expect(sent[0].value(forHTTPHeaderField: "Cookie") == nil)
        #expect(sent[1].value(forHTTPHeaderField: "Cookie") == "hk_session=s1.g_abc.1700000000.ff")
        for request in sent {
            #expect(request.value(forHTTPHeaderField: "HollerKey-Client") == "ios/\(AppBuild.number)")
            #expect(request.value(forHTTPHeaderField: "Origin") == nil)
        }
    }

    @Test func aRoomIsMadeWithTheConsolesRequest() async throws {
        let standIn = StandIn([.init(status: 201, body: Self.created)])
        let client = APIClient(server: server, transport: standIn.transport)
        let made = try await client.createRoom(CreateRoomRequest(mode: .walkieTalkie, persistent: false))
        #expect(made.invite.path == "/r/pQ7xT2mN9aBcDeF0")
        let body = try #require(standIn.sent[0].httpBody)
        let sent = try JSONSerialization.jsonObject(with: body) as! [String: Any]
        #expect(sent["mode"] as? String == "walkie_talkie")
        #expect(standIn.sent[0].value(forHTTPHeaderField: "Content-Type") == "application/json")
    }

    static let created = """
        {"room":{"id":"r_Xq3k9TzA1bC7dE2f","name":"Channel Kilo 27","mode":"walkie_talkie","persistent":false,\
        "direct":false,"status":"open","capacity":50,"expires_at":null,"host":null,\
        "floor":{"control":"single","seconds":60,"holder":null,"left_ms":null},"members":[],\
        "locked":false,"lobby":false,"hands":[],"waiting":[]},\
        "invite":{"id":"Hq0wq3mZ8cFtYb1x","code":"pQ7xT2mN9aBcDeF0","path":"/r/pQ7xT2mN9aBcDeF0",\
        "kind":"permanent","spoken":null,"expires_at":null,"max_uses":null}}
        """

    @Test func anEndedSessionIsMadeAgainOnce() async throws {
        let store = MemorySessionStore("old")
        let standIn = StandIn([
            .init(status: 401, body: #"{"detail":"No session."}"#),
            .init(status: 200, body: session, headers: ["Set-Cookie": "hk_session=new; Path=/"]),
            .init(status: 201, body: Self.created),
        ])
        let client = APIClient(server: server, session: store, transport: standIn.transport)
        _ = try await client.dropALine()
        #expect(standIn.sent.map { $0.url!.path } == ["/api/rooms/quick", "/api/session", "/api/rooms/quick"])
        #expect(standIn.sent[2].value(forHTTPHeaderField: "Cookie") == "hk_session=new")
        // A second 401 after the new guest is the answer, not another loop.
        let twice = StandIn([.init(status: 401), .init(status: 200, body: session), .init(status: 401)])
        await #expect(throws: APIError.status(401, detail: nil)) {
            try await APIClient(server: server, transport: twice.transport).dropALine()
        }
        #expect(twice.sent.count == 3)
    }

    @Test func tooManyIsNeverRetried() async throws {
        let standIn = StandIn([.init(status: 429, body: #"{"detail":"Slow down."}"#, headers: ["Retry-After": "30"])])
        let client = APIClient(server: server, transport: standIn.transport)
        await #expect(throws: APIError.limited(detail: "Slow down.", retryAfter: 30)) {
            try await client.createRoom(CreateRoomRequest(mode: .call, persistent: false))
        }
        #expect(standIn.sent.count == 1)
    }

    @Test func theServersSentenceIsCarried() async throws {
        let standIn = StandIn([.init(status: 400, body: #"{"detail":"Invalid request: callsign: too short"}"#)])
        let client = APIClient(server: server, transport: standIn.transport)
        do {
            _ = try await client.rename("x")
            Issue.record("a 400 was not thrown")
        } catch let error as APIError {
            #expect(error.localizedDescription == "Invalid request: callsign: too short")
        }
        let body = try JSONSerialization.jsonObject(with: standIn.sent[0].httpBody!) as! [String: Any]
        #expect(body["callsign"] as? String == "x")
        #expect(standIn.sent[0].httpMethod == "PATCH")
    }

    @Test func noAnswerIsUnreachable() async throws {
        let standIn = StandIn([], failure: URLError(.timedOut))
        await #expect(throws: APIError.unreachable(URLError(.timedOut).localizedDescription)) {
            try await APIClient(server: server, transport: standIn.transport).config()
        }
        #expect(
            APIError.unreachable("x").localizedDescription
                == "The server cannot be reached. Check the connection and try again.")
    }

    @Test func burningForgetsTheSession() async throws {
        let store = MemorySessionStore("old")
        let standIn = StandIn([.init(status: 204, headers: ["Set-Cookie": "hk_session=; Path=/; Max-Age=0"])])
        try await APIClient(server: server, session: store, transport: standIn.transport).burn()
        #expect(store.load() == nil)
        #expect(standIn.sent[0].httpMethod == "DELETE")
        #expect(standIn.sent[0].url?.path == "/api/guest")
    }

    @Test func aVoiceGrantNamesTheRoomInThePath() async throws {
        let standIn = StandIn([
            .init(status: 200, body: #"{"room":"r_a-b","member":0,"token":"v1.x","url":"/voice"}"#)
        ])
        let grant = try await APIClient(server: server, transport: standIn.transport).voiceGrant(room: "r_a-b")
        #expect(grant.url == "/voice")
        #expect(standIn.sent[0].url?.absoluteString == "https://example.org/api/rooms/r_a-b/voice")
    }

    @Test func theSocketsHandshakeCarriesTheCookie() {
        let client = APIClient(server: server, session: MemorySessionStore("abc"), transport: StandIn([]).transport)
        let request = client.webSocketRequest("/ws")
        #expect(request.url?.absoluteString == "wss://example.org/ws")
        #expect(request.value(forHTTPHeaderField: "Cookie") == "hk_session=abc")
        #expect(request.value(forHTTPHeaderField: "HollerKey-Client") == AppBuild.clientHeader)
        #expect(request.value(forHTTPHeaderField: "Origin") == nil)
    }

    @Test func aSetCookieIsReadForTheSessionAlone() {
        #expect(SessionCookie.value(fromSetCookie: "other=1; Path=/") == nil)
        #expect(SessionCookie.value(fromSetCookie: "other=1, hk_session=v; Path=/") == "v")
        #expect(SessionCookie.value(fromSetCookie: "hk_session=; Max-Age=0") == "")
    }
}

/// `Server` (P4.2, `Q-7`): `https://` origins alone, plain HTTP to this machine only in a
/// debug build, and the list of servers the person agreed to.
struct ServerTests {
    @Test func originsAreCleanHTTPS() {
        #expect(Server(origin: "https://hollerkey.com") == .live)
        #expect(Server(origin: "https://HollerKey.com/") == .live)
        #expect(Server(origin: "hollerkey.com") == .live)
        #expect(Server(origin: "https://hollerkey.com:443") == .live)
        #expect(Server(origin: "https://example.org:8443")?.name == "example.org:8443")
        #expect(Server(origin: "https://example.org/r/abc") == nil)
        #expect(Server(origin: "https://example.org?x=1") == nil)
        #expect(Server(origin: "https://user@example.org") == nil)
        #expect(Server(origin: "ftp://example.org") == nil)
        #expect(Server(origin: "http://example.org") == nil)
        #expect(Server(origin: "") == nil)
    }

    @Test func plainHTTPOnlyToThisMachineInADebugBuild() {
        #if DEBUG
            #expect(Server(origin: "http://127.0.0.1:4386")?.origin.absoluteString == "http://127.0.0.1:4386")
            #expect(Server(origin: "http://localhost:4386") != nil)
        #else
            #expect(Server(origin: "http://127.0.0.1:4386") == nil)
        #endif
        #expect(Server(origin: "http://192.168.1.2:4386") == nil)
    }

    @Test func theListStartsWithTheLiveSiteAlone() throws {
        let defaults = try #require(UserDefaults(suiteName: "hollerkey.test.\(UUID())"))
        let list = DefaultsServerList(defaults: defaults)
        let other = Server(origin: "https://example.org")!
        #expect(list.trusts(.live))
        #expect(!list.trusts(other))
        list.trust(other)
        list.trust(other)
        list.trust(.live)
        #expect(list.load() == [other])
        #expect(list.trusts(other))
        list.forget(other)
        #expect(!list.trusts(other))
    }
}
