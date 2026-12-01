// Room protocol v1: every HTTP body and room socket message (P4.1).
// Written by `pnpm protocol:swift` (web/scripts/protocol-swift.ts) from
// web/src/lib/protocol-v1.ts. Do not edit: change the TypeScript and run it again.

import Foundation

/// The room protocol's version, which `hello` names.
public let protocolVersion = 1

/// Any message a client sends on the socket.
public enum ClientMessage: Codable, Sendable, Hashable {
    case floorBreakIn(FloorBreakInMessage)
    case floorClaim(FloorClaimMessage)
    case floorPolicy(FloorPolicyMessage)
    case floorRelease(FloorReleaseMessage)
    case handDismiss(HandDismissMessage)
    case handLower(HandLowerMessage)
    case handRaise(HandRaiseMessage)
    case hello(HelloMessage)
    case hostTransfer(HostTransferMessage)
    case join(JoinMessage)
    case leave(LeaveMessage)
    case lobbyAdmit(LobbyAdmitMessage)
    case lobbyDecline(LobbyDeclineMessage)
    case memberKick(MemberKickMessage)
    case muteAll(MuteAllMessage)
    case roomLobby(RoomLobbyMessage)
    case roomLock(RoomLockMessage)
    case roomMode(RoomModeMessage)
    case unmuteAsk(UnmuteAskMessage)

    /// The `type` that names the message.
    public var type: String {
        switch self {
        case .floorBreakIn: "floor.break_in"
        case .floorClaim: "floor.claim"
        case .floorPolicy: "floor.policy"
        case .floorRelease: "floor.release"
        case .handDismiss: "hand.dismiss"
        case .handLower: "hand.lower"
        case .handRaise: "hand.raise"
        case .hello: "hello"
        case .hostTransfer: "host.transfer"
        case .join: "join"
        case .leave: "leave"
        case .lobbyAdmit: "lobby.admit"
        case .lobbyDecline: "lobby.decline"
        case .memberKick: "member.kick"
        case .muteAll: "mute.all"
        case .roomLobby: "room.lobby"
        case .roomLock: "room.lock"
        case .roomMode: "room.mode"
        case .unmuteAsk: "unmute.ask"
        }
    }

    private enum TagKey: String, CodingKey {
        case tag = "type"
    }

    public init(from decoder: any Decoder) throws {
        let tag = try decoder.container(keyedBy: TagKey.self).decode(String.self, forKey: .tag)
        switch tag {
        case "floor.break_in": self = .floorBreakIn(try FloorBreakInMessage(from: decoder))
        case "floor.claim": self = .floorClaim(try FloorClaimMessage(from: decoder))
        case "floor.policy": self = .floorPolicy(try FloorPolicyMessage(from: decoder))
        case "floor.release": self = .floorRelease(try FloorReleaseMessage(from: decoder))
        case "hand.dismiss": self = .handDismiss(try HandDismissMessage(from: decoder))
        case "hand.lower": self = .handLower(try HandLowerMessage(from: decoder))
        case "hand.raise": self = .handRaise(try HandRaiseMessage(from: decoder))
        case "hello": self = .hello(try HelloMessage(from: decoder))
        case "host.transfer": self = .hostTransfer(try HostTransferMessage(from: decoder))
        case "join": self = .join(try JoinMessage(from: decoder))
        case "leave": self = .leave(try LeaveMessage(from: decoder))
        case "lobby.admit": self = .lobbyAdmit(try LobbyAdmitMessage(from: decoder))
        case "lobby.decline": self = .lobbyDecline(try LobbyDeclineMessage(from: decoder))
        case "member.kick": self = .memberKick(try MemberKickMessage(from: decoder))
        case "mute.all": self = .muteAll(try MuteAllMessage(from: decoder))
        case "room.lobby": self = .roomLobby(try RoomLobbyMessage(from: decoder))
        case "room.lock": self = .roomLock(try RoomLockMessage(from: decoder))
        case "room.mode": self = .roomMode(try RoomModeMessage(from: decoder))
        case "unmute.ask": self = .unmuteAsk(try UnmuteAskMessage(from: decoder))
        default:
            throw DecodingError.dataCorruptedError(
                forKey: .tag, in: try decoder.container(keyedBy: TagKey.self),
                debugDescription: "not a ClientMessage: \(tag)")
        }
    }

    public func encode(to encoder: any Encoder) throws {
        switch self {
        case let .floorBreakIn(message): try message.encode(to: encoder)
        case let .floorClaim(message): try message.encode(to: encoder)
        case let .floorPolicy(message): try message.encode(to: encoder)
        case let .floorRelease(message): try message.encode(to: encoder)
        case let .handDismiss(message): try message.encode(to: encoder)
        case let .handLower(message): try message.encode(to: encoder)
        case let .handRaise(message): try message.encode(to: encoder)
        case let .hello(message): try message.encode(to: encoder)
        case let .hostTransfer(message): try message.encode(to: encoder)
        case let .join(message): try message.encode(to: encoder)
        case let .leave(message): try message.encode(to: encoder)
        case let .lobbyAdmit(message): try message.encode(to: encoder)
        case let .lobbyDecline(message): try message.encode(to: encoder)
        case let .memberKick(message): try message.encode(to: encoder)
        case let .muteAll(message): try message.encode(to: encoder)
        case let .roomLobby(message): try message.encode(to: encoder)
        case let .roomLock(message): try message.encode(to: encoder)
        case let .roomMode(message): try message.encode(to: encoder)
        case let .unmuteAsk(message): try message.encode(to: encoder)
        }
    }
}

/// `GET /api/config`: what a client needs to know before it does anything.
public struct ConfigResponse: Codable, Sendable, Hashable {
    public var protocolVersion: Int
    /// The fewest and the most characters a callsign has.
    public var callsignMin: Int
    public var callsignMax: Int
    /// The oldest build of the iPhone and iPad app (its `CFBundleVersion`) this
    /// server still serves. An older build asks to be updated. Pages ignore it.
    public var oldestAppBuild: Int

    public init(
        protocolVersion: Int,
        callsignMin: Int,
        callsignMax: Int,
        oldestAppBuild: Int
    ) {
        self.protocolVersion = protocolVersion
        self.callsignMin = callsignMin
        self.callsignMax = callsignMax
        self.oldestAppBuild = oldestAppBuild
    }

    enum CodingKeys: String, CodingKey {
        case protocolVersion = "protocol"
        case callsignMin = "callsign_min"
        case callsignMax = "callsign_max"
        case oldestAppBuild = "oldest_app_build"
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        protocolVersion = try container.decode(Int.self, forKey: .protocolVersion)
        callsignMin = try container.decode(Int.self, forKey: .callsignMin)
        callsignMax = try container.decode(Int.self, forKey: .callsignMax)
        oldestAppBuild = try container.decode(Int.self, forKey: .oldestAppBuild)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(protocolVersion, forKey: .protocolVersion)
        try container.encode(callsignMin, forKey: .callsignMin)
        try container.encode(callsignMax, forKey: .callsignMax)
        try container.encode(oldestAppBuild, forKey: .oldestAppBuild)
    }
}

