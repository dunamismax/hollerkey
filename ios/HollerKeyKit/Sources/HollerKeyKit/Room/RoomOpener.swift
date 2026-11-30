import Foundation
import Observation

/// What the app does with an invite it is handed (P4.2, `D-5`, `Q-7`): a universal link
/// tapped in Messages, a link the console made, or in a debug build the test scheme.
///
/// - A server the person has not agreed to is asked about first (`Prompt.trust`), naming
///   its domain; nothing is sent to it, not even a session request, until they say yes.
/// - While the app is in a room, an invite to another room is offered over it
///   (`Prompt.switchRoom`, the Invite Card): nothing leaves the room until the person
///   chooses. An invite to the room the app is in changes nothing but its Room Secret,
///   when the link brings one and the app had none.
/// - Otherwise the app enters the room at once.
@MainActor
@Observable
public final class RoomOpener {
    public enum Prompt: Sendable, Hashable {
        /// Ask before talking to a server not on the list.
        case trust(RoomLink)
        /// The app is in a room and was handed an invite to another.
        case switchRoom(RoomLink)
    }

    public private(set) var prompt: Prompt?
    /// The invite the app follows, and its connection.
    public private(set) var link: RoomLink?
    public private(set) var connection: RoomConnection?

    let servers: any ServerList
    let connect: @MainActor (Server) -> RoomConnection

    public init(servers: any ServerList, connect: @escaping @MainActor (Server) -> RoomConnection) {
        self.servers = servers
        self.connect = connect
    }

    /// Whether the app is following a room it has not left.
    public var inRoom: Bool { link != nil && connection?.ended == nil }

    /// Open a URL; false when it is not an invite.
    @discardableResult
    public func open(_ url: URL) -> Bool {
        guard let link = RoomLink(url: url) else { return false }
        open(link)
        return true
    }

    public func open(_ link: RoomLink) {
        guard servers.trusts(link.server) else {
            prompt = .trust(link)
            return
        }
        if inRoom, let current = self.link {
            if current.server == link.server && current.code == link.code {
                if current.secret == .none, link.secret != .none { self.link?.secret = link.secret }
                prompt = nil
                return
            }
            prompt = .switchRoom(link)
            return
        }
        prompt = nil
        enter(link)
    }

    /// The person agreed to the server the prompt names: remember it, then open the invite.
    public func trust() {
        guard case let .trust(link) = prompt else { return }
        servers.trust(link.server)
        prompt = nil
        open(link)
    }

    /// Leave the room the app is in and enter the one the Invite Card offers.
    public func switchRoom() {
        guard case let .switchRoom(link) = prompt else { return }
        prompt = nil
        connection?.leave()
        enter(link)
    }

    /// Say no to the prompt: nothing changes.
    public func dismiss() { prompt = nil }

    /// Leave the room, back to the console.
    public func leave() {
        connection?.leave()
        link = nil
    }

    /// Back to the console after the room ended by itself (closed, not found, burned).
    public func forget() {
        if connection?.ended == nil { connection?.disconnect() }
        link = nil
    }

    private func enter(_ link: RoomLink) {
        if connection?.client.server != link.server {
            connection?.disconnect()
            connection = connect(link.server)
        }
        self.link = link
        connection?.enter(invite: link.code)
    }
}
