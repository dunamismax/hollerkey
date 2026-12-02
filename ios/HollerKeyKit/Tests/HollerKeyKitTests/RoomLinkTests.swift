import Foundation
import Testing

@testable import HollerKeyKit

/// `RoomLink` and `RoomSecretFragment` (P4.2): an invite's universal link read as the
/// room page reads it, the fragment answered as `readFragment` answers it for every case
/// of `links.json`, which `pnpm ios:fixtures` writes from psk.ts.
struct RoomLinkTests {
    struct Fixture: Decodable {
        struct Case: Decodable { let hash: String; let kind: String; let secret: String? }
        let fragments: [Case]
    }

    @Test func everyFragmentAsThePageReadsIt() throws {
        let fixture = try JSONDecoder().decode(
            Fixture.self, from: Data(contentsOf: fixtures.appending(path: "links.json")))
        #expect(fixture.fragments.count >= 20)
        for one in fixture.fragments {
            let read = RoomSecretFragment(hash: one.hash)
            switch one.kind {
            case "none": #expect(read == .none, "\(one.hash)")
            case "invalid": #expect(read == .invalid, "\(one.hash)")
            case "secret": #expect(read == .secret(unhex(one.secret!)), "\(one.hash)")
            default: Issue.record("unknown kind \(one.kind)")
            }
        }
    }

    @Test func aUniversalLinkNamesItsServerCodeAndSecret() throws {
        let secret: [UInt8] = Array(0..<16)
        let url = URL(string: "https://hollerkey.com/r/pQ7xT2mN9aBcDeF0" + RoomSecretFragment.fragment(of: secret))!
        let link = try #require(RoomLink(url: url))
        #expect(link.server == .live)
        #expect(link.code == "pQ7xT2mN9aBcDeF0")
        #expect(link.secret == .secret(secret))
        #expect(link.url() == url)
        #expect(link.url(withSecret: false).absoluteString == "https://hollerkey.com/r/pQ7xT2mN9aBcDeF0")
        let selfHosted = try #require(RoomLink(url: URL(string: "https://Radio.Example.org:8443/r/abc_DEF-1")!))
        #expect(selfHosted.server.name == "radio.example.org:8443")
        #expect(selfHosted.secret == .none)
    }

    @Test func otherLinksAreNotInvites() {
        for text in [
            "https://hollerkey.com/", "https://hollerkey.com/r/", "https://hollerkey.com/r/a/b",
            "https://hollerkey.com/x/abc", "https://hollerkey.com/r/ab%20c", "http://hollerkey.com/r/abc",
            "https://hollerkey.com/r/" + String(repeating: "a", count: 65), "mailto:someone@example.org",
        ] {
            #expect(RoomLink(url: URL(string: text)!) == nil, "\(text)")
        }
    }

    #if DEBUG
        @Test func theDebugSchemeOpensAnInviteOnALocalServer() throws {
            let link = try #require(
                RoomLink(url: URL(string: "hollerkey-test://open?invite=abc&server=http://127.0.0.1:4386")!))
            #expect(link.server.origin.absoluteString == "http://127.0.0.1:4386")
            #expect(link.code == "abc")
            #expect(RoomLink(url: URL(string: "hollerkey-test://open?invite=abc")!)?.server == .live)
            #expect(RoomLink(url: URL(string: "hollerkey-test://open?invite=abc&server=http://10.0.0.1")!) == nil)
            #expect(RoomLink(url: URL(string: "hollerkey-test://other?invite=abc")!) == nil)
        }
    #endif

    @Test func passphrasesNormalizeAsThePageNormalizesThem() {
        #expect(
            RoomSecretFragment.normalizePassphrase("Correct horse, battery staple!")
                == "correct horse battery staple"
        )
        #expect(
            RoomSecretFragment.normalizePassphrase("  Velvet Harbor,   quiet LANTERN orbit  ")
                == "velvet harbor quiet lantern orbit"
        )
        #expect(RoomSecretFragment.normalizePassphrase("   ---  ") == "")
        #expect(RoomSecretFragment.normalizePassphrase("Café 42 — North!").count >= RoomSecretFragment.passphraseMinChars)
    }
}