/// `POST /api/rooms/{id}/invites`: a member makes another way into the room.
/// Neither limit given makes a permanent link; `max_uses` 1 a one-time one.
public struct CreateInviteRequest: Codable, Sendable, Hashable {
    /// How long it lasts in seconds: 900, 3600 or 86400; null for as long as the room.
    public var expiresIn: Int?
    /// How many people it lets in, 1 to 100; null for anyone.
    public var maxUses: Int?
    /// Give it a short spoken code too (`XXXX-XXXX`).
    public var spoken: Bool

    public init(
        expiresIn: Int? = nil,
        maxUses: Int? = nil,
        spoken: Bool
    ) {
        self.expiresIn = expiresIn
        self.maxUses = maxUses
        self.spoken = spoken
    }

    enum CodingKeys: String, CodingKey {
        case expiresIn = "expires_in"
        case maxUses = "max_uses"
        case spoken
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        expiresIn = try container.decodeIfPresent(Int.self, forKey: .expiresIn)
        maxUses = try container.decodeIfPresent(Int.self, forKey: .maxUses)
        spoken = try container.decode(Bool.self, forKey: .spoken)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        if let expiresIn { try container.encode(expiresIn, forKey: .expiresIn) } else { try container.encodeNil(forKey: .expiresIn) }
        if let maxUses { try container.encode(maxUses, forKey: .maxUses) } else { try container.encodeNil(forKey: .maxUses) }
        try container.encode(spoken, forKey: .spoken)
    }
}

/// `POST /api/reports`: report what someone said in a room's voice. Voice is
/// never recorded: the report names the person and the room, nothing more.
public struct CreateReportRequest: Codable, Sendable, Hashable {
    public var room: String
    /// The person's reference, as the room shows them.
    public var ref: String

    public init(
        room: String,
        ref: String
    ) {
        self.room = room
        self.ref = ref
    }

    enum CodingKeys: String, CodingKey {
        case room
        case ref
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        room = try container.decode(String.self, forKey: .room)
        ref = try container.decode(String.self, forKey: .ref)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(room, forKey: .room)
        try container.encode(ref, forKey: .ref)
    }
}

/// `POST /api/rooms`: make a room in one of the three modes, ephemeral unless `persistent`.
public struct CreateRoomRequest: Codable, Sendable, Hashable {
    public var mode: RoomMode
    /// Keep the room in the database as a Persistent Channel (D-6), which an unused channel leaves after 30 days.
    public var persistent: Bool
    /// A Walkie-Talkie channel's floor; null (or left out) for the default, Single-Speaker Floor Control for 60 seconds (Q-18). Other modes ignore it.
    public var floor: FloorPolicy?
    /// Newcomers knock and wait for the host to let them in (the waiting lobby); false or left out to let them straight in. Build 1 of the app leaves it out.
    public var lobby: Bool?

    public init(
        mode: RoomMode,
        persistent: Bool,
        floor: FloorPolicy? = nil,
        lobby: Bool? = nil
    ) {
        self.mode = mode
        self.persistent = persistent
        self.floor = floor
        self.lobby = lobby
    }

    enum CodingKeys: String, CodingKey {
        case mode
        case persistent
        case floor
        case lobby
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        mode = try container.decode(RoomMode.self, forKey: .mode)
        persistent = try container.decode(Bool.self, forKey: .persistent)
        floor = try container.decodeIfPresent(FloorPolicy.self, forKey: .floor)
        lobby = try container.decodeIfPresent(Bool.self, forKey: .lobby)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(mode, forKey: .mode)
        try container.encode(persistent, forKey: .persistent)
        if let floor { try container.encode(floor, forKey: .floor) } else { try container.encodeNil(forKey: .floor) }
        try container.encodeIfPresent(lobby, forKey: .lobby)
    }
}

/// `POST /api/rooms` and `POST /api/rooms/quick` answer with the room made and its first invite.
public struct CreateRoomResponse: Codable, Sendable, Hashable {
    public var room: RoomState
    public var invite: InviteLink

    public init(
        room: RoomState,
        invite: InviteLink
    ) {
        self.room = room
        self.invite = invite
    }

    enum CodingKeys: String, CodingKey {
        case room
        case invite
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        room = try container.decode(RoomState.self, forKey: .room)
        invite = try container.decode(InviteLink.self, forKey: .invite)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(room, forKey: .room)
        try container.encode(invite, forKey: .invite)
    }
}

/// Stable codes clients branch on.
///
/// A value this build does not know decodes as itself.
public struct ErrorCode: RawRepresentable, Codable, Sendable, Hashable, CustomStringConvertible {
    public let rawValue: String

    public init(rawValue: String) { self.rawValue = rawValue }

    public init(from decoder: any Decoder) throws {
        rawValue = try decoder.singleValueContainer().decode(String.self)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(rawValue)
    }

    public var description: String { rawValue }

    public static let badRequest = ErrorCode(rawValue: "bad_request")
    public static let unauthorized = ErrorCode(rawValue: "unauthorized")
    public static let rateLimited = ErrorCode(rawValue: "rate_limited")
    public static let notFound = ErrorCode(rawValue: "not_found")
    public static let roomFull = ErrorCode(rawValue: "room_full")
    public static let notAllowed = ErrorCode(rawValue: "not_allowed")
    public static let roomLocked = ErrorCode(rawValue: "room_locked")

    /// The values this build knows, in the protocol's order.
    public static let known: [ErrorCode] = [
        .badRequest,
        .unauthorized,
        .rateLimited,
        .notFound,
        .roomFull,
        .notAllowed,
        .roomLocked,
    ]

    /// Whether this build knows the value.
    public var isKnown: Bool { Self.known.contains(self) }
}

/// A refused message. Nothing changed.
public struct ErrorMessage: Codable, Sendable, Hashable {
    public static let type = "error"

    public var code: ErrorCode
    /// A sentence for the person, in English.
    public var message: String

    public init(
        code: ErrorCode,
        message: String
    ) {
        self.code = code
        self.message = message
    }

    enum CodingKeys: String, CodingKey {
        case type
        case code
        case message
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        code = try container.decode(ErrorCode.self, forKey: .code)
        message = try container.decode(String.self, forKey: .message)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(Self.type, forKey: .type)
        try container.encode(code, forKey: .code)
        try container.encode(message, forKey: .message)
    }
}

/// The room's host takes the floor of a Walkie-Talkie channel, from whoever holds it.
public struct FloorBreakInMessage: Codable, Sendable, Hashable {
    public static let type = "floor.break_in"

    public var room: String

    public init(
        room: String
    ) {
        self.room = room
    }

    enum CodingKeys: String, CodingKey {
        case type
        case room
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        room = try container.decode(String.self, forKey: .room)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(Self.type, forKey: .type)
        try container.encode(room, forKey: .room)
    }
}

/// The answer to a claim when someone else holds the floor: this socket may not transmit.
public struct FloorBusyMessage: Codable, Sendable, Hashable {
    public static let type = "floor.busy"

    public var room: String
    /// The member number of whoever holds it.
    public var holder: Int

