// The app's side of a room (P4.2): what the room page does on its socket
// (`web/src/routes/r/[code]/+page.svelte` over `web/src/lib/room/socket.ts`), ported
// from RiverMind Poker's `TableConnection`. One WebSocket on `/ws` says hello, then
// joins the room: by its id when this device was let in before (as the page keeps the
// id per invite), else through the invite, and through the invite again when the room
// no longer knows the guest by id. Each `room` message carries the room's whole state;
// the floor's messages move the floor between them.
//
// What a page does not do by itself: after a dropped socket or a server restart the
// connection says hello and joins again with backoff (1, 2, 4, then 8 seconds); when the
// network moves between Wi-Fi and cellular it rejoins at once instead of waiting for the
// old socket to time out; when the app goes to the background with nothing keeping it
// (voice, from P5.4) it lets go and rejoins on return. Messages queued on a socket go out
// before it closes, so a `leave` is never lost to the close that follows it.

import Foundation
import Observation

public enum ConnectionStatus: Sendable, Hashable {
    /// Not in a room, or let go in the background.
    case idle
    /// A socket is opening, or has said hello and is joining.
    case connecting
    /// In the room: its state has arrived.
    case open
    /// The socket dropped; the next try is waiting.
    case closed
}

/// A short message to show, as for a refused request; `id` tells a repeat apart.
public struct Notice: Sendable, Hashable {
    public var id: Int
    public var text: String
}

/// Why the connection stopped following its room for good.
public enum RoomEnd: Sendable, Hashable {
    /// The guest left (`leave`), or the server said they are no longer in it.
    case left
    /// The room closed.
    case closed
    /// The invite opens no room: unknown, used up, expired, or the room has gone.
    case notFound(String)
    /// The room holds as many people as it can.
    case full(String)
    /// The session ended or the identity was burned (`4401`).
    case unauthorized(String)
    /// The host removed this guest, or turned their knock down (P4.3b), in the page's words.
    case removed(String)
}

/// Where the app keeps the room id each invite led to, per server, so a relaunch or a
/// used-up Drop a Line link comes back by the id the room admitted (the page keeps it in
/// `sessionStorage` as `hollerkey.room.<code>`).
public protocol RoomMemory: Sendable {
    func room(for invite: String) -> String?
    func save(room: String?, for invite: String)
}

public struct DefaultsRoomMemory: RoomMemory, @unchecked Sendable {
    let prefix: String
    let defaults: UserDefaults

    public init(server: Server, defaults: UserDefaults = .standard) {
        prefix = "hollerkey.room." + server.origin.absoluteString + "."
        self.defaults = defaults
    }

    public func room(for invite: String) -> String? { defaults.string(forKey: prefix + invite) }
    public func save(room: String?, for invite: String) { defaults.set(room, forKey: prefix + invite) }
}

/// The memory in memory, for tests.
public final class MemoryRoomMemory: RoomMemory, @unchecked Sendable {
    private let lock = NSLock()
    private var rooms: [String: String] = [:]
    public init() {}
    public func room(for invite: String) -> String? { lock.withLock { rooms[invite] } }
    public func save(room: String?, for invite: String) { lock.withLock { rooms[invite] = room } }
}

/// Runs `work` after `seconds` on the main actor; the returned closure cancels it.
public typealias Scheduler = @MainActor (_ seconds: Double, _ work: @escaping @MainActor () -> Void) ->
    @MainActor () -> Void

@MainActor
@Observable
public final class RoomConnection {
    public nonisolated static let maxBackoff = 8.0
    public nonisolated static let burned = "Your identity was burned. Start again from the console."
    public nonisolated static let sessionEnded = "Your session has ended. Open the link again to start a new one."

    /// The wait before the next try after `retries` failed ones: 1, 2, 4, then 8 seconds.
    public nonisolated static func backoff(_ retries: Int) -> Double {
        min(pow(2, Double(min(retries, 10))), maxBackoff)
    }

    /// What the page says when the host removed this guest, or turned their knock down.
    public static let kicked = "The host removed you from this room."
    public static let declined = "The host did not let you in."
    /// What the page says to the host's mute all, and to an unmute asked.
    public static let mutedByHost = "The host muted everyone."
    public static let unmuteAsked = "The host asks you to unmute. Your microphone stays off until you turn it on."

