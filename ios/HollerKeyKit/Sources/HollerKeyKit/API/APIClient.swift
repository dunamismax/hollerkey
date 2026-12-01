import Foundation

/// How the client sends a request: `URLSession` in the app, a stand-in in tests.
public typealias Transport = @Sendable (URLRequest) async throws -> (Data, URLResponse)

/// A refused or unreadable answer from the HTTP API.
public enum APIError: Error, Sendable, Equatable {
    /// The server answered with a status other than 2xx, and its `detail` when it gave one.
    case status(Int, detail: String?)
    /// Too many requests (429), and how many seconds to wait. Never retried by itself.
    case limited(detail: String?, retryAfter: Int?)
    /// The answer was not the JSON the route promises.
    case unreadable(String)
    /// No answer reached the app.
    case unreachable(String)
}

extension APIError: LocalizedError {
    public var errorDescription: String? {
        switch self {
        case let .status(code, detail): detail ?? "The server answered \(code)."
        case let .limited(detail, _): detail ?? "Too many requests: wait a moment."
        case .unreadable: "The server's answer could not be read."
        case .unreachable: "The server cannot be reached. Check the connection and try again."
        }
    }
}

/// The HTTP API (`/api/*`, docs/protocol.md), as a page uses it (`web/src/lib/room/client.ts`),
/// ported from RiverMind Poker's.
///
/// It sends no `Origin`: the server serves a request without one from a client that is not
/// a browser (`originAllowed`). The guest's `hk_session` cookie is kept per server in a
/// `SessionStore`, the Keychain in the app; the client sends it with every request and
/// keeps whatever `Set-Cookie: hk_session=…` it is given, which is how the server makes and
/// renews a guest. The URL session stores no cookies or cache of its own. Every request
/// names the build (`HollerKey-Client: ios/<build>`).
///
/// One request for each thing asked of it, as a page does. A 429 is reported, never
/// retried; a 401 on any route but `POST /api/session` and `DELETE /api/guest` means the
/// session ended, and the client makes the guest again and asks once more.
public struct APIClient: Sendable {
    public let server: Server
    public let session: any SessionStore
    private let transport: Transport

    public init(server: Server, session: any SessionStore = MemorySessionStore(), transport: @escaping Transport) {
        self.server = server
        self.session = session
        self.transport = transport
    }

    /// How long a request may wait for the server before it fails: a phone on a poor
    /// network gets a clear "cannot be reached" and a way to try again, not a long spinner.
    /// A debug build against a local server raises it (`debugTimeout`): CI's starved macOS
    /// runner once took longer than 15 s to answer (RiverMind `31a1977`).
    public static let defaultTimeout: TimeInterval = 15
    public static let debugTimeout: TimeInterval = 60

    /// A client over an ephemeral `URLSession` that keeps no cookies or cache.
    public init(
        server: Server, session: any SessionStore = MemorySessionStore(), timeout: TimeInterval = APIClient.defaultTimeout
    ) {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        configuration.urlCache = nil
        configuration.timeoutIntervalForRequest = timeout
        let urlSession = URLSession(configuration: configuration)
        self.init(server: server, session: session) { request in try await urlSession.data(for: request) }
    }

    /// The app's own client for `server`: the session kept in the Keychain for that server.
    public static func app(server: Server, timeout: TimeInterval = APIClient.defaultTimeout) -> APIClient {
        APIClient(server: server, session: KeychainSessionStore(server: server), timeout: timeout)
    }

    // MARK: - The routes

    /// `GET /api/config`: the protocol, the callsign's length, the oldest build served.
    public func config() async throws -> ConfigResponse {
        try await send("GET", "/api/config", renew: false)
    }

    /// `POST /api/session`: the guest this app is on this server, made on the first call
    /// and renewed when its cookie is a day old.
    public func startSession() async throws -> SessionResponse {
        try await send("POST", "/api/session", body: Optional<Empty>.none, renew: false)
    }

    /// `PATCH /api/guest`: a new callsign, or with nil a new random one.
    public func rename(_ callsign: String?) async throws -> GuestResponse {
        try await send("PATCH", "/api/guest", body: RenameGuestRequest(callsign: callsign))
    }

    /// `DELETE /api/guest`: Burn Identity (`D-3`). The server erases the guest and clears
    /// the cookie, and the client forgets it too; the next `startSession` makes someone new.
    /// Not retried as a new guest on a 401: there is nobody left to burn.
    public func burn() async throws {
        let _: Empty? = try await send("DELETE", "/api/guest", body: Optional<Empty>.none, renew: false)
        session.save(nil)
    }

    /// `POST /api/rooms`: a room, its maker admitted and joining it by its id.
    public func createRoom(_ request: CreateRoomRequest) async throws -> CreateRoomResponse {
        try await send("POST", "/api/rooms", body: request)
    }

    /// `POST /api/rooms/quick`: Drop a Line, a 1-on-1 call with a one-time invite.
    public func dropALine() async throws -> CreateRoomResponse {
        try await send("POST", "/api/rooms/quick", body: Optional<Empty>.none)
    }

    /// `POST /api/rooms/{id}/voice`: a voice token, good once within a minute.
    public func voiceGrant(room: String) async throws -> VoiceGrantResponse {
        try await send("POST", "/api/rooms/\(Self.segment(room))/voice", body: Optional<Empty>.none)
    }