    public init(
        room: String,
        holder: Int
    ) {
        self.room = room
        self.holder = holder
    }

    enum CodingKeys: String, CodingKey {
        case type
        case room
        case holder
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        room = try container.decode(String.self, forKey: .room)
        holder = try container.decode(Int.self, forKey: .holder)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(Self.type, forKey: .type)
        try container.encode(room, forKey: .room)
        try container.encode(holder, forKey: .holder)
    }
}

/// A member pressed their key: they ask to transmit on a Walkie-Talkie channel.
public struct FloorClaimMessage: Codable, Sendable, Hashable {
    public static let type = "floor.claim"

    public var room: String

    public init(
        room: String
    ) {
        self.room = room
    }

    enum CodingKeys: String, CodingKey {
        case type
        case room
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        room = try container.decode(String.self, forKey: .room)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(Self.type, forKey: .type)
        try container.encode(room, forKey: .room)
    }
}

/// One speaker at a time (`single`, Single-Speaker Floor Control), or anyone at once (`open`, Open PTT).
///
/// A value this build does not know decodes as itself.
public struct FloorControl: RawRepresentable, Codable, Sendable, Hashable, CustomStringConvertible {
    public let rawValue: String

    public init(rawValue: String) { self.rawValue = rawValue }

    public init(from decoder: any Decoder) throws {
        rawValue = try decoder.singleValueContainer().decode(String.self)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(rawValue)
    }

    public var description: String { rawValue }

    public static let single = FloorControl(rawValue: "single")
    public static let `open` = FloorControl(rawValue: "open")

    /// The values this build knows, in the protocol's order.
    public static let known: [FloorControl] = [
        .single,
        .`open`,
    ]

    /// Whether this build knows the value.
    public var isKnown: Bool { Self.known.contains(self) }
}

/// The answer to a claim or a break-in that succeeded: this socket may transmit now.
public struct FloorGrantedMessage: Codable, Sendable, Hashable {
    public static let type = "floor.granted"

    public var room: String
    /// How long the turn has left, in milliseconds; null with Open PTT, which has no turns.
    public var leftMS: Int?

    public init(
        room: String,
        leftMS: Int? = nil
    ) {
        self.room = room
        self.leftMS = leftMS
    }

    enum CodingKeys: String, CodingKey {
        case type
        case room
        case leftMS = "left_ms"
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        room = try container.decode(String.self, forKey: .room)
        leftMS = try container.decodeIfPresent(Int.self, forKey: .leftMS)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(Self.type, forKey: .type)
        try container.encode(room, forKey: .room)
        if let leftMS { try container.encode(leftMS, forKey: .leftMS) } else { try container.encodeNil(forKey: .leftMS) }
    }
}

/// How a Walkie-Talkie channel shares the air.
public struct FloorPolicy: Codable, Sendable, Hashable {
    public var control: FloorControl
    /// The transmission timer, the longest one turn lasts: 15, 30, 60 or 120 seconds.
    public var seconds: Int

    public init(
        control: FloorControl,
        seconds: Int
    ) {
        self.control = control
        self.seconds = seconds
    }

    enum CodingKeys: String, CodingKey {
        case control
        case seconds
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        control = try container.decode(FloorControl.self, forKey: .control)
        seconds = try container.decode(Int.self, forKey: .seconds)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(control, forKey: .control)
        try container.encode(seconds, forKey: .seconds)
    }
}

/// The room's host changes the channel's floor.
public struct FloorPolicyMessage: Codable, Sendable, Hashable {
    public static let type = "floor.policy"

    public var room: String
    public var control: FloorControl
    public var seconds: Int

    public init(
        room: String,
        control: FloorControl,
        seconds: Int
    ) {
        self.room = room
        self.control = control
        self.seconds = seconds
    }

    enum CodingKeys: String, CodingKey {
        case type
        case room
        case control
        case seconds
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        room = try container.decode(String.self, forKey: .room)
        control = try container.decode(FloorControl.self, forKey: .control)
        seconds = try container.decode(Int.self, forKey: .seconds)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(Self.type, forKey: .type)
        try container.encode(room, forKey: .room)
        try container.encode(control, forKey: .control)
        try container.encode(seconds, forKey: .seconds)
    }
}

/// A member let go of their key. Ignored unless they hold the floor.
public struct FloorReleaseMessage: Codable, Sendable, Hashable {
    public static let type = "floor.release"

    public var room: String

    public init(
        room: String
    ) {
        self.room = room
    }

    enum CodingKeys: String, CodingKey {
        case type
        case room
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        room = try container.decode(String.self, forKey: .room)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(Self.type, forKey: .type)
        try container.encode(room, forKey: .room)
    }
}

/// The server took the floor back from this guest's sockets: they must stop transmitting.
public struct FloorRevokedMessage: Codable, Sendable, Hashable {
    public static let type = "floor.revoked"

    public var room: String
    public var reason: FloorRevokedReason

    public init(
        room: String,
        reason: FloorRevokedReason
    ) {
        self.room = room
        self.reason = reason
    }

    enum CodingKeys: String, CodingKey {
        case type
        case room
        case reason
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        room = try container.decode(String.self, forKey: .room)
        reason = try container.decode(FloorRevokedReason.self, forKey: .reason)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(Self.type, forKey: .type)
        try container.encode(room, forKey: .room)
        try container.encode(reason, forKey: .reason)
    }
}

/// Why the floor was taken back: the transmission timer ran out, or the host broke in.
///
/// A value this build does not know decodes as itself.
public struct FloorRevokedReason: RawRepresentable, Codable, Sendable, Hashable, CustomStringConvertible {
    public let rawValue: String

    public init(rawValue: String) { self.rawValue = rawValue }

    public init(from decoder: any Decoder) throws {
        rawValue = try decoder.singleValueContainer().decode(String.self)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(rawValue)
    }

    public var description: String { rawValue }

    public static let timeout = FloorRevokedReason(rawValue: "timeout")
    public static let breakIn = FloorRevokedReason(rawValue: "break_in")

    /// The values this build knows, in the protocol's order.
    public static let known: [FloorRevokedReason] = [
        .timeout,
        .breakIn,
    ]

    /// Whether this build knows the value.
    public var isKnown: Bool { Self.known.contains(self) }
}

/// A Walkie-Talkie channel's floor as its members see it.
public struct FloorState: Codable, Sendable, Hashable {
    public var control: FloorControl
    public var seconds: Int
    /// The member number of whoever holds the floor, or null when nobody does (always, with Open PTT).
    public var holder: Int?
    /// How long the holder's turn has left when this was sent, in milliseconds; null when nobody holds it.
    public var leftMS: Int?

    public init(
        control: FloorControl,
        seconds: Int,
        holder: Int? = nil,
        leftMS: Int? = nil
    ) {
        self.control = control
        self.seconds = seconds
        self.holder = holder
        self.leftMS = leftMS
    }