    /// Who the server took this guest to be.
    public private(set) var guest: WelcomeMessage?
    /// The invite this connection follows, and the room it led to.
    public private(set) var invite: String?
    public private(set) var room: RoomState?
    /// The room's name while this socket knocks in its waiting lobby (P4.3b): outside the
    /// room and its voice until the host lets it in.
    public private(set) var waiting: String?
    public private(set) var status: ConnectionStatus = .idle
    /// Whether a socket is open and has said hello.
    public private(set) var connected = false
    public private(set) var notice: Notice?
    /// Why the connection stopped following its room, when it has.
    public private(set) var ended: RoomEnd?
    public private(set) var retries = 0
    /// Whether the app is in the background with the socket let go.
    public private(set) var suspended = false
    /// Whether something keeps the room connected in the background: voice does (`P5.4`).
    public var keepsConnectedInBackground = false
    /// How many sockets this connection has opened: each a hello and a join.
    public private(set) var joins = 0
    /// Each server message after the connection has taken it in: for what reacts to one
    /// itself (the talk key to `floor.granted`, a haptic on `floor.busy`), and tests.
    public var onMessage: (@MainActor (ServerMessage) -> Void)?

    public let client: APIClient
    private let makeSocket: SocketMaker
    private let memory: RoomMemory?
    private let schedule: Scheduler
    private var socket: (any RoomSocket)?
    private var reader: Task<Void, Never>?
    private var cancelRetry: (@MainActor () -> Void)?
    private var notices = 0
    private var network: NetworkWatcher?
    /// How this socket's join went: by the room's id, or through the invite.
    private var joinedBy: JoinedBy?
    private enum JoinedBy { case id, invite }
    /// Frames go out one after another, in the order they were sent.
    private var sending: Task<Void, Never>?
    /// Messages queued on the socket and not yet sent: it closes only after them.
    private var unsent = 0
    /// Whether the guest's session has been asked for since `enter`: the page asks once
    /// (`POST /api/session`) before its socket, which makes the guest on a first visit and
    /// renews a day-old cookie.
    private var sessionChecked = false
    /// Whether the session was made again after the socket said it had ended; once only.
    private var renewed = false

    public init(
        client: APIClient,
        makeSocket: @escaping SocketMaker = URLSessionRoomSocket.maker,
        memory: RoomMemory? = nil,
        schedule: Scheduler? = nil
    ) {
        self.client = client
        self.makeSocket = makeSocket
        self.memory = memory
        self.schedule = schedule ?? RoomConnection.taskScheduler
    }

    /// The default scheduler: a task that sleeps, then runs the work unless cancelled.
    public static let taskScheduler: Scheduler = { seconds, work in
        let task = Task { @MainActor in
            try? await Task.sleep(for: .seconds(seconds))
            if !Task.isCancelled { work() }
        }
        return { task.cancel() }
    }

    // MARK: - Following a room

    /// Enter the room an invite opens: the socket says hello and joins it.
    public func enter(invite: String) {
        closeSocket()
        self.invite = invite
        room = nil
        waiting = nil
        ended = nil
        notice = nil
        sessionChecked = false
        renewed = false
        open()
    }

    /// Leave the room: every socket of the guest leaves it with this one, then this one closes.
    public func leave() {
        if let room { _ = send(.leave(LeaveMessage(room: room.id))) }
        if let invite { memory?.save(room: nil, for: invite) }
        stop(.left)
    }

    /// Close the socket without leaving, as a page unload does: the room keeps the guest
    /// for its grace (`Q-16`), and `enter` comes back by the room's id.
    public func disconnect() {
        closeSocket()
        status = .idle
    }

    // MARK: - The floor (Walkie-Talkie channels)

    @discardableResult public func claimFloor() -> Bool {
        guard let room else { return false }
        return send(.floorClaim(FloorClaimMessage(room: room.id)))
    }

    @discardableResult public func releaseFloor() -> Bool {
        guard let room else { return false }
        return send(.floorRelease(FloorReleaseMessage(room: room.id)))
    }

    @discardableResult public func breakIn() -> Bool {
        guard let room else { return false }
        return send(.floorBreakIn(FloorBreakInMessage(room: room.id)))
    }

    @discardableResult public func setFloor(_ control: FloorControl, seconds: Int) -> Bool {
        guard let room else { return false }
        return send(.floorPolicy(FloorPolicyMessage(room: room.id, control: control, seconds: seconds)))
    }

    // MARK: - Hands and the host's controls (P2.4's protocol, P4.3b)

    @discardableResult public func raiseHand(_ up: Bool) -> Bool {
        guard let room else { return false }
        return send(up ? .handRaise(HandRaiseMessage(room: room.id)) : .handLower(HandLowerMessage(room: room.id)))
    }

    @discardableResult public func dismissHand(member: Int) -> Bool {
        guard let room else { return false }
        return send(.handDismiss(HandDismissMessage(room: room.id, member: member)))
    }

