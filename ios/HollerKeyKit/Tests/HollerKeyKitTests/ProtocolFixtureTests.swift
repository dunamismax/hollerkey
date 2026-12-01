import Foundation
import Testing
@testable import HollerKeyKit

/// Protocol v1 as the server speaks it (P4.1): every HTTP body and socket message of a
/// scripted session on the real room server (protocol.json, `pnpm ios:fixtures`) decodes
/// as the type the TypeScript names and encodes back to the same JSON, and each socket's
/// messages (session.json) decode in order as the messages they are.
struct ProtocolFixtureTests {
    struct Typed: Decodable {
        let type: String
        let json: JSONValue
    }

    struct Exchange: Decodable {
        let method: String
        let path: String
        let request: Typed?
        let status: Int
        let response: Typed?
    }

    struct Said: Decodable {
        let from: String
        let type: String
        let json: JSONValue
    }

    struct Recording: Decodable {
        let http: [Exchange]
        let messages: [Said]
    }

    struct Session: Decodable {
        let sockets: [String: [Said]]
    }

    static func load<T: Decodable>(_ name: String, as type: T.Type) throws -> T {
        try JSONDecoder().decode(type, from: Data(contentsOf: fixtures.appending(path: name)))
    }

    /// Decodes `json` as `T` and encodes it back.
    static func roundTrip<T: Codable>(_ type: T.Type, _ json: JSONValue) throws -> Data {
        let data = try JSONEncoder().encode(json)
        return try JSONEncoder().encode(JSONDecoder().decode(type, from: data))
    }

    /// Every type the fixtures name, by its TypeScript name.
    static let types: [String: @Sendable (JSONValue) throws -> Data] = [
        "ConfigResponse": { try roundTrip(ConfigResponse.self, $0) },
        "SessionResponse": { try roundTrip(SessionResponse.self, $0) },
        "GuestResponse": { try roundTrip(GuestResponse.self, $0) },
        "RenameGuestRequest": { try roundTrip(RenameGuestRequest.self, $0) },
        "CreateRoomRequest": { try roundTrip(CreateRoomRequest.self, $0) },
        "CreateRoomResponse": { try roundTrip(CreateRoomResponse.self, $0) },
        "CreateInviteRequest": { try roundTrip(CreateInviteRequest.self, $0) },
        "RotateInvitesRequest": { try roundTrip(RotateInvitesRequest.self, $0) },
        "InviteLink": { try roundTrip(InviteLink.self, $0) },
        "SetRelationRequest": { try roundTrip(SetRelationRequest.self, $0) },
        "RelationsResponse": { try roundTrip(RelationsResponse.self, $0) },
        "CreateReportRequest": { try roundTrip(CreateReportRequest.self, $0) },
        "VoiceGrantResponse": { try roundTrip(VoiceGrantResponse.self, $0) },
        "HttpError": { try roundTrip(HttpError.self, $0) },
        "HelloMessage": { try roundTrip(HelloMessage.self, $0) },
        "JoinMessage": { try roundTrip(JoinMessage.self, $0) },
        "LeaveMessage": { try roundTrip(LeaveMessage.self, $0) },
        "FloorClaimMessage": { try roundTrip(FloorClaimMessage.self, $0) },
        "FloorReleaseMessage": { try roundTrip(FloorReleaseMessage.self, $0) },
        "FloorBreakInMessage": { try roundTrip(FloorBreakInMessage.self, $0) },
        "FloorPolicyMessage": { try roundTrip(FloorPolicyMessage.self, $0) },
        "WelcomeMessage": { try roundTrip(WelcomeMessage.self, $0) },
        "GuestMessage": { try roundTrip(GuestMessage.self, $0) },
        "ErrorMessage": { try roundTrip(ErrorMessage.self, $0) },
        "RoomMessage": { try roundTrip(RoomMessage.self, $0) },
        "LeftMessage": { try roundTrip(LeftMessage.self, $0) },
        "FloorStateMessage": { try roundTrip(FloorStateMessage.self, $0) },
        "FloorGrantedMessage": { try roundTrip(FloorGrantedMessage.self, $0) },
        "FloorBusyMessage": { try roundTrip(FloorBusyMessage.self, $0) },
        "FloorRevokedMessage": { try roundTrip(FloorRevokedMessage.self, $0) },
        "HandRaiseMessage": { try roundTrip(HandRaiseMessage.self, $0) },
        "HandLowerMessage": { try roundTrip(HandLowerMessage.self, $0) },
        "HandDismissMessage": { try roundTrip(HandDismissMessage.self, $0) },
        "HostTransferMessage": { try roundTrip(HostTransferMessage.self, $0) },
        "RoomLockMessage": { try roundTrip(RoomLockMessage.self, $0) },
        "RoomLobbyMessage": { try roundTrip(RoomLobbyMessage.self, $0) },
        "LobbyAdmitMessage": { try roundTrip(LobbyAdmitMessage.self, $0) },
        "LobbyDeclineMessage": { try roundTrip(LobbyDeclineMessage.self, $0) },
        "MuteAllMessage": { try roundTrip(MuteAllMessage.self, $0) },
        "UnmuteAskMessage": { try roundTrip(UnmuteAskMessage.self, $0) },
        "RoomModeMessage": { try roundTrip(RoomModeMessage.self, $0) },
        "MemberKickMessage": { try roundTrip(MemberKickMessage.self, $0) },
        "WaitingMessage": { try roundTrip(WaitingMessage.self, $0) },
        "MutedMessage": { try roundTrip(MutedMessage.self, $0) },
        "UnmuteAskedMessage": { try roundTrip(UnmuteAskedMessage.self, $0) },
    ]

