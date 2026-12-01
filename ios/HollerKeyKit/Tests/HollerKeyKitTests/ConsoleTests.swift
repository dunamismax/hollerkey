import Foundation
import Testing

@testable import HollerKeyKit

/// `Console` (P4.3a): the console's guest, its keys and options, as the page's.
@MainActor
@Suite struct ConsoleTests {
    static let session = #"{"ref":"ref-1","callsign":"Echo Heron 42","created":true}"#
    static let config = StandIn.Answer(
        status: 200, body: #"{"protocol":1,"callsign_min":2,"callsign_max":24,"oldest_app_build":1}"#)

    static func made(_ mode: String, code: String = "pQ7xT2mN9aBcDeF0", kind: String = "standing") -> String {
        """
        {"room":{"id":"r_one","name":"Channel Kilo 27","mode":"\(mode)","persistent":false,"direct":false,\
        "status":"open","capacity":50,"expires_at":null,"host":0,"floor":null,\
        "members":[{"member":0,"ref":"ref-1","callsign":"Echo Heron 42"}],\
        "locked":false,"lobby":false,"hands":[],"waiting":[]},\
        "invite":{"id":"id-\(code)","code":"\(code)","path":"/r/\(code)","kind":"\(kind)",\
        "spoken":null,"expires_at":null,"max_uses":null}}
        """
    }

    /// A console on a stand-in server whose first answer is `GET /api/config`'s.
    func console(_ answers: [StandIn.Answer], secret: [UInt8] = Array(0..<16)) -> (Console, StandIn) {
        let server = StandIn([Self.config] + answers)
        let console = Console(
            server: Server(origin: "https://example.org")!,
            client: { APIClient(server: $0, session: MemorySessionStore("cookie-1"), transport: server.transport) },
            secret: { secret })
        return (console, server)
    }

    func body(_ request: URLRequest) -> [String: Any] {
        (try? JSONSerialization.jsonObject(with: request.httpBody ?? Data()) as? [String: Any]) ?? [:]
    }

    @Test func itMakesTheGuestThenAWalkieTalkieChannelWithItsOptions() async throws {
        let (console, server) = console([
            .init(status: 200, body: Self.session), .init(status: 201, body: Self.made("walkie_talkie")),
        ])
        #expect(console.status == Console.tuning)
        await console.start()
        #expect(console.status == Console.onAir)
        #expect(console.guest?.callsign == "Echo Heron 42")
        console.persistent = true
        console.control = .open
        console.locked = true
        let link = try #require(await console.make("walkie_talkie"))
        #expect(link.code == "pQ7xT2mN9aBcDeF0")
        #expect(link.server.name == "example.org")
        #expect(link.secret == .secret(Array(0..<16)))
        #expect(link.url().absoluteString == "https://example.org/r/pQ7xT2mN9aBcDeF0#k=AAECAwQFBgcICQoLDA0ODw")
        let request = server.sent[2]
        #expect(request.url?.path == "/api/rooms")
        let sent = body(request)
        #expect(sent["mode"] as? String == "walkie_talkie")
        #expect(sent["persistent"] as? Bool == true)
        #expect((sent["floor"] as? [String: Any])?["control"] as? String == "open")
        #expect((sent["floor"] as? [String: Any])?["seconds"] as? Int == 60)
        #expect(console.making == nil)
    }

    @Test func aCallHasNoFloorAndDropALineIsQuick() async throws {
        let (console, server) = console([
            .init(status: 200, body: Self.session), .init(status: 201, body: Self.made("call")),
            .init(status: 201, body: Self.made("call", code: "lineLINElineLINE", kind: "one_time")),
        ])
        await console.start()
        let call = try #require(await console.make("call"))
        #expect(call.secret == .none)
        #expect(body(server.sent[2])["floor"] is NSNull || body(server.sent[2])["floor"] == nil)
        let line = try #require(await console.make("line"))
        #expect(line.code == "lineLINElineLINE")
        #expect(server.sent[3].url?.path == "/api/rooms/quick")
    }

    @Test func aRefusalIsSaidInTheServersWords() async {
        let (console, _) = console([
            .init(status: 200, body: Self.session),
            .init(status: 429, body: #"{"detail":"You are making rooms too fast. Wait a minute."}"#),
        ])
        await console.start()
        #expect(await console.make("meeting") == nil)
        #expect(console.failure == "You are making rooms too fast. Wait a minute.")
    }

    @Test func offTheAirWhenTheServerCannotBeReached() async {
        let server = StandIn([], failure: URLError(.cannotConnectToHost))
        let console = Console(
            server: Server(origin: "https://example.org")!,
            client: { APIClient(server: $0, session: MemorySessionStore(), transport: server.transport) })
        await console.start()
        #expect(console.status == Console.offAir)
        #expect(console.failure == APIError.unreachable("").errorDescription)
        #expect(await console.make("walkie_talkie") == nil)
    }

    @Test func renameRandomizeAndBurn() async {
        let (console, server) = console([
            .init(status: 200, body: Self.session),
            .init(status: 200, body: #"{"ref":"ref-2","callsign":"Night Owl 7"}"#),
            .init(status: 200, body: #"{"ref":"ref-3","callsign":"Relay Fox 3"}"#),
            .init(status: 204),
            .init(status: 200, body: #"{"ref":"ref-9","callsign":"Signal Kite 12","created":true}"#),
        ])
        await console.start()
        #expect(await console.rename("Night Owl 7"))
        #expect(console.guest?.callsign == "Night Owl 7")
        #expect(body(server.sent[2])["callsign"] as? String == "Night Owl 7")
        #expect(await console.rename(nil))
        #expect(body(server.sent[3])["callsign"] is NSNull)
        #expect(console.guest?.ref == "ref-3")
        await console.burn()
        #expect(server.sent[4].httpMethod == "DELETE")
        #expect(console.guest?.callsign == "Signal Kite 12")
        #expect(console.status == Console.onAir)
    }

    @Test func aBuildOlderThanTheServerServesMakesNobody() async {
        let server = StandIn([
            .init(status: 200, body: #"{"protocol":1,"callsign_min":2,"callsign_max":24,"oldest_app_build":\#(AppBuild.number + 1)}"#)
        ])
        let console = Console(
            server: Server(origin: "https://example.org")!,
            client: { APIClient(server: $0, session: MemorySessionStore(), transport: server.transport) })
        await console.start()
        #expect(!console.supported)
        #expect(console.status == Console.outdated)
        #expect(console.failure == Console.tooOld)
        #expect(console.guest == nil)
        #expect(server.sent.map { $0.url!.path } == ["/api/config"])
    }

    @Test func aCodeOrALinkJoinsAndAnythingElseIsSaidInWords() throws {
        let (console, server) = console([])
        let own = Server(origin: "https://example.org")!
        #expect(console.join("k7qm 4tzx") == RoomLink(server: own, code: "K7QM-4TZX"))
        #expect(console.failure == nil)
        #expect(console.join("K0QM-4TZX") == nil)
        #expect(console.failure == EnteredCode.notACode)
        let pasted = try #require(console.join("https://hollerkey.com/r/pQ7xT2mN9aBcDeF0"))
        #expect(pasted.server == .live)
        #expect(console.failure == nil)
        #expect(console.scanned("K7QM-4TZX") == nil)
        #expect(console.failure == RoomLink.notAnInvite)
        #expect(console.scanned("https://example.org/r/pQ7xT2mN9aBcDeF0")?.server == own)
        #expect(console.failure == nil)
        // Reading a code asks the server nothing: the room's own join does.
        #expect(server.sent.isEmpty)
    }

    @Test func newLinkSecretsAreSixteenFreshBytes() {
        let one = Console.newLinkSecret()
        #expect(one.count == 16)
        #expect(one != Console.newLinkSecret())
    }
}
