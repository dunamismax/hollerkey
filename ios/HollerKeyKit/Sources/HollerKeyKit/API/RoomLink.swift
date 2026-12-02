import Foundation

/// A room's invite link as the app is handed one (P4.2, `D-5`): a universal link
/// `https://<server>/r/<code>`, with the Room Secret in its fragment when the room has
/// one (`#k=<secret>`), or in a debug build `hollerkey-test://open?invite=<code>&server=…`,
/// for the UI tests (the Simulator cannot open a universal link to a server on the Mac).
///
/// The fragment never leaves the device: it is read here and kept in memory, and no
/// request, socket message or log carries it (AGENTS.md section 8). The server sees the
/// code alone.
public struct RoomLink: Sendable, Hashable {
    public var server: Server
    public var code: String
    public var secret: RoomSecretFragment

    public init(server: Server, code: String, secret: RoomSecretFragment = .none) {
        self.server = server
        self.code = code
        self.secret = secret
    }

    /// The invite in a URL, or nil when it is not one: another path, another scheme, or a
    /// code of the wrong shape.
    public init?(url: URL) {
        guard let components = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return nil }
        let fragment = RoomSecretFragment(hash: components.percentEncodedFragment ?? "")
        switch components.scheme?.lowercased() ?? "" {
        case "https":
            guard let host = components.host,
                  let server = Server(origin: "https://\(host)" + (components.port.map { ":\($0)" } ?? "")),
                  let code = Self.code(inPath: components.percentEncodedPath)
            else { return nil }
            self.init(server: server, code: code, secret: fragment)
        #if DEBUG
            case Self.testScheme:
                let items = components.queryItems ?? []
                guard components.host == "open",
                      let code = items.first(where: { $0.name == "invite" })?.value, Self.isCode(code)
                else { return nil }
                let named = items.first(where: { $0.name == "server" })?.value
                let server = named.flatMap(Server.init(origin:)) ?? .live
                if named != nil && named.flatMap(Server.init(origin:)) == nil { return nil }
                self.init(server: server, code: code, secret: fragment)
        #endif
        default:
            return nil
        }
    }

    #if DEBUG
        /// The debug build's own scheme (`Config/Debug-Info.plist`).
        public static let testScheme = "hollerkey-test"
    #endif

    /// The link to share: the server's `/r/<code>`, with the Room Secret's fragment when
    /// there is one and `withSecret` asks for it.
    public func url(withSecret: Bool = true) -> URL {
        var text = server.url("/r/\(code)").absoluteString
        if withSecret, case .secret(let bytes) = secret { text += RoomSecretFragment.fragment(of: bytes) }
        return URL(string: text)!
    }

    /// The invite code in a path `/r/<code>`, or nil.
    static func code(inPath path: String) -> String? {
        let parts = path.split(separator: "/", omittingEmptySubsequences: false)
        guard parts.count == 3, parts[0].isEmpty, parts[1] == "r" else { return nil }
        let code = String(parts[2])
        return isCode(code) ? code : nil
    }

    /// An invite code's shape, as the room page's route takes it: 1 to 64 base64url
    /// characters (`P2.1`'s are 16; spoken codes come with `P2.2`).
    static func isCode(_ code: String) -> Bool {
        (1...64).contains(code.count)
            && code.unicodeScalars.allSatisfy { CharacterSet.base64URL.contains($0) }
    }
}

/// What a link's fragment says of a Room Secret, as the page reads it (`readFragment` in
/// `web/src/lib/voice/psk.ts`; `RoomLinkTests` hold the two to the same answers).
public enum RoomSecretFragment: Sendable, Hashable {
    /// The fragment has no `k=`.
    case none
    /// A link secret, 16 to 64 bytes.
    case secret([UInt8])
    /// It has one, and it is not a link secret: too short, too long, twice, or not
    /// base64url. The room screen says so, and joins no voice under it.
    case invalid

    public static let minBytes = 16
    public static let maxBytes = 64
    /// Minimum normalized characters for a spoken room passphrase (psk.ts's `PASSPHRASE_MIN_CHARS`).
    public static let passphraseMinChars = 12

    /// Normalizes a spoken room passphrase identically to `web/src/lib/voice/psk.ts`'s
    /// `normalizePassphrase`: NFKC, lowercased, runs of non-letter/non-number characters
    /// collapsed to single ASCII spaces, trimmed.
    public static func normalizePassphrase(_ phrase: String) -> String {
        let lower = phrase.precomposedStringWithCompatibilityMapping.lowercased()
        var out = ""
        var inSpace = true
        for scalar in lower.unicodeScalars {
            let props = scalar.properties
            if props.isAlphabetic || props.numericType != nil {
                out.unicodeScalars.append(scalar)
                inSpace = false
            } else if !inSpace {
                out.append(" ")
                inSpace = true
            }
        }
        if out.hasSuffix(" ") { out.removeLast() }
        return out
    }

    /// The fragment of a URL (`location.hash`), with or without its `#`.
    public init(hash: String) {
        let body = hash.hasPrefix("#") ? String(hash.dropFirst()) : hash
        let found = body.split(separator: "&", omittingEmptySubsequences: false).filter { $0.hasPrefix("k=") }
        guard !found.isEmpty else {
            self = .none
            return
        }
        guard found.count == 1, let bytes = Self.fromBase64URL(String(found[0].dropFirst(2))),
              (Self.minBytes...Self.maxBytes).contains(bytes.count)
        else {
            self = .invalid
            return
        }
        self = .secret(bytes)
    }

    /// `#k=<secret>`.
    public static func fragment(of secret: [UInt8]) -> String { "#k=" + toBase64URL(secret) }

    public static func toBase64URL(_ bytes: [UInt8]) -> String {
        Data(bytes).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    /// Unpadded base64url, one spelling a value: the bits past the last byte are zero.
    public static func fromBase64URL(_ text: String) -> [UInt8]? {
        guard text.unicodeScalars.allSatisfy({ CharacterSet.base64URL.contains($0) }), text.count % 4 != 1 else {
            return nil
        }
        var standard = text.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        standard += String(repeating: "=", count: (4 - standard.count % 4) % 4)
        guard let data = Data(base64Encoded: standard) else { return nil }
        let bytes = [UInt8](data)
        return toBase64URL(bytes) == text ? bytes : nil
    }
}

extension CharacterSet {
    /// `A`–`Z`, `a`–`z`, `0`–`9`, `-` and `_`, in ASCII alone.
    static let base64URL = CharacterSet(
        charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_")
}