    @discardableResult public func lock(_ locked: Bool) -> Bool {
        guard let room else { return false }
        return send(.roomLock(RoomLockMessage(room: room.id, locked: locked)))
    }

    @discardableResult public func setLobby(_ lobby: Bool) -> Bool {
        guard let room else { return false }
        return send(.roomLobby(RoomLobbyMessage(room: room.id, lobby: lobby)))
    }

    @discardableResult public func setMode(_ mode: RoomMode) -> Bool {
        guard let room else { return false }
        return send(.roomMode(RoomModeMessage(room: room.id, mode: mode)))
    }

    @discardableResult public func muteAll() -> Bool {
        guard let room else { return false }
        return send(.muteAll(MuteAllMessage(room: room.id)))
    }

    @discardableResult public func askUnmute(member: Int) -> Bool {
        guard let room else { return false }
        return send(.unmuteAsk(UnmuteAskMessage(room: room.id, member: member)))
    }

    @discardableResult public func kick(member: Int) -> Bool {
        guard let room else { return false }
        return send(.memberKick(MemberKickMessage(room: room.id, member: member)))
    }

    @discardableResult public func makeHost(member: Int) -> Bool {
        guard let room else { return false }
        return send(.hostTransfer(HostTransferMessage(room: room.id, member: member)))
    }

    @discardableResult public func admit(ref: String) -> Bool {
        guard let room else { return false }
        return send(.lobbyAdmit(LobbyAdmitMessage(room: room.id, ref: ref)))
    }

    @discardableResult public func decline(ref: String) -> Bool {
        guard let room else { return false }
        return send(.lobbyDecline(LobbyDeclineMessage(room: room.id, ref: ref)))
    }

    /// Join another room through an invite on this socket, as the page does after a
    /// refused join; the connection follows whichever room answers.
    @discardableResult public func join(invite code: String) -> Bool {
        send(.join(JoinMessage(room: nil, invite: code)))
    }

    // MARK: - The app's life

    /// Where the app is, as SwiftUI's scene phase says it.
    public enum AppPhase: Sendable {
        case active, inactive, background
    }

    /// Follows the app's phase: lets go of the socket in the background unless voice keeps
    /// it, and rejoins when the app is active again. A passing `inactive` changes nothing.
    public func phase(_ phase: AppPhase) {
        switch phase {
        case .background where !keepsConnectedInBackground: suspend()
        case .active: resume()
        default: break
        }
    }

    /// Rejoins at once whenever the network moves to a new path, until `stopWatchingNetwork`.
    public func watchNetwork() {
        guard network == nil else { return }
        let watcher = NetworkWatcher()
        watcher.start { [weak self] in self?.networkChanged() }
        network = watcher
    }

    public func stopWatchingNetwork() {
        network?.stop()
        network = nil
    }

    public func suspend() {
        guard invite != nil, ended == nil, !suspended else { return }
        suspended = true
        closeSocket()
        status = .idle
    }

    public func resume() {
        guard suspended || status == .closed else { return }
        suspended = false
        guard invite != nil, ended == nil else { return }
        closeSocket()
        open()
    }

    /// The network path changed: the old socket's path is gone, so rejoin at once.
    public func networkChanged() {
        guard invite != nil, ended == nil, !suspended else { return }
        closeSocket()
        open()
    }

    // MARK: - Sending

    /// Shows a short message, as for a refused request.
    public func notify(_ text: String) {
        notices += 1
        notice = Notice(id: notices, text: text)
    }

    private func send(_ message: ClientMessage) -> Bool {
        guard let socket, connected, let text = Self.text(message) else { return false }
        enqueue(text, on: socket)
        return true
    }

    static func text(_ message: ClientMessage) -> String? {
        (try? JSONEncoder().encode(message)).map { String(decoding: $0, as: UTF8.self) }
    }

    private func enqueue(_ text: String, on socket: any RoomSocket) {
        let previous = sending
        unsent += 1
        sending = Task {
            await previous?.value
            try? await socket.send(text)
            unsent -= 1
        }
    }

    // MARK: - The socket

    private func open() {
        guard let invite else { return }
        status = .connecting
        // The session first, then the socket: its handshake carries the cookie the session
        // answer set, which a guest's first visit (or one after Burn Identity) has only then.
        if !sessionChecked {
            let client = client
            reader = Task { [weak self] in
                let made = (try? await client.startSession()) != nil
                guard let self, !Task.isCancelled else { return }
                self.reader = nil
                if made {
                    self.sessionChecked = true
                    self.open()
                } else {
                    self.retryLater()
                }
            }
            return
        }
        let socket = makeSocket(client.webSocketRequest("/ws"))
        self.socket = socket
        joins += 1
        let known = memory?.room(for: invite) ?? room?.id
        reader = Task { [weak self] in
            do {
                try await socket.open()
                guard let self, self.socket === socket else { return }
                self.sending = nil
                self.unsent = 0
                self.connected = true
                _ = self.send(.hello(HelloMessage.first))
                self.joinedBy = known == nil ? .invite : .id
                _ = self.send(.join(known.map { JoinMessage(room: $0, invite: nil) } ?? JoinMessage(room: nil, invite: invite)))
                while true {
                    let text = try await socket.receive()
                    guard self.socket === socket else { return }
                    self.receive(text)
                }
            } catch {
                self?.closed(socket)
            }
        }
    }

