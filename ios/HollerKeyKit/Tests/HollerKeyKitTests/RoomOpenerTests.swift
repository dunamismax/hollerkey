import Foundation
import Synchronization
import Testing

@testable import HollerKeyKit

final class MemoryServerList: ServerList {
    private let servers = Mutex<[Server]>([])
    func load() -> [Server] { servers.withLock { $0 } }
    func save(_ list: [Server]) { servers.withLock { $0 = list } }
}

/// `RoomOpener` (P4.2, `Q-7`): an unfamiliar server is asked about before anything is sent
/// to it, an invite while in a room is offered and never followed by itself, and the same
/// room's link only adds its secret.
@MainActor
@Suite struct RoomOpenerTests {
    let sockets = Sockets()
    let servers = MemoryServerList()
    let clock = ManualScheduler()

    func opener() -> (RoomOpener, () -> [Server]) {
        let made = Mutex<[Server]>([])
        let sockets = sockets
        let clock = clock
        let opener = RoomOpener(servers: servers) { server in
            made.withLock { $0.append(server) }
            let client = APIClient(server: server, session: MemorySessionStore(), transport: guestServer().transport)
            return RoomConnection(
                client: client,
                makeSocket: { request in
                    let socket = FakeSocket(request: request)
                    sockets.add(socket)
                    return socket
                }, schedule: clock.scheduler)
        }
        return (opener, { made.withLock { $0 } })
    }

    @Test func aLiveInviteEntersAtOnce() async throws {
        let (opener, made) = opener()
        #expect(opener.open(URL(string: "https://hollerkey.com/r/abc")!))
        #expect(opener.prompt == nil)
        #expect(made() == [.live])
        await eventually { sockets.all.last?.types == ["hello", "join"] }
        #expect(sockets.all.last?.sent.last == .join(JoinMessage(room: nil, invite: "abc")))
        #expect(opener.inRoom)
        #expect(!opener.open(URL(string: "https://hollerkey.com/about")!))
    }

    @Test func anUnfamiliarServerIsAskedAboutFirst() async throws {
        let (opener, made) = opener()
        let url = URL(string: "https://radio.example.org/r/abc#k=ACVKb5S53gMoTXKXvOEGKw")!
        opener.open(url)
        let link = try #require(RoomLink(url: url))
        #expect(opener.prompt == .trust(link))
        #expect(made().isEmpty)
        #expect(sockets.all.isEmpty)
        opener.dismiss()
        #expect(opener.prompt == nil)
        #expect(!servers.trusts(link.server))
        opener.open(url)
        opener.trust()
        #expect(servers.trusts(link.server))
        #expect(made() == [link.server])
        #expect(opener.link == link)
        // Next time it is not asked again.
        opener.leave()
        opener.open(url)
        #expect(opener.prompt == nil)
    }

    @Test func anotherInviteWhileInARoomIsOffered() async throws {
        let (opener, made) = opener()
        opener.open(URL(string: "https://hollerkey.com/r/first")!)
        await eventually { sockets.all.count == 1 && sockets.all[0].types == ["hello", "join"] }
        let second = try #require(RoomLink(url: URL(string: "https://hollerkey.com/r/second")!))
        opener.open(second)
        #expect(opener.prompt == .switchRoom(second))
        #expect(opener.link?.code == "first")
        opener.dismiss()
        #expect(opener.link?.code == "first")
        opener.open(second)
        opener.switchRoom()
        #expect(opener.link == second)
        #expect(made() == [.live])  // one connection, the same server
        await eventually { sockets.all.count == 2 && sockets.all[1].types == ["hello", "join"] }
        #expect(sockets.all[1].sent.last == .join(JoinMessage(room: nil, invite: "second")))
    }

    @Test func theSameRoomsLinkAddsItsSecretAlone() async throws {
        let (opener, _) = opener()
        opener.open(URL(string: "https://hollerkey.com/r/abc")!)
        await eventually { sockets.all.count == 1 }
        opener.open(URL(string: "https://hollerkey.com/r/abc#k=ACVKb5S53gMoTXKXvOEGKw")!)
        #expect(opener.prompt == nil)
        guard case .secret = opener.link?.secret else {
            Issue.record("the secret was not taken")
            return
        }
        #expect(sockets.all.count == 1)
    }
}