    static func same(_ typed: Typed, _ context: String) throws {
        let trip = try #require(types[typed.type], "\(context): no Swift type for \(typed.type)")
        let back = try trip(typed.json)
        #expect(try parsed(back) == parsed(JSONEncoder().encode(typed.json)), "\(context) as \(typed.type)")
    }

    @Test func everyBodyDecodesAndEncodesBack() throws {
        let fixture = try Self.load("protocol.json", as: Recording.self)
        #expect(fixture.http.count >= 10)
        for exchange in fixture.http {
            let context = "\(exchange.method) \(exchange.path) \(exchange.status)"
            if let request = exchange.request { try Self.same(request, "\(context) request") }
            if let response = exchange.response { try Self.same(response, context) }
        }
    }

    @Test func everyMessageDecodesAsItsKind() throws {
        let fixture = try Self.load("protocol.json", as: Recording.self)
        var kinds = Set<String>()
        for said in fixture.messages {
            try Self.same(Typed(type: said.type, json: said.json), "a \(said.from)'s \(said.type)")
            let data = try JSONEncoder().encode(said.json)
            if said.from == "server" {
                let message = try JSONDecoder().decode(ServerMessage.self, from: data)
                if case .unknown = message { Issue.record("\(said.type) decoded as unknown") }
                #expect(try parsed(JSONEncoder().encode(message)) == parsed(data))
                kinds.insert(message.type)
            } else {
                let message = try JSONDecoder().decode(ClientMessage.self, from: data)
                #expect(try parsed(JSONEncoder().encode(message)) == parsed(data))
                kinds.insert(message.type)
            }
        }
        // Every kind of message either way is in the session.
        #expect(kinds.count == 31, "\(kinds.sorted())")
    }

    @Test func eachSocketSawTheSessionInOrder() throws {
        let session = try Self.load("session.json", as: Session.self)
        let alpha = try #require(session.sockets["alpha"])
        let bravo = try #require(session.sockets["bravo"])
        // Each socket opens with its hello and is welcomed first.
        for said in [alpha, bravo] {
            #expect(said.first?.type == "HelloMessage")
            #expect(said.dropFirst().first?.type == "WelcomeMessage")
        }
        let rooms = try alpha.filter { $0.type == "RoomMessage" }.map {
            try $0.json.decode(RoomMessage.self).room
        }
        // The maker sees the room with themselves, then with the guest who joined, then without.
        #expect(rooms.first?.members.count == 1)
        #expect(rooms.map(\.members.count).max() == 2)
        #expect(rooms.last?.members.count == 1)
        #expect(rooms.allSatisfy { $0.mode == .walkieTalkie && $0.floor != nil })
        #expect(bravo.contains { $0.type == "FloorRevokedMessage" })
        #expect(bravo.last?.type == "LeftMessage")
    }

    @Test func aNewerServerDoesNotBreakThisBuild() throws {
        let message = try JSONDecoder().decode(
            ServerMessage.self, from: Data(#"{"type":"hand.raised","room":"r","member":2}"#.utf8))
        guard case let .unknown(tag, value) = message else {
            Issue.record("an unknown message was not kept whole")
            return
        }
        #expect(tag == "hand.raised")
        #expect(value["member"] == .number(2))
        let mode = try JSONDecoder().decode(RoomMode.self, from: Data(#""radio_net""#.utf8))
        #expect(!mode.isKnown && mode.rawValue == "radio_net")
        #expect(RoomMode.known == [.walkieTalkie, .call, .meeting])
    }

    @Test func theBuildIsServedUnlessTheServerSaysOtherwise() {
        let config = ConfigResponse(protocolVersion: 1, callsignMin: 3, callsignMax: 24, oldestAppBuild: 1)
        #expect(AppBuild.isSupported(by: config))
        #expect(!AppBuild.isSupported(by: config, build: 0))
        #expect(AppBuild.clientHeader == "ios/\(AppBuild.number)")
        #expect(protocolVersion == 1)
    }
}
