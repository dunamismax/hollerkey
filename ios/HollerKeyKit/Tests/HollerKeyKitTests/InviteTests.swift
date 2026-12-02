import CoreImage
import Foundation
import Testing

@testable import HollerKeyKit

/// The app's Invite Sheet and channel dial (P4.3c): the dial's positions as presets.ts
/// keeps them, the sheet's links, codes and new link through the API, and the QR code read
/// back from its picture.
@MainActor
@Suite struct InviteTests {
    static let server = Server(origin: "https://example.org")!
    static let secret: [UInt8] = Array(1...16)

    func link(_ code: String, secret: Bool = false, server: Server = InviteTests.server) -> RoomLink {
        RoomLink(server: server, code: code, secret: secret ? .secret(Self.secret) : .none)
    }

    // MARK: - The dial

    @Test func theDialKeepsALinkInItsOwnPositionOrTheFirstFreeOne() {
        let store = MemoryDialStore()
        let dial = ChannelDial(store: store)
        #expect(dial.isEmpty)
        #expect(dial.presets.count == 8)
        #expect(dial.save(link("aaaaaaaaaaaaaaaa", secret: true), label: "  Base\n camp ", mode: .walkieTalkie) == 0)
        #expect(dial.save(link("bbbbbbbbbbbbbbbb"), label: "", mode: .call) == 1)
        // The same room again keeps its position, its label and secret as now given.
        #expect(dial.save(link("aaaaaaaaaaaaaaaa"), label: "Base", mode: .walkieTalkie) == 0)
        #expect(dial.presets[0]?.label == "Base")
        #expect(dial.presets[0]?.fragment == "")
        #expect(dial.presets[1]?.label == "Channel")
        // Another server's room of the same code is another channel.
        let other = Server(origin: "https://radio.example.net")!
        #expect(dial.save(link("aaaaaaaaaaaaaaaa", server: other), label: "Away", mode: .meeting) == 2)
        dial.forget(1)
        #expect(dial.presets[1] == nil)
        #expect(dial.save(link("cccccccccccccccc"), label: String(repeating: "x", count: 40), mode: .call) == 1)
        #expect(dial.presets[1]?.label.count == ChannelDial.labelMax)
        // Kept: a new dial on the same store reads the same.
        #expect(ChannelDial(store: store).presets == dial.presets)
    }

    @Test func aFullDialSaysSoAndKeepsWhatItHas() {
        let dial = ChannelDial(store: MemoryDialStore())
        for (slot, letter) in "abcdefgh".enumerated() {
            #expect(dial.save(link(String(repeating: letter, count: 16)), label: "CH", mode: .call) == slot)
        }
        #expect(dial.save(link("zzzzzzzzzzzzzzzz"), label: "One more", mode: .call) == nil)
        #expect(dial.save(link("dddddddddddddddd"), label: "Again", mode: .call) == 3)
    }

    @Test func aSavedLinkOpensWithItsRoomSecret() throws {
        let dial = ChannelDial(store: MemoryDialStore())
        dial.save(link("aaaaaaaaaaaaaaaa", secret: true), label: "Locked", mode: .walkieTalkie)
        let opened = try #require(dial.presets[0]?.link)
        #expect(opened == link("aaaaaaaaaaaaaaaa", secret: true))
        #expect(opened.url().absoluteString == "https://example.org/r/aaaaaaaaaaaaaaaa#k=AQIDBAUGBwgJCgsMDQ4PEA")
    }

    @Test func theDialReadsLenientlyWhatItCannotUse() throws {
        let store = MemoryDialStore()
        let good = #"{"server":"https://example.org","code":"aaaaaaaaaaaaaaaa","fragment":"","label":"Good","mode":"call"}"#
        let kept = """
            [\(good),
             {"server":"http://example.org","code":"bbbbbbbbbbbbbbbb","fragment":"","label":"Plain","mode":"call"},
             {"server":"https://example.org","code":"no/slash","fragment":"","label":"Bad code","mode":"call"},
             {"server":"https://example.org","code":"cccccccccccccccc","fragment":"#k=short","label":"Bad secret","mode":"call"},
             {"server":"https://example.org","code":"dddddddddddddddd","fragment":"","label":"Odd mode","mode":"party"},
             null, 7, \(good), \(good)]
            """
        store.save(Data(kept.utf8))
        let dial = ChannelDial(store: store)
        #expect(dial.presets.map { $0?.label } == ["Good", nil, nil, nil, nil, nil, nil, "Good"])
        store.save(Data("not json".utf8))
        #expect(ChannelDial(store: store).isEmpty)
    }