    /// `POST /api/rooms/{id}/invites`: another way into the room (P2.2, the app's P4.3c): a
    /// link that works for a while or lets so many in, or with `spoken` a channel code.
    public func createInvite(room: String, _ request: CreateInviteRequest) async throws -> InviteLink {
        try await send("POST", "/api/rooms/\(Self.segment(room))/invites", body: request)
    }

    /// `POST /api/rooms/{id}/invites/rotate`: the host retires every link of the room for a
    /// new permanent one, which answers.
    public func rotateInvites(room: String, spoken: Bool = false) async throws -> InviteLink {
        try await send("POST", "/api/rooms/\(Self.segment(room))/invites/rotate", body: RotateInvitesRequest(spoken: spoken))
    }

    /// `GET /api/relations`: everyone this guest muted or blocked (P2.5a).
    public func relations() async throws -> RelationsResponse {
        try await send("GET", "/api/relations")
    }

    /// `PUT /api/relations/{ref}`: mute or block someone in a room with this guest. A block
    /// stops audio both ways at the voice service, in every room the two share.
    public func setRelation(ref: String, kind: RelationKind) async throws {
        let _: Empty? = try await send("PUT", "/api/relations/\(Self.segment(ref))", body: SetRelationRequest(kind: kind))
    }

    /// `DELETE /api/relations/{ref}`: undo a mute or a block.
    public func clearRelation(ref: String) async throws {
        let _: Empty? = try await send("DELETE", "/api/relations/\(Self.segment(ref))", body: Optional<Empty>.none)
    }

    /// `POST /api/reports`: report what someone said in a room's voice. Nothing was recorded:
    /// the report names them and the room.
    public func report(room: String, ref: String) async throws {
        let _: Empty? = try await send("POST", "/api/reports", body: CreateReportRequest(room: room, ref: ref))
    }

    /// The handshake of a WebSocket on this server (`/ws`, `/voice`), with the session
    /// cookie, the build's header and no `Origin`, as the API's requests go.
    public func webSocketRequest(_ path: String) -> URLRequest {
        var components = URLComponents(url: server.url(path), resolvingAgainstBaseURL: false)!
        components.scheme = server.origin.scheme == "https" ? "wss" : "ws"
        var request = URLRequest(url: components.url!)
        request.setValue(AppBuild.clientHeader, forHTTPHeaderField: AppBuild.clientHeaderName)
        if let cookie = session.load(), !cookie.isEmpty {
            request.setValue("\(SessionCookie.name)=\(cookie)", forHTTPHeaderField: "Cookie")
        }
        return request
    }

    // MARK: - Sending

    /// Nothing: a body not sent, or an answer of none (204).
    struct Empty: Codable, Sendable {}

    /// A path segment with everything but unreserved characters escaped.
    static func segment(_ text: String) -> String {
        text.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-._~")))
            ?? text
    }

    func request(_ method: String, _ path: String, body: Data?) -> URLRequest {
        var request = URLRequest(url: server.url(path))
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue(AppBuild.clientHeader, forHTTPHeaderField: AppBuild.clientHeaderName)
        if let body {
            request.httpBody = body
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        if let cookie = session.load(), !cookie.isEmpty {
            request.setValue("\(SessionCookie.name)=\(cookie)", forHTTPHeaderField: "Cookie")
        }
        return request
    }

    func send<T: Decodable>(_ method: String, _ path: String, renew: Bool = true) async throws -> T {
        try await send(method, path, body: Optional<Empty>.none, renew: renew)
    }

    func send<T: Decodable, B: Encodable>(_ method: String, _ path: String, body: B?, renew: Bool = true) async throws
        -> T
    {
        let data = try body.map { try JSONEncoder().encode($0) }
        do {
            return try await exchange(request(method, path, body: data))
        } catch APIError.status(401, _) where renew {
            // The session ended (expired, burned in another app, or a secret the server no
            // longer has): a new guest, as a page's reload makes, then the request once more.
            _ = try await startSession()
            return try await exchange(request(method, path, body: data))
        }
    }

    func exchange<T: Decodable>(_ request: URLRequest) async throws -> T {
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await transport(request)
        } catch is CancellationError {
            throw CancellationError()
        } catch let error as URLError where error.code == .cancelled {
            throw CancellationError()
        } catch {
            throw APIError.unreachable(error.localizedDescription)
        }
        guard let http = response as? HTTPURLResponse else { throw APIError.unreadable("not an HTTP response") }
        if let header = http.value(forHTTPHeaderField: "Set-Cookie"),
           let value = SessionCookie.value(fromSetCookie: header)
        {
            session.save(value.isEmpty ? nil : value)
        }
        if http.statusCode == 429 {
            let wait = http.value(forHTTPHeaderField: "Retry-After").flatMap { Int($0) }
            throw APIError.limited(detail: Self.detail(of: data), retryAfter: wait)
        }
        guard (200..<300).contains(http.statusCode) else {
            throw APIError.status(http.statusCode, detail: Self.detail(of: data))
        }
        if http.statusCode == 204 || data.isEmpty, let none = Optional<Empty>.none as? T {
            return none
        }
        do {
            return try JSONDecoder().decode(T.self, from: data)
        } catch {
            throw APIError.unreadable(String(describing: error))
        }
    }

    /// The `detail` of an error body, `{"detail": "..."}`.
    static func detail(of data: Data) -> String? {
        (try? JSONDecoder().decode(HttpError.self, from: data))?.detail
    }
}