    enum CodingKeys: String, CodingKey {
        case control
        case seconds
        case holder
        case leftMS = "left_ms"
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        control = try container.decode(FloorControl.self, forKey: .control)
        seconds = try container.decode(Int.self, forKey: .seconds)
        holder = try container.decodeIfPresent(Int.self, forKey: .holder)
        leftMS = try container.decodeIfPresent(Int.self, forKey: .leftMS)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(control, forKey: .control)
        try container.encode(seconds, forKey: .seconds)
        if let holder { try container.encode(holder, forKey: .holder) } else { try container.encodeNil(forKey: .holder) }
        if let leftMS { try container.encode(leftMS, forKey: .leftMS) } else { try container.encodeNil(forKey: .leftMS) }
    }
}

/// The floor changed, sent to every socket in the room: someone took it or let it go, or the policy changed.
public struct FloorStateMessage: Codable, Sendable, Hashable {
    public static let type = "floor.state"

    public var room: String
    public var floor: FloorState

    public init(
        room: String,
        floor: FloorState
    ) {
        self.room = room
        self.floor = floor
    }

    enum CodingKeys: String, CodingKey {
        case type
        case room
        case floor
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        room = try container.decode(String.self, forKey: .room)
        floor = try container.decode(FloorState.self, forKey: .floor)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(Self.type, forKey: .type)
        try container.encode(room, forKey: .room)
        try container.encode(floor, forKey: .floor)
    }
}

/// The guest's own callsign changed, sent to every socket of theirs: a rename
/// in one tab reaches the others.
public struct GuestMessage: Codable, Sendable, Hashable {
    public static let type = "guest"

    public var ref: String
    public var callsign: String

    public init(
        ref: String,
        callsign: String
    ) {
        self.ref = ref
        self.callsign = callsign
    }

    enum CodingKeys: String, CodingKey {
        case type
        case ref
        case callsign
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        ref = try container.decode(String.self, forKey: .ref)
        callsign = try container.decode(String.self, forKey: .callsign)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(Self.type, forKey: .type)
        try container.encode(ref, forKey: .ref)
        try container.encode(callsign, forKey: .callsign)
    }
}

/// `PATCH /api/guest` answers with the guest as they now are.
public struct GuestResponse: Codable, Sendable, Hashable {
    /// The reference other people know this guest by.
    public var ref: String
    public var callsign: String

    public init(
        ref: String,
        callsign: String
    ) {
        self.ref = ref
        self.callsign = callsign
    }

    enum CodingKeys: String, CodingKey {
        case ref
        case callsign
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        ref = try container.decode(String.self, forKey: .ref)
        callsign = try container.decode(String.self, forKey: .callsign)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(ref, forKey: .ref)
        try container.encode(callsign, forKey: .callsign)
    }
}

/// The host lowers someone's raised hand.
public struct HandDismissMessage: Codable, Sendable, Hashable {
    public static let type = "hand.dismiss"

    public var room: String
    /// Their member number.
    public var member: Int

    public init(
        room: String,
        member: Int
    ) {
        self.room = room
        self.member = member
    }

    enum CodingKeys: String, CodingKey {
        case type
        case room
        case member
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        room = try container.decode(String.self, forKey: .room)
        member = try container.decode(Int.self, forKey: .member)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(Self.type, forKey: .type)
        try container.encode(room, forKey: .room)
        try container.encode(member, forKey: .member)
    }
}

/// A member lowers their own hand.
public struct HandLowerMessage: Codable, Sendable, Hashable {
    public static let type = "hand.lower"

    public var room: String

    public init(
        room: String
    ) {
        self.room = room
    }

    enum CodingKeys: String, CodingKey {
        case type
        case room
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        room = try container.decode(String.self, forKey: .room)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(Self.type, forKey: .type)
        try container.encode(room, forKey: .room)
    }
}

/// A member raises their hand: they join the end of the room's queue to speak.
public struct HandRaiseMessage: Codable, Sendable, Hashable {
    public static let type = "hand.raise"

    public var room: String

    public init(
        room: String
    ) {
        self.room = room
    }

    enum CodingKeys: String, CodingKey {
        case type
        case room
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        room = try container.decode(String.self, forKey: .room)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(Self.type, forKey: .type)
        try container.encode(room, forKey: .room)
    }
}

/// The first message on every socket.
public struct HelloMessage: Codable, Sendable, Hashable {
    public static let type = "hello"
    public static let protocolVersion = 1

    public init() {}

    enum CodingKeys: String, CodingKey {
        case type
        case protocolVersion = "protocol"
    }

    public init(from decoder: any Decoder) throws {
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(Self.type, forKey: .type)
        try container.encode(Self.protocolVersion, forKey: .protocolVersion)
    }
}

/// The host hands the room to another member, who becomes its host.
public struct HostTransferMessage: Codable, Sendable, Hashable {
    public static let type = "host.transfer"

    public var room: String
    public var member: Int

    public init(
        room: String,
        member: Int
    ) {
        self.room = room
        self.member = member
    }

    enum CodingKeys: String, CodingKey {
        case type
        case room
        case member
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        room = try container.decode(String.self, forKey: .room)
        member = try container.decode(Int.self, forKey: .member)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(Self.type, forKey: .type)
        try container.encode(room, forKey: .room)
        try container.encode(member, forKey: .member)
    }
}

/// Every HTTP error: a status code and a sentence for the person.
public struct HttpError: Codable, Sendable, Hashable {
    public var detail: String

    public init(
        detail: String
    ) {
        self.detail = detail
    }

    enum CodingKeys: String, CodingKey {
        case detail
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        detail = try container.decode(String.self, forKey: .detail)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(detail, forKey: .detail)
    }
}

/// How an invite stops working: when revoked, at a time, after its first join (Drop a Line's), or after its n-th.
///
/// A value this build does not know decodes as itself.
public struct InviteKind: RawRepresentable, Codable, Sendable, Hashable, CustomStringConvertible {
    public let rawValue: String

    public init(rawValue: String) { self.rawValue = rawValue }

    public init(from decoder: any Decoder) throws {
        rawValue = try decoder.singleValueContainer().decode(String.self)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(rawValue)
    }

    public var description: String { rawValue }

    public static let permanent = InviteKind(rawValue: "permanent")
    public static let expiring = InviteKind(rawValue: "expiring")
    public static let oneTime = InviteKind(rawValue: "one_time")
    public static let maxUses = InviteKind(rawValue: "max_uses")

    /// The values this build knows, in the protocol's order.
    public static let known: [InviteKind] = [
        .permanent,
        .expiring,
        .oneTime,
        .maxUses,
    ]

    /// Whether this build knows the value.
    public var isKnown: Bool { Self.known.contains(self) }
}

/// A way into a room: its code, and the path of its link on the server's own origin.
public struct InviteLink: Codable, Sendable, Hashable {
    /// The name the room's host revokes it by. It opens nothing.
    public var id: String
    /// 16 characters of base64url: 96 random bits. Only its hash is kept.
    public var code: String
    /// `/r/<code>`. A Room Secret, when there is one, follows as `#k=…` and never reaches the server.
    public var path: String
    /// How it stops working.
    public var kind: InviteKind
    /// Its short spoken code, `XXXX-XXXX`, which opens the same invite; null without one. Only its hash is kept.
    public var spoken: String?
    /// When it stops working, in seconds since the epoch; null when only a revocation (or its ephemeral room's end) stops it.
    public var expiresAt: Int?
    /// How many people it lets in: 1 for a one-time invite; null for anyone.
    public var maxUses: Int?