    @Test func aNewLinkMovesTheDialToItKeepingTheSecret() {
        let dial = ChannelDial(store: MemoryDialStore())
        dial.save(link("aaaaaaaaaaaaaaaa", secret: true), label: "Locked", mode: .call)
        #expect(dial.relink(from: link("bbbbbbbbbbbbbbbb"), to: "cccccccccccccccc") == nil)
        #expect(dial.relink(from: link("aaaaaaaaaaaaaaaa"), to: "cccccccccccccccc") == 0)
        #expect(dial.presets[0]?.link == link("cccccccccccccccc", secret: true))
        #expect(dial.slot(of: link("cccccccccccccccc")) == 0)
    }

    @Test func aSavedPresetCanBeRenamedLocallyWithoutTouchingItsLink() {
        let store = MemoryDialStore()
        let dial = ChannelDial(store: store)
        dial.save(link("aaaaaaaaaaaaaaaa", secret: true), label: "Channel Oak 12", mode: .walkieTalkie)
        let renamed = dial.rename(0, to: "  Trail\n Crew  ")
        #expect(renamed?.label == "Trail Crew")
        #expect(dial.presets[0]?.label == "Trail Crew")
        #expect(dial.presets[0]?.link == link("aaaaaaaaaaaaaaaa", secret: true))
        #expect(ChannelDial(store: store).presets[0]?.label == "Trail Crew")
        #expect(dial.rename(0, to: "   ")?.label == "Channel")
        #expect(dial.rename(3, to: "Empty") == nil)
        #expect(dial.rename(-1, to: "Bad") == nil)
    }

    // MARK: - The sheet

    func sheet(_ answers: [StandIn.Answer], secret: Bool = true, dial: ChannelDial? = nil) -> (RoomInvites, StandIn) {
        let server = StandIn(answers)
        let client = APIClient(server: Self.server, session: MemorySessionStore("cookie-1"), transport: server.transport)
        return (RoomInvites(link: link("aaaaaaaaaaaaaaaa", secret: secret), api: client, dial: dial), server)
    }

    @Test func theSheetSharesTheLinkWithOrWithoutItsSecret() {
        let (invites, _) = sheet([])
        #expect(invites.hasSecret)
        #expect(invites.shown.absoluteString == "https://example.org/r/aaaaaaaaaaaaaaaa#k=AQIDBAUGBwgJCgsMDQ4PEA")
        #expect(invites.hint.hasPrefix("This QR code and link hold the Room Secret"))
        invites.withSecret = false
        #expect(invites.shown.absoluteString == "https://example.org/r/aaaaaaaaaaaaaaaa")
        #expect(invites.hint.hasPrefix("This link leaves out the Room Secret"))
        let (plain, _) = sheet([], secret: false)
        #expect(plain.hint == "Scan it with a phone’s camera, or copy the link.")
        #expect(!plain.spokenHint.contains("Room Secret"))
    }

    @Test func aMadeLinkAndASpokenCodeGoThroughTheAPI() async throws {
        let made = #"{"id":"i_2","code":"bbbbbbbbbbbbbbbb","path":"/r/bbbbbbbbbbbbbbbb","kind":"one_time","spoken":null,"expires_at":null,"max_uses":1}"#
        let spoken = #"{"id":"i_3","code":"cccccccccccccccc","path":"/r/cccccccccccccccc","kind":"expiring","spoken":"2A8E-6QM9","expires_at":1900000000,"max_uses":null}"#
        let (invites, server) = sheet([.init(status: 201, body: made), .init(status: 201, body: spoken)])
        await invites.makeLink(room: "r_one")
        #expect(invites.made?.code == "bbbbbbbbbbbbbbbb")
        // The made link carries the room's secret in its fragment, as the room's own does.
        #expect(invites.shown.absoluteString == "https://example.org/r/bbbbbbbbbbbbbbbb#k=AQIDBAUGBwgJCgsMDQ4PEA")
        #expect(RoomInvites.words(invites.made!) == "It lets one person in.")
        invites.lifetime = 3600
        await invites.makeSpokenCode(room: "r_one")
        #expect(invites.spoken?.spoken == "2A8E-6QM9")
        #expect(invites.spokenHint.contains("does not carry the Room Secret"))
        let sent = server.sent
        #expect(sent.map { "\($0.httpMethod!) \($0.url!.path)" } == ["POST /api/rooms/r_one/invites", "POST /api/rooms/r_one/invites"])
        let first = try JSONSerialization.jsonObject(with: sent[0].httpBody!) as! [String: Any]
        #expect(first["max_uses"] as? Int == 1)
        #expect(first["spoken"] as? Bool == false)
        let second = try JSONSerialization.jsonObject(with: sent[1].httpBody!) as! [String: Any]
        #expect(second["expires_in"] as? Int == 3600)
        #expect(second["spoken"] as? Bool == true)
        // No request carries the Room Secret.
        for request in sent {
            #expect(!(request.url!.absoluteString.contains("k=")))
            #expect(!String(decoding: request.httpBody ?? Data(), as: UTF8.self).contains("AQIDBAUGBwgJCgsMDQ4PEA"))
        }
    }

