import Foundation
import Observation
import Security

/// The console (the site's `/`, P3.1) as the app has it (P4.3a): the guest this app is on
/// the chosen server, their callsign (edited, randomized or burned), the options of the
/// next room, and the four keys that each make a room in one tap. Making a room gives the
/// link the app then opens, as the page goes to its room's link; a Room Secret is made here
/// on the device and travels only in the link's fragment (`D-2`).
@MainActor
@Observable
public final class Console {
    public static let tuning = "Tuning in…"
    public static let onAir = "On the air"
    public static let offAir = "Off the air"
    public static let burned = "Identity burned"
    public static let outdated = "Update needed"
    public static let tooOld =
        "This build of the app is older than this server serves. Update HollerKey from the App Store to use it."

    /// The server the console talks to.
    public private(set) var server: Server
    public private(set) var guest: SessionResponse?
    /// The status line beside the mark.
    public private(set) var status = Console.tuning
    /// What went wrong last, in words.
    public private(set) var failure: String?
    /// The key whose room is being made: every key waits meanwhile.
    public private(set) var making: String?

    // The next room's options.
    public var persistent = false
    public var control = FloorControl.single
    public var locked = false

    @ObservationIgnored private let client: @MainActor (Server) -> APIClient
    @ObservationIgnored private var api: APIClient
    @ObservationIgnored private let secret: @Sendable () -> [UInt8]

    public init(
        server: Server = .live, client: @escaping @MainActor (Server) -> APIClient,
        secret: @escaping @Sendable () -> [UInt8] = Console.newLinkSecret
    ) {
        self.server = server
        self.client = client
        self.secret = secret
        api = client(server)
    }

    /// 16 random bytes, as the page's `newLinkSecret` makes (psk.ts's `FRAGMENT_NEW_BYTES`).
    public static let newLinkSecret: @Sendable () -> [UInt8] = {
        var bytes = [UInt8](repeating: 0, count: 16)
        let status = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
        precondition(status == errSecSuccess, "no random bytes")
        return bytes
    }

    /// The server still serves this build (`GET /api/config`'s `oldest_app_build`).
    public private(set) var supported = true

    /// Asks whether the server serves this build, then makes (or renews) the guest there:
    /// the page's first visit. A build older than the server serves makes nobody and says so.
    public func start() async {
        do {
            supported = AppBuild.isSupported(by: try await api.config())
            guard supported else {
                guest = nil
                status = Self.outdated
                failure = Self.tooOld
                return
            }
            guest = try await api.startSession()
            status = Self.onAir
            failure = nil
        } catch {
            guest = nil
            status = Self.offAir
            failure = Self.words(error, or: "The server cannot be reached.")
        }
    }

    /// Talks to another server from now on, and makes the guest there.
    public func use(_ server: Server) async {
        guard server != self.server else { return }
        self.server = server
        api = client(server)
        guest = nil
        status = Self.tuning
        await start()
    }

    /// Makes a room with one of the console's keys (`RoomWords.consoleActions`' ids) and
    /// returns the link to open, or nil with `failure` saying why.
    public func make(_ action: String) async -> RoomLink? {
        guard making == nil, guest != nil else { return nil }
        making = action
        failure = nil
        defer { making = nil }
        do {
            let made: CreateRoomResponse
            if action == "line" {
                made = try await api.dropALine()
            } else {
                let mode = RoomMode(rawValue: action)
                made = try await api.createRoom(
                    CreateRoomRequest(
                        mode: mode, persistent: persistent,
                        floor: mode == .walkieTalkie ? FloorPolicy(control: control, seconds: 60) : nil))
            }
            return RoomLink(server: server, code: made.invite.code, secret: locked ? .secret(secret()) : .none)
        } catch {
            failure = Self.words(error, or: "The room could not be made.")
            return nil
        }
    }

    /// The invite in a channel code or link typed or pasted on the console (P4.2b), to open
    /// as its link would: a whole link on its own server, a code on this one. Nil, with
    /// `failure` saying so in the page's words, when it is neither.
    public func join(_ typed: String) -> RoomLink? {
        guard let link = RoomLink.entered(typed, on: server) else {
            failure = EnteredCode.notACode
            return nil
        }
        failure = nil
        return link
    }

    /// The invite in a QR code the console's scanner read (P4.2b), or nil with `failure`
    /// saying it is not one.
    public func scanned(_ payload: String) -> RoomLink? {
        guard let link = RoomLink.scanned(payload) else {
            failure = RoomLink.notAnInvite
            return nil
        }
        failure = nil
        return link
    }

    /// A new callsign, or with nil a new random one; false with `failure` saying why.
    @discardableResult
    public func rename(_ callsign: String?) async -> Bool {
        guard let guest else { return false }
        failure = nil
        do {
            let renamed = try await api.rename(callsign)
            self.guest = SessionResponse(ref: renamed.ref, callsign: renamed.callsign, created: guest.created)
            return true
        } catch {
            failure = Self.words(error, or: "The callsign could not be changed.")
            return false
        }
    }

    /// Burn Identity (`D-3`): the guest is erased everywhere, and a new one made.
    public func burn() async {
        failure = nil
        do {
            try await api.burn()
            guest = nil
            status = Self.burned
            guest = try await api.startSession()
            status = Self.onAir
        } catch {
            failure = Self.words(error, or: "The identity could not be burned.")
        }
    }

    static func words(_ error: any Error, or fallback: String) -> String {
        (error as? APIError)?.errorDescription ?? fallback
    }
}