    public init(
        id: String,
        code: String,
        path: String,
        kind: InviteKind,
        spoken: String? = nil,
        expiresAt: Int? = nil,
        maxUses: Int? = nil
    ) {
        self.id = id
        self.code = code
        self.path = path
        self.kind = kind
        self.spoken = spoken
        self.expiresAt = expiresAt
        self.maxUses = maxUses
    }

    enum CodingKeys: String, CodingKey {
        case id
        case code
        case path
        case kind
        case spoken
        case expiresAt = "expires_at"
        case maxUses = "max_uses"
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        code = try container.decode(String.self, forKey: .code)
        path = try container.decode(String.self, forKey: .path)
        kind = try container.decode(InviteKind.self, forKey: .kind)
        spoken = try container.decodeIfPresent(String.self, forKey: .spoken)
        expiresAt = try container.decodeIfPresent(Int.self, forKey: .expiresAt)
        maxUses = try container.decodeIfPresent(Int.self, forKey: .maxUses)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(id, forKey: .id)
        try container.encode(code, forKey: .code)
        try container.encode(path, forKey: .path)
        try container.encode(kind, forKey: .kind)
        if let spoken { try container.encode(spoken, forKey: .spoken) } else { try container.encodeNil(forKey: .spoken) }
        if let expiresAt { try container.encode(expiresAt, forKey: .expiresAt) } else { try container.encodeNil(forKey: .expiresAt) }
        if let maxUses { try container.encode(maxUses, forKey: .maxUses) } else { try container.encodeNil(forKey: .maxUses) }
    }
}

/// Join a room, by an invite's code (a link's, or a spoken `XXXX-XXXX`) or, for a guest the room admitted before
/// (its maker, or someone who joined through an invite while it ran), by its
/// id. Exactly one of the two is given.
public struct JoinMessage: Codable, Sendable, Hashable {
    public static let type = "join"

    public var room: String?
    public var invite: String?

    public init(
        room: String? = nil,
        invite: String? = nil
    ) {
        self.room = room
        self.invite = invite
    }

    enum CodingKeys: String, CodingKey {
        case type
        case room
        case invite
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        room = try container.decodeIfPresent(String.self, forKey: .room)
        invite = try container.decodeIfPresent(String.self, forKey: .invite)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(Self.type, forKey: .type)
        if let room { try container.encode(room, forKey: .room) } else { try container.encodeNil(forKey: .room) }
        if let invite { try container.encode(invite, forKey: .invite) } else { try container.encodeNil(forKey: .invite) }
    }
}

/// Leave a room. Its other members stay.
public struct LeaveMessage: Codable, Sendable, Hashable {
    public static let type = "leave"

    public var room: String

    public init(
        room: String
    ) {
        self.room = room
    }

    enum CodingKeys: String, CodingKey {
        case type
        case room
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        room = try container.decode(String.self, forKey: .room)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(Self.type, forKey: .type)
        try container.encode(room, forKey: .room)
    }
}

/// This socket is no longer in the room.
public struct LeftMessage: Codable, Sendable, Hashable {
    public static let type = "left"

    public var room: String
    public var reason: LeftReason

    public init(
        room: String,
        reason: LeftReason
    ) {
        self.room = room
        self.reason = reason
    }

    enum CodingKeys: String, CodingKey {
        case type
        case room
        case reason
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        room = try container.decode(String.self, forKey: .room)
        reason = try container.decode(LeftReason.self, forKey: .reason)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(Self.type, forKey: .type)
        try container.encode(room, forKey: .room)
        try container.encode(reason, forKey: .reason)
    }
}

/// Why a socket is no longer in a room: the guest left it, it closed, the host removed them, or the host turned their knock down.
///
/// A value this build does not know decodes as itself.
public struct LeftReason: RawRepresentable, Codable, Sendable, Hashable, CustomStringConvertible {
    public let rawValue: String

    public init(rawValue: String) { self.rawValue = rawValue }

    public init(from decoder: any Decoder) throws {
        rawValue = try decoder.singleValueContainer().decode(String.self)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(rawValue)
    }

    public var description: String { rawValue }

    public static let left = LeftReason(rawValue: "left")
    public static let closed = LeftReason(rawValue: "closed")
    public static let kicked = LeftReason(rawValue: "kicked")
    public static let declined = LeftReason(rawValue: "declined")

    /// The values this build knows, in the protocol's order.
    public static let known: [LeftReason] = [
        .left,
        .closed,
        .kicked,
        .declined,
    ]

    /// Whether this build knows the value.
    public var isKnown: Bool { Self.known.contains(self) }
}

/// The host lets someone waiting in the lobby into the room.
public struct LobbyAdmitMessage: Codable, Sendable, Hashable {
    public static let type = "lobby.admit"

    public var room: String
    /// The waiting person's reference.
    public var ref: String

    public init(
        room: String,
        ref: String
    ) {
        self.room = room
        self.ref = ref
    }

    enum CodingKeys: String, CodingKey {
        case type
        case room
        case ref
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        room = try container.decode(String.self, forKey: .room)
        ref = try container.decode(String.self, forKey: .ref)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(Self.type, forKey: .type)
        try container.encode(room, forKey: .room)
        try container.encode(ref, forKey: .ref)
    }
}

/// The host turns down someone waiting in the lobby: they never enter the room or its voice.
public struct LobbyDeclineMessage: Codable, Sendable, Hashable {
    public static let type = "lobby.decline"

    public var room: String
    public var ref: String

    public init(
        room: String,
        ref: String
    ) {
        self.room = room
        self.ref = ref
    }

    enum CodingKeys: String, CodingKey {
        case type
        case room
        case ref
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        room = try container.decode(String.self, forKey: .room)
        ref = try container.decode(String.self, forKey: .ref)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(Self.type, forKey: .type)
        try container.encode(room, forKey: .room)
        try container.encode(ref, forKey: .ref)
    }
}

/// The host removes a member: their sockets leave the room, the voice service
/// removes them from the room's MLS group at once, and they cannot come back
/// while the room runs.
public struct MemberKickMessage: Codable, Sendable, Hashable {
    public static let type = "member.kick"

    public var room: String
    public var member: Int

    public init(
        room: String,
        member: Int
    ) {
        self.room = room
        self.member = member
    }

    enum CodingKeys: String, CodingKey {
        case type
        case room
        case member
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        room = try container.decode(String.self, forKey: .room)
        member = try container.decode(Int.self, forKey: .member)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(Self.type, forKey: .type)
        try container.encode(room, forKey: .room)
        try container.encode(member, forKey: .member)
    }
}

/// The host asks everyone else to mute.
public struct MuteAllMessage: Codable, Sendable, Hashable {
    public static let type = "mute.all"

    public var room: String

    public init(
        room: String
    ) {
        self.room = room
    }

    enum CodingKeys: String, CodingKey {
        case type
        case room
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        room = try container.decode(String.self, forKey: .room)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(Self.type, forKey: .type)
        try container.encode(room, forKey: .room)
    }
}