    @Test func aMadeLinkIsSaidInThePagesWords() {
        func invite(_ uses: Int?, _ at: Int?) -> InviteLink {
            InviteLink(id: "i", code: "c", path: "/r/c", kind: .init(rawValue: "permanent"), expiresAt: at, maxUses: uses)
        }
        #expect(RoomInvites.words(invite(nil, nil)) == "It works as long as the room.")
        #expect(RoomInvites.words(invite(5, nil)) == "It lets 5 people in.")
        let at = Date(timeIntervalSince1970: 1_900_000_000).formatted(date: .omitted, time: .shortened)
        #expect(RoomInvites.words(invite(nil, 1_900_000_000)) == "It stops working at \(at).")
        #expect(RoomInvites.words(invite(1, 1_900_000_000)) == "It lets one person in and stops working at \(at).")
    }

    @Test func theHostsNewLinkReplacesTheRoomsAndTheDialsAndFailuresAreSaid() async throws {
        let fresh = #"{"id":"i_9","code":"dddddddddddddddd","path":"/r/dddddddddddddddd","kind":"permanent","spoken":null,"expires_at":null,"max_uses":null}"#
        let dial = ChannelDial(store: MemoryDialStore())
        let (invites, server) = sheet(
            [.init(status: 200, body: fresh), .init(status: 403, body: #"{"detail":"Only the host can do that."}"#)], dial: dial)
        var room = try JSONDecoder().decode(RoomState.self, from: JSONSerialization.data(withJSONObject: Harness.room(members: 2)["room"]!))
        room.name = "Base camp"
        invites.saveToDial(room: room)
        #expect(invites.said == "Saved as CH 1.")
        await invites.rotate(room: "r_one")
        #expect(invites.link.code == "dddddddddddddddd")
        #expect(invites.said == "A new link is made: the old ones no longer work.")
        #expect(dial.presets[0]?.link == link("dddddddddddddddd", secret: true))
        #expect(server.sent.map { $0.url!.path } == ["/api/rooms/r_one/invites/rotate"])
        #expect(String(decoding: server.sent[0].httpBody!, as: UTF8.self) == #"{"spoken":false}"#)
        await invites.rotate(room: "r_one")
        #expect(invites.failure == "Only the host can do that.")
        #expect(invites.link.code == "dddddddddddddddd")
        // Without a dial (none on this device) there is nothing to save to.
        let (alone, _) = sheet([])
        alone.saveToDial(room: room)
        #expect(alone.said == nil)
    }

    // MARK: - The QR code

    @Test func theQRCodeReadsBackAsTheWholeLinkWithItsQuietZone() throws {
        let text = "https://hollerkey.com/r/aaaaaaaaaaaaaaaa#k=AQIDBAUGBwgJCgsMDQ4PEA"
        let rows = try #require(QRCode.modules(text))
        #expect(rows.count == rows[0].count)
        // Four modules clear on every side, then the finder pattern's dark corner.
        for edge in 0..<QRCode.quietZone {
            #expect(!rows[edge].contains(true))
            #expect(!rows[rows.count - 1 - edge].contains(true))
            #expect(!rows.contains { $0[edge] || $0[$0.count - 1 - edge] })
        }
        #expect(rows[QRCode.quietZone][QRCode.quietZone])
        let image = try #require(QRCode.image(text, scale: 6))
        #expect(image.width == rows.count * 6)
        let detector = try #require(
            CIDetector(ofType: CIDetectorTypeQRCode, context: nil, options: [CIDetectorAccuracy: CIDetectorAccuracyHigh]))
        let found = detector.features(in: CIImage(cgImage: image)).compactMap { ($0 as? CIQRCodeFeature)?.messageString }
        #expect(found == [text])
    }
}