    private func closed(_ closing: any RoomSocket) {
        guard socket === closing else { return }
        socket = nil
        reader = nil
        connected = false
        if closing.closeCode == 4401 {
            stop(.unauthorized(Self.burned))
            return
        }
        retryLater()
    }

    /// The socket closed, or the session could not be asked for: try again after the backoff.
    private func retryLater() {
        guard invite != nil, ended == nil else { return }
        status = .closed
        let delay = Self.backoff(retries)
        retries += 1
        let following = invite
        cancelRetry = schedule(delay) { [weak self] in
            guard let self else { return }
            self.cancelRetry = nil
            if self.invite == following, self.socket == nil, !self.suspended, self.ended == nil { self.open() }
        }
    }

    private func closeSocket() {
        cancelRetry?()
        cancelRetry = nil
        let closing = socket
        let flushing = sending
        socket = nil
        sending = nil
        reader?.cancel()
        reader = nil
        // What was queued goes out first, as a page's socket sends what it buffered before
        // it closes: closed at once, a `leave` would never be sent (RiverMind's P5D.12).
        if let closing {
            if let flushing, unsent > 0 {
                Task {
                    await flushing.value
                    closing.close()
                }
            } else {
                closing.close()
            }
        }
        unsent = 0
        connected = false
        retries = 0
    }

    private func stop(_ end: RoomEnd) {
        closeSocket()
        ended = end
        room = nil
        waiting = nil
        status = .idle
        suspended = false
    }

    // MARK: - Receiving

    func receive(_ text: String) {
        guard let message = try? JSONDecoder().decode(ServerMessage.self, from: Data(text.utf8)) else { return }
        switch message {
        case let .welcome(welcome):
            guest = welcome
        case let .guest(changed):
            guest?.callsign = changed.callsign
        case let .room(update):
            // The room this connection follows, or the one its join opened.
            guard room == nil || room?.id == update.room.id else { break }
            // Let in from the lobby, or in at once.
            waiting = nil
            room = update.room
            status = .open
            retries = 0
            renewed = false
            if let invite { memory?.save(room: update.room.id, for: invite) }
        case let .floorState(state):
            guard state.room == room?.id else { break }
            room?.floor = state.floor
        case let .left(left):
            guard left.room == room?.id || (room == nil && waiting != nil) else { break }
            if let invite { memory?.save(room: nil, for: invite) }
            switch left.reason {
            case .closed: stop(.closed)
            case .kicked: stop(.removed(Self.kicked))
            case .declined: stop(.removed(Self.declined))
            default: stop(.left)
            }
        case let .waiting(knock):
            guard room == nil else { break }
            waiting = knock.name
            status = .open
            retries = 0
        case let .muted(muted):
            guard muted.room == room?.id else { break }
            notify(Self.mutedByHost)
        case let .unmuteAsked(asked):
            guard asked.room == room?.id else { break }
            notify(Self.unmuteAsked)
        case let .error(error):
            if room == nil, error.code == .notFound, joinedBy == .id, let invite {
                // The room no longer knows this guest by id: through the invite then.
                memory?.save(room: nil, for: invite)
                joinedBy = .invite
                _ = send(.join(JoinMessage(room: nil, invite: invite)))
                break
            }
            if room == nil, error.code == .notFound {
                if let invite { memory?.save(room: nil, for: invite) }
                stop(.notFound(error.message))
                break
            }
            if room == nil, error.code == .roomFull || error.code == .roomLocked || error.code == .notAllowed {
                stop(.full(error.message))
                break
            }
            if error.code == .unauthorized {
                guest = nil
                if !renewed {
                    // The session ended under the app (expired, or a secret the server no
                    // longer has): a new guest, once, as a page's reload makes, then join again.
                    renewed = true
                    sessionChecked = false
                    closeSocket()
                    open()
                    break
                }
                stop(.unauthorized(Self.sessionEnded))
                break
            }
            notify(error.message)
        case .floorGranted, .floorBusy, .floorRevoked, .unknown:
            break
        }
        onMessage?(message)
    }
}