/// The host asked this guest to mute: the client mutes its microphone. It never unmutes one by itself.
public struct MutedMessage: Codable, Sendable, Hashable {
    public static let type = "muted"

    public var room: String

    public init(
        room: String
    ) {
        self.room = room
    }

    enum CodingKeys: String, CodingKey {
        case type
        case room
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        room = try container.decode(String.self, forKey: .room)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(Self.type, forKey: .type)
        try container.encode(room, forKey: .room)
    }
}

/// Someone this guest muted or blocked.
public struct Relation: Codable, Sendable, Hashable {
    public var ref: String
    public var kind: RelationKind

    public init(
        ref: String,
        kind: RelationKind
    ) {
        self.ref = ref
        self.kind = kind
    }

    enum CodingKeys: String, CodingKey {
        case ref
        case kind
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        ref = try container.decode(String.self, forKey: .ref)
        kind = try container.decode(RelationKind.self, forKey: .kind)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(ref, forKey: .ref)
        try container.encode(kind, forKey: .kind)
    }
}

/// A mute is the muter's own: their client turns the person down to silence. A block also stops audio both ways, in every room the two share.
///
/// A value this build does not know decodes as itself.
public struct RelationKind: RawRepresentable, Codable, Sendable, Hashable, CustomStringConvertible {
    public let rawValue: String

    public init(rawValue: String) { self.rawValue = rawValue }

    public init(from decoder: any Decoder) throws {
        rawValue = try decoder.singleValueContainer().decode(String.self)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(rawValue)
    }

    public var description: String { rawValue }

    public static let mute = RelationKind(rawValue: "mute")
    public static let block = RelationKind(rawValue: "block")

    /// The values this build knows, in the protocol's order.
    public static let known: [RelationKind] = [
        .mute,
        .block,
    ]

    /// Whether this build knows the value.
    public var isKnown: Bool { Self.known.contains(self) }
}

/// `GET /api/relations`: everyone this guest muted or blocked.
public struct RelationsResponse: Codable, Sendable, Hashable {
    public var relations: [Relation]

    public init(
        relations: [Relation]
    ) {
        self.relations = relations
    }

    enum CodingKeys: String, CodingKey {
        case relations
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        relations = try container.decode([Relation].self, forKey: .relations)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(relations, forKey: .relations)
    }
}

/// `PATCH /api/guest`: take a new callsign, or with `null` a new random one.
public struct RenameGuestRequest: Codable, Sendable, Hashable {
    public var callsign: String?

    public init(
        callsign: String? = nil
    ) {
        self.callsign = callsign
    }

    enum CodingKeys: String, CodingKey {
        case callsign
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        callsign = try container.decodeIfPresent(String.self, forKey: .callsign)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        if let callsign { try container.encode(callsign, forKey: .callsign) } else { try container.encodeNil(forKey: .callsign) }
    }
}

/// The host turns the waiting lobby on or off. Turning it off lets everyone waiting in.
public struct RoomLobbyMessage: Codable, Sendable, Hashable {
    public static let type = "room.lobby"

    public var room: String
    public var lobby: Bool

    public init(
        room: String,
        lobby: Bool
    ) {
        self.room = room
        self.lobby = lobby
    }

    enum CodingKeys: String, CodingKey {
        case type
        case room
        case lobby
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        room = try container.decode(String.self, forKey: .room)
        lobby = try container.decode(Bool.self, forKey: .lobby)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(Self.type, forKey: .type)
        try container.encode(room, forKey: .room)
        try container.encode(lobby, forKey: .lobby)
    }
}

/// The host locks the room, or unlocks it. A locked room lets nobody new in; whoever it admitted before may come back.
public struct RoomLockMessage: Codable, Sendable, Hashable {
    public static let type = "room.lock"

    public var room: String
    public var locked: Bool

    public init(
        room: String,
        locked: Bool
    ) {
        self.room = room
        self.locked = locked
    }

    enum CodingKeys: String, CodingKey {
        case type
        case room
        case locked
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        room = try container.decode(String.self, forKey: .room)
        locked = try container.decode(Bool.self, forKey: .locked)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(Self.type, forKey: .type)
        try container.encode(room, forKey: .room)
        try container.encode(locked, forKey: .locked)
    }
}

/// One person in a room.
public struct RoomMember: Codable, Sendable, Hashable {
    /// Their number in the room's voice, kept while they stay.
    public var member: Int
    public var ref: String
    public var callsign: String

    public init(
        member: Int,
        ref: String,
        callsign: String
    ) {
        self.member = member
        self.ref = ref
        self.callsign = callsign
    }

    enum CodingKeys: String, CodingKey {
        case member
        case ref
        case callsign
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        member = try container.decode(Int.self, forKey: .member)
        ref = try container.decode(String.self, forKey: .ref)
        callsign = try container.decode(String.self, forKey: .callsign)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(member, forKey: .member)
        try container.encode(ref, forKey: .ref)
        try container.encode(callsign, forKey: .callsign)
    }
}

/// The room as it now is, sent to every socket in it after each change.
public struct RoomMessage: Codable, Sendable, Hashable {
    public static let type = "room"

    public var room: RoomState

    public init(
        room: RoomState
    ) {
        self.room = room
    }

    enum CodingKeys: String, CodingKey {
        case type
        case room
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        room = try container.decode(RoomState.self, forKey: .room)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(Self.type, forKey: .type)
        try container.encode(room, forKey: .room)
    }
}

/// The three voice modes (D-4).
///
/// A value this build does not know decodes as itself.
public struct RoomMode: RawRepresentable, Codable, Sendable, Hashable, CustomStringConvertible {
    public let rawValue: String

    public init(rawValue: String) { self.rawValue = rawValue }

    public init(from decoder: any Decoder) throws {
        rawValue = try decoder.singleValueContainer().decode(String.self)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(rawValue)
    }

    public var description: String { rawValue }

    public static let walkieTalkie = RoomMode(rawValue: "walkie_talkie")
    public static let call = RoomMode(rawValue: "call")
    public static let meeting = RoomMode(rawValue: "meeting")

    /// The values this build knows, in the protocol's order.
    public static let known: [RoomMode] = [
        .walkieTalkie,
        .call,
        .meeting,
    ]

    /// Whether this build knows the value.
    public var isKnown: Bool { Self.known.contains(self) }
}

/// The host switches the room's mode live. Nobody leaves the room or its voice.
public struct RoomModeMessage: Codable, Sendable, Hashable {
    public static let type = "room.mode"

    public var room: String
    public var mode: RoomMode

    public init(
        room: String,
        mode: RoomMode
    ) {
        self.room = room
        self.mode = mode
    }

    enum CodingKeys: String, CodingKey {
        case type
        case room
        case mode
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        room = try container.decode(String.self, forKey: .room)
        mode = try container.decode(RoomMode.self, forKey: .mode)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(Self.type, forKey: .type)
        try container.encode(room, forKey: .room)
        try container.encode(mode, forKey: .mode)
    }
}

