import Foundation
import Testing

@testable import HollerKeyKit

/// `EnteredCode` and `RoomLink.entered`/`scanned` (P4.2b): a spoken code, a link's code or a
/// pasted link read as the console page reads it, for every case of `links.json`, which
/// `pnpm ios:fixtures` writes from codes.ts's `enteredCode`; and a QR code's text taken
/// only when it is an invite link.
struct EnteredCodeTests {
    struct Fixture: Decodable {
        struct Read: Decodable { let code: String; let fragment: String }
        struct Case: Decodable { let typed: String; let read: Read? }
        let entered: [Case]
    }

    @Test func everyCodeAsTheConsolePageReadsIt() throws {
        let fixture = try JSONDecoder().decode(
            Fixture.self, from: Data(contentsOf: fixtures.appending(path: "links.json")))
        #expect(fixture.entered.count >= 30)
        for one in fixture.entered {
            let read = EnteredCode.read(one.typed)
            #expect(read?.code == one.read?.code, "\(one.typed)")
            #expect(read?.fragment == one.read?.fragment, "\(one.typed)")
        }
    }

    @Test func aSpokenCodeHasOneForm() {
        #expect(EnteredCode.spoken("k7qm 4tzx") == "K7QM-4TZX")
        #expect(EnteredCode.spoken("K7QM4TZX") == "K7QM-4TZX")
        #expect(EnteredCode.spoken("K7QM–4TZX") == nil)
        #expect(EnteredCode.spoken("K7QM-4TZÉ") == nil)
        #expect(EnteredCode.spokenAlphabet.count == 30)
        for confusing in ["0", "O", "1", "I", "L", "U"] {
            #expect(!EnteredCode.spokenAlphabet.contains(confusing))
        }
    }

    @Test func aTypedCodeOpensOnTheConsolesServer() throws {
        let own = try #require(Server(origin: "https://radio.example.org"))
        let spoken = try #require(RoomLink.entered(" k7qm4tzx ", on: own))
        #expect(spoken == RoomLink(server: own, code: "K7QM-4TZX"))
        let code = try #require(RoomLink.entered("pQ7xT2mN9aBcDeF0", on: own))
        #expect(code.server == own && code.code == "pQ7xT2mN9aBcDeF0" && code.secret == .none)
        // The end of a link, with no server: the console's, its fragment kept.
        let secret: [UInt8] = Array(0..<16)
        let tail = try #require(
            RoomLink.entered("/r/pQ7xT2mN9aBcDeF0" + RoomSecretFragment.fragment(of: secret), on: own))
        #expect(tail.server == own && tail.secret == .secret(secret))
        #expect(RoomLink.entered("hello there", on: own) == nil)
        #expect(RoomLink.entered("K0QM-4TZX", on: own) == nil)
    }

    @Test func aWholeLinkOpensOnTheServerItNames() throws {
        let secret: [UInt8] = Array(0..<16)
        let link = try #require(
            RoomLink.entered(
                "  https://hollerkey.com/r/pQ7xT2mN9aBcDeF0" + RoomSecretFragment.fragment(of: secret) + "\n",
                on: Server(origin: "https://radio.example.org")!))
        #expect(link.server == .live && link.code == "pQ7xT2mN9aBcDeF0" && link.secret == .secret(secret))
        let other = try #require(RoomLink.entered("https://radio.example.org/r/K7QM-4TZX", on: .live))
        #expect(other.server.name == "radio.example.org" && other.code == "K7QM-4TZX")
        // A link the app would not open (plain HTTP) is not read as a code on the console's server.
        #expect(RoomLink.entered("http://radio.example.org/r/pQ7xT2mN9aBcDeF0", on: .live)?.server == .live)
    }

    @Test func aQRCodeOpensOnlyAnInviteLink() throws {
        let secret: [UInt8] = Array(0..<32)
        let text = "https://hollerkey.com/r/pQ7xT2mN9aBcDeF0" + RoomSecretFragment.fragment(of: secret)
        let link = try #require(RoomLink.scanned(text))
        #expect(link.server == .live && link.secret == .secret(secret))
        #expect(link.url() == URL(string: text))
        let selfHosted = try #require(RoomLink.scanned("https://radio.example.org:8443/r/pQ7xT2mN9aBcDeF0"))
        #expect(selfHosted.server.name == "radio.example.org:8443")
        for payload in [
            "K7QM-4TZX", "pQ7xT2mN9aBcDeF0", "https://hollerkey.com/", "http://hollerkey.com/r/pQ7xT2mN9aBcDeF0",
            "WIFI:S:home;T:WPA;P:secret;;", "https://example.com/r/a/b", "",
        ] {
            #expect(RoomLink.scanned(payload) == nil, "\(payload)")
        }
    }
}
