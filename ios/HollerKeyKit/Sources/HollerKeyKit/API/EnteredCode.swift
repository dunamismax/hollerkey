import Foundation

/// What someone typed, pasted or scanned to get into a room (P4.2b, `D-5`), read as the
/// console page reads it (`enteredCode` in `web/src/lib/room/codes.ts`; `EnteredCodeTests`
/// hold the two to the same answer for every case of `links.json`): a short spoken code in
/// its one form (`XXXX-XXXX`, from 30 characters none of which reads or sounds like another),
/// a link's code (16 base64url characters), or the code of a pasted link (`…/r/<code>`, its
/// `#k=` fragment kept). Nothing here leaves the device; the server is sent the code alone.
public enum EnteredCode {
    /// The characters of a spoken code (codes.ts's `SPOKEN_ALPHABET`).
    public static let spokenAlphabet = "23456789ABCDEFGHJKMNPQRSTVWXYZ"

    /// A code and the fragment that came with it (`""` or `#…`), as `enteredCode` answers.
    public struct Read: Sendable, Hashable {
        public var code: String
        public var fragment: String

        public init(code: String, fragment: String) {
            self.code = code
            self.fragment = fragment
        }
    }

    /// What the console says when the text is none of these, as the page says it.
    public static let notACode = "That is not a channel code or a link. A channel code looks like K7QM-4TZX."

    /// A spoken code as typed (either case, the hyphen or one space optional) in its one
    /// form, or nil if it is not one.
    public static func spoken(_ typed: String) -> String? {
        let text = trimmed(typed)
        let scalars = Array(text.unicodeScalars)
        let letters: [Unicode.Scalar]
        switch scalars.count {
        case 8: letters = scalars
        case 9 where scalars[4] == "-" || scalars[4] == " ": letters = Array(scalars[0..<4] + scalars[5...])
        default: return nil
        }
        let upper = letters.map { Character($0).uppercased() }
        guard upper.allSatisfy({ $0.count == 1 && spokenAlphabet.contains($0) }) else { return nil }
        let bare = upper.joined()
        return "\(bare.prefix(4))-\(bare.dropFirst(4))"
    }

    /// The code the text names, or nil when it names none (`enteredCode`).
    public static func read(_ typed: String) -> Read? {
        let text = trimmed(typed)
        if let spoken = spoken(text) { return Read(code: spoken, fragment: "") }
        if isLinkCode(text) { return Read(code: text, fragment: "") }
        // `/\/r\/([A-Za-z0-9_-]{16})\/?(#.*)?$/`: `/r/<code>`, an optional slash, then a
        // fragment running to the end with no line end in it, or the end. The regular
        // expression takes the leftmost such match: each `#` in order, then the end.
        let splits = text.indices.filter { text[$0] == "#" } + [text.endIndex]
        for split in splits {
            let fragment = String(text[split...])
            guard !fragment.unicodeScalars.contains(where: lineEnds.contains) else { continue }
            var rest = text[..<split]
            if rest.hasSuffix("/") { rest = rest.dropLast() }
            guard rest.count >= 19 else { continue }
            let code = String(rest.suffix(16))
            if rest.dropLast(16).hasSuffix("/r/"), isLinkCode(code) { return Read(code: code, fragment: fragment) }
        }
        return nil
    }

    /// What JavaScript's `.` does not match.
    static let lineEnds: Set<Unicode.Scalar> = ["\n", "\r", "\u{2028}", "\u{2029}"]

    /// A link's code: 16 base64url characters (codes.ts's `INVITE_CODE`).
    static func isLinkCode(_ text: String) -> Bool {
        text.unicodeScalars.count == 16 && text.unicodeScalars.allSatisfy { CharacterSet.base64URL.contains($0) }
    }

    /// JavaScript's `trim()`: white space and line ends at either end.
    static func trimmed(_ text: String) -> String {
        text.trimmingCharacters(in: .whitespacesAndNewlines.union(CharacterSet(charactersIn: "\u{FEFF}")))
    }
}

extension RoomLink {
    /// The invite in what someone typed or pasted on the console (P4.2b), or nil. A whole
    /// link opens as tapping it would, on the server it names (`RoomOpener` asks first about
    /// one the person has not agreed to, `Q-7`); a spoken code, a link's code, or the end of
    /// a link is the room of that code on the console's server, as on the page.
    public static func entered(_ typed: String, on server: Server) -> RoomLink? {
        let text = EnteredCode.trimmed(typed)
        if text.contains("://"), let url = URL(string: text), let link = RoomLink(url: url) { return link }
        guard let read = EnteredCode.read(text) else { return nil }
        return RoomLink(server: server, code: read.code, secret: RoomSecretFragment(hash: read.fragment))
    }

    /// The invite in a QR code's text (P4.2b), or nil when it holds no HollerKey invite link:
    /// the Invite Sheet's code is the link itself, with its `#k=` Room Secret when shown with it.
    public static func scanned(_ payload: String) -> RoomLink? {
        let text = EnteredCode.trimmed(payload)
        guard let url = URL(string: text) else { return nil }
        return RoomLink(url: url)
    }

    /// What the scanner says when a QR code holds no invite.
    public static let notAnInvite = "That QR code is not a HollerKey invite."
}