/// A room as its members see it.
public struct RoomState: Codable, Sendable, Hashable {
    public var id: String
    /// A name the server gives, such as `Channel Kilo 27`. People name rooms on their own devices.
    public var name: String
    public var mode: RoomMode
    /// A Persistent Channel; otherwise ephemeral, gone once it empties (D-6).
    public var persistent: Bool
    /// A Drop a Line call between two people.
    public var direct: Bool
    public var status: RoomStatus
    /// The most people it holds.
    public var capacity: Int
    /// When an unused Persistent Channel is removed, in seconds since the epoch; each join moves it on. Null for an ephemeral room.
    public var expiresAt: Double?
    /// The member number of the room's host: its maker while they are in it, else whoever has been in it longest. Null when empty.
    public var host: Int?
    /// A Walkie-Talkie channel's floor; null in the other modes.
    public var floor: FloorState?
    /// In the order they joined.
    public var members: [RoomMember]
    /// Locked: nobody new gets in.
    public var locked: Bool
    /// Newcomers wait in the lobby until the host lets them in.
    public var lobby: Bool
    /// The member numbers of raised hands, the first raised first.
    public var hands: [Int]
    /// Who waits in the lobby, the first to knock first: only the host's sockets see them, and others an empty list.
    public var waiting: [WaitingGuest]

    public init(
        id: String,
        name: String,
        mode: RoomMode,
        persistent: Bool,
        direct: Bool,
        status: RoomStatus,
        capacity: Int,
        expiresAt: Double? = nil,
        host: Int? = nil,
        floor: FloorState? = nil,
        members: [RoomMember],
        locked: Bool,
        lobby: Bool,
        hands: [Int],
        waiting: [WaitingGuest]
    ) {
        self.id = id
        self.name = name
        self.mode = mode
        self.persistent = persistent
        self.direct = direct
        self.status = status
        self.capacity = capacity
        self.expiresAt = expiresAt
        self.host = host
        self.floor = floor
        self.members = members
        self.locked = locked
        self.lobby = lobby
        self.hands = hands
        self.waiting = waiting
    }

    enum CodingKeys: String, CodingKey {
        case id
        case name
        case mode
        case persistent
        case direct
        case status
        case capacity
        case expiresAt = "expires_at"
        case host
        case floor
        case members
        case locked
        case lobby
        case hands
        case waiting
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        name = try container.decode(String.self, forKey: .name)
        mode = try container.decode(RoomMode.self, forKey: .mode)
        persistent = try container.decode(Bool.self, forKey: .persistent)
        direct = try container.decode(Bool.self, forKey: .direct)
        status = try container.decode(RoomStatus.self, forKey: .status)
        capacity = try container.decode(Int.self, forKey: .capacity)
        expiresAt = try container.decodeIfPresent(Double.self, forKey: .expiresAt)
        host = try container.decodeIfPresent(Int.self, forKey: .host)
        floor = try container.decodeIfPresent(FloorState.self, forKey: .floor)
        members = try container.decode([RoomMember].self, forKey: .members)
        locked = try container.decode(Bool.self, forKey: .locked)
        lobby = try container.decode(Bool.self, forKey: .lobby)
        hands = try container.decode([Int].self, forKey: .hands)
        waiting = try container.decode([WaitingGuest].self, forKey: .waiting)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(id, forKey: .id)
        try container.encode(name, forKey: .name)
        try container.encode(mode, forKey: .mode)
        try container.encode(persistent, forKey: .persistent)
        try container.encode(direct, forKey: .direct)
        try container.encode(status, forKey: .status)
        try container.encode(capacity, forKey: .capacity)
        if let expiresAt { try container.encode(expiresAt, forKey: .expiresAt) } else { try container.encodeNil(forKey: .expiresAt) }
        if let host { try container.encode(host, forKey: .host) } else { try container.encodeNil(forKey: .host) }
        if let floor { try container.encode(floor, forKey: .floor) } else { try container.encodeNil(forKey: .floor) }
        try container.encode(members, forKey: .members)
        try container.encode(locked, forKey: .locked)
        try container.encode(lobby, forKey: .lobby)
        try container.encode(hands, forKey: .hands)
        try container.encode(waiting, forKey: .waiting)
    }
}

/// A Drop a Line call rings until the second person joins, and is open from then. Every other room is open.
///
/// A value this build does not know decodes as itself.
public struct RoomStatus: RawRepresentable, Codable, Sendable, Hashable, CustomStringConvertible {
    public let rawValue: String

    public init(rawValue: String) { self.rawValue = rawValue }

    public init(from decoder: any Decoder) throws {
        rawValue = try decoder.singleValueContainer().decode(String.self)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(rawValue)
    }

    public var description: String { rawValue }

    public static let ringing = RoomStatus(rawValue: "ringing")
    public static let `open` = RoomStatus(rawValue: "open")

    /// The values this build knows, in the protocol's order.
    public static let known: [RoomStatus] = [
        .ringing,
        .`open`,
    ]

    /// Whether this build knows the value.
    public var isKnown: Bool { Self.known.contains(self) }
}

/// `POST /api/rooms/{id}/invites/rotate`: the host replaces every link of the room with a new permanent one, which answers. The body may be left out.
public struct RotateInvitesRequest: Codable, Sendable, Hashable {
    /// Give the new link a short spoken code too.
    public var spoken: Bool

    public init(
        spoken: Bool
    ) {
        self.spoken = spoken
    }

    enum CodingKeys: String, CodingKey {
        case spoken
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        spoken = try container.decode(Bool.self, forKey: .spoken)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(spoken, forKey: .spoken)
    }
}

/// Any message the server sends.
public enum ServerMessage: Codable, Sendable, Hashable {
    case welcome(WelcomeMessage)
    case guest(GuestMessage)
    case error(ErrorMessage)
    case room(RoomMessage)
    case left(LeftMessage)
    case floorState(FloorStateMessage)
    case floorGranted(FloorGrantedMessage)
    case floorBusy(FloorBusyMessage)
    case floorRevoked(FloorRevokedMessage)
    case waiting(WaitingMessage)
    case muted(MutedMessage)
    case unmuteAsked(UnmuteAskedMessage)
    /// A message this build does not know, kept whole.
    case unknown(String, JSONValue)

    /// The `type` that names the message.
    public var type: String {
        switch self {
        case .welcome: "welcome"
        case .guest: "guest"
        case .error: "error"
        case .room: "room"
        case .left: "left"
        case .floorState: "floor.state"
        case .floorGranted: "floor.granted"
        case .floorBusy: "floor.busy"
        case .floorRevoked: "floor.revoked"
        case .waiting: "waiting"
        case .muted: "muted"
        case .unmuteAsked: "unmute.asked"
        case let .unknown(tag, _): tag
        }
    }

    private enum TagKey: String, CodingKey {
        case tag = "type"
    }

