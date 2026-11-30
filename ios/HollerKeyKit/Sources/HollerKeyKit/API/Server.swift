import Foundation

/// A HollerKey server the app talks to (P4.2, `D-12`): `https://hollerkey.com` by default,
/// or any self-hosted `https://` server the person adds (`Q-7`). Plain HTTP is a debug
/// build's alone, and only to this machine (the Simulator shares the Mac's loopback), so a
/// release build talks to `https://` servers and nothing else (AGENTS.md section 8).
public struct Server: Sendable, Hashable, Codable {
    /// The origin every route hangs from, such as `https://hollerkey.com`.
    public let origin: URL

    /// The live site.
    public static let live = Server(validated: URL(string: "https://hollerkey.com")!)

    /// The environment variable a debug build reads, as `http://127.0.0.1:4386`.
    public static let environmentKey = "HOLLERKEY_SERVER"

    private init(validated origin: URL) {
        self.origin = origin
    }

    /// A server at an origin: `https` (or, in a debug build, `http` to a loopback host), a
    /// host, an optional port, and no path, query, fragment or user. A host typed without
    /// a scheme is taken as `https://`.
    public init?(origin text: String) {
        var trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmed.contains("://") { trimmed = "https://" + trimmed }
        guard let components = URLComponents(string: trimmed),
              let scheme = components.scheme?.lowercased(),
              let host = components.host?.lowercased(), !host.isEmpty,
              components.path.isEmpty || components.path == "/",
              components.query == nil, components.fragment == nil,
              components.user == nil, components.password == nil
        else { return nil }
        guard scheme == "https" || (scheme == "http" && Self.allowsPlain(host: host)) else { return nil }
        var clean = URLComponents()
        clean.scheme = scheme
        clean.host = host
        clean.port = components.port == (scheme == "https" ? 443 : 80) ? nil : components.port
        guard let url = clean.url else { return nil }
        self.init(validated: url)
    }

    /// Whether plain HTTP may reach `host`: in a debug build, this machine alone.
    static func allowsPlain(host: String) -> Bool {
        #if DEBUG
            return ["127.0.0.1", "localhost", "::1", "[::1]"].contains(host)
        #else
            return false
        #endif
    }

    /// The server named by `HOLLERKEY_SERVER`, or nil when it is missing or not an origin.
    public static func from(environment: [String: String]) -> Server? {
        environment[environmentKey].flatMap(Server.init(origin:))
    }

    /// The host as people read it: `hollerkey.com`, or `example.org:8443`.
    public var name: String {
        let host = origin.host() ?? origin.absoluteString
        return origin.port.map { "\(host):\($0)" } ?? host
    }

    /// The URL of a path such as `/api/config`.
    public func url(_ path: String) -> URL {
        precondition(path.hasPrefix("/"), "a path starts with a slash")
        return URL(string: origin.absoluteString + path)!
    }

    public init(from decoder: any Decoder) throws {
        let text = try decoder.singleValueContainer().decode(String.self)
        guard let server = Server(origin: text) else {
            throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath, debugDescription: "not a server"))
        }
        self = server
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(origin.absoluteString)
    }
}

/// The servers the person has agreed to use on this device (`Q-7`), kept in
/// `UserDefaults`: the live site always, and each self-hosted server once the person
/// said yes to it. A link to a server not on the list asks first, naming its domain, and
/// the app connects to it, or makes a session there, only after a yes.
public protocol ServerList: Sendable {
    func load() -> [Server]
    func save(_ servers: [Server])
}

extension ServerList {
    /// Whether the app may talk to `server` without asking.
    public func trusts(_ server: Server) -> Bool { server == .live || load().contains(server) }

    /// Remember that the person agreed to `server`.
    public func trust(_ server: Server) {
        var servers = load()
        guard server != .live, !servers.contains(server) else { return }
        servers.append(server)
        save(servers)
    }

    /// Forget a server the person added.
    public func forget(_ server: Server) { save(load().filter { $0 != server }) }
}

public struct DefaultsServerList: ServerList, @unchecked Sendable {
    public static let key = "hollerkey.servers"
    let defaults: UserDefaults

    public init(defaults: UserDefaults = .standard) { self.defaults = defaults }

    public func load() -> [Server] {
        (defaults.stringArray(forKey: Self.key) ?? []).compactMap(Server.init(origin:))
    }

    public func save(_ servers: [Server]) {
        defaults.set(servers.map(\.origin.absoluteString), forKey: Self.key)
    }
}