    public init(from decoder: any Decoder) throws {
        let tag = try decoder.container(keyedBy: TagKey.self).decode(String.self, forKey: .tag)
        switch tag {
        case "welcome": self = .welcome(try WelcomeMessage(from: decoder))
        case "guest": self = .guest(try GuestMessage(from: decoder))
        case "error": self = .error(try ErrorMessage(from: decoder))
        case "room": self = .room(try RoomMessage(from: decoder))
        case "left": self = .left(try LeftMessage(from: decoder))
        case "floor.state": self = .floorState(try FloorStateMessage(from: decoder))
        case "floor.granted": self = .floorGranted(try FloorGrantedMessage(from: decoder))
        case "floor.busy": self = .floorBusy(try FloorBusyMessage(from: decoder))
        case "floor.revoked": self = .floorRevoked(try FloorRevokedMessage(from: decoder))
        case "waiting": self = .waiting(try WaitingMessage(from: decoder))
        case "muted": self = .muted(try MutedMessage(from: decoder))
        case "unmute.asked": self = .unmuteAsked(try UnmuteAskedMessage(from: decoder))
        default: self = .unknown(tag, try JSONValue(from: decoder))
        }
    }

    public func encode(to encoder: any Encoder) throws {
        switch self {
        case let .welcome(message): try message.encode(to: encoder)
        case let .guest(message): try message.encode(to: encoder)
        case let .error(message): try message.encode(to: encoder)
        case let .room(message): try message.encode(to: encoder)
        case let .left(message): try message.encode(to: encoder)
        case let .floorState(message): try message.encode(to: encoder)
        case let .floorGranted(message): try message.encode(to: encoder)
        case let .floorBusy(message): try message.encode(to: encoder)
        case let .floorRevoked(message): try message.encode(to: encoder)
        case let .waiting(message): try message.encode(to: encoder)
        case let .muted(message): try message.encode(to: encoder)
        case let .unmuteAsked(message): try message.encode(to: encoder)
        case let .unknown(_, value): try value.encode(to: encoder)
        }
    }
}

/// `POST /api/session`: the guest this client is, made on its first visit.
public struct SessionResponse: Codable, Sendable, Hashable {
    /// The reference other people know this guest by. Their id never leaves the session cookie.
    public var ref: String
    public var callsign: String
    /// Whether this request made the guest.
    public var created: Bool

    public init(
        ref: String,
        callsign: String,
        created: Bool
    ) {
        self.ref = ref
        self.callsign = callsign
        self.created = created
    }

    enum CodingKeys: String, CodingKey {
        case ref
        case callsign
        case created
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        ref = try container.decode(String.self, forKey: .ref)
        callsign = try container.decode(String.self, forKey: .callsign)
        created = try container.decode(Bool.self, forKey: .created)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(ref, forKey: .ref)
        try container.encode(callsign, forKey: .callsign)
        try container.encode(created, forKey: .created)
    }
}

/// `PUT /api/relations/{ref}`: mute or block someone who shares a room with this guest.
public struct SetRelationRequest: Codable, Sendable, Hashable {
    public var kind: RelationKind

    public init(
        kind: RelationKind
    ) {
        self.kind = kind
    }

    enum CodingKeys: String, CodingKey {
        case kind
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        kind = try container.decode(RelationKind.self, forKey: .kind)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(kind, forKey: .kind)
    }
}

/// The host asks a member to unmute. Only that person's own gesture unmutes them.
public struct UnmuteAskMessage: Codable, Sendable, Hashable {
    public static let type = "unmute.ask"

    public var room: String
    public var member: Int

    public init(
        room: String,
        member: Int
    ) {
        self.room = room
        self.member = member
    }

    enum CodingKeys: String, CodingKey {
        case type
        case room
        case member
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        room = try container.decode(String.self, forKey: .room)
        member = try container.decode(Int.self, forKey: .member)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(Self.type, forKey: .type)
        try container.encode(room, forKey: .room)
        try container.encode(member, forKey: .member)
    }
}

/// The host asked this guest to unmute: the client shows the request and waits for their gesture.
public struct UnmuteAskedMessage: Codable, Sendable, Hashable {
    public static let type = "unmute.asked"

    public var room: String

    public init(
        room: String
    ) {
        self.room = room
    }

    enum CodingKeys: String, CodingKey {
        case type
        case room
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        room = try container.decode(String.self, forKey: .room)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(Self.type, forKey: .type)
        try container.encode(room, forKey: .room)
    }
}

/// `POST /api/rooms/{id}/voice`: a member's way into the room's voice, admitted once within a minute.
public struct VoiceGrantResponse: Codable, Sendable, Hashable {
    public var room: String
    /// Their number in the room's voice.
    public var member: Int
    public var token: String
    /// The voice service's path on the server's own origin: `/voice`.
    public var url: String

    public init(
        room: String,
        member: Int,
        token: String,
        url: String
    ) {
        self.room = room
        self.member = member
        self.token = token
        self.url = url
    }

    enum CodingKeys: String, CodingKey {
        case room
        case member
        case token
        case url
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        room = try container.decode(String.self, forKey: .room)
        member = try container.decode(Int.self, forKey: .member)
        token = try container.decode(String.self, forKey: .token)
        url = try container.decode(String.self, forKey: .url)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(room, forKey: .room)
        try container.encode(member, forKey: .member)
        try container.encode(token, forKey: .token)
        try container.encode(url, forKey: .url)
    }
}

/// Someone waiting in the lobby, as the host sees them: their callsign and nothing more.
public struct WaitingGuest: Codable, Sendable, Hashable {
    public var ref: String
    public var callsign: String

    public init(
        ref: String,
        callsign: String
    ) {
        self.ref = ref
        self.callsign = callsign
    }

    enum CodingKeys: String, CodingKey {
        case ref
        case callsign
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        ref = try container.decode(String.self, forKey: .ref)
        callsign = try container.decode(String.self, forKey: .callsign)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(ref, forKey: .ref)
        try container.encode(callsign, forKey: .callsign)
    }
}

/// This socket knocked: it waits in the room's lobby for the host, outside the room and its voice.
public struct WaitingMessage: Codable, Sendable, Hashable {
    public static let type = "waiting"

    public var room: String
    /// The room's name, for the waiting screen.
    public var name: String

    public init(
        room: String,
        name: String
    ) {
        self.room = room
        self.name = name
    }

    enum CodingKeys: String, CodingKey {
        case type
        case room
        case name
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        room = try container.decode(String.self, forKey: .room)
        name = try container.decode(String.self, forKey: .name)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(Self.type, forKey: .type)
        try container.encode(room, forKey: .room)
        try container.encode(name, forKey: .name)
    }
}

/// The answer to a `hello`: the socket is open as this guest.
public struct WelcomeMessage: Codable, Sendable, Hashable {
    public static let type = "welcome"
    public static let protocolVersion = 1

    public var ref: String
    public var callsign: String

    public init(
        ref: String,
        callsign: String
    ) {
        self.ref = ref
        self.callsign = callsign
    }

    enum CodingKeys: String, CodingKey {
        case type
        case protocolVersion = "protocol"
        case ref
        case callsign
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        ref = try container.decode(String.self, forKey: .ref)
        callsign = try container.decode(String.self, forKey: .callsign)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(Self.type, forKey: .type)
        try container.encode(Self.protocolVersion, forKey: .protocolVersion)
        try container.encode(ref, forKey: .ref)
        try container.encode(callsign, forKey: .callsign)
    }
}
