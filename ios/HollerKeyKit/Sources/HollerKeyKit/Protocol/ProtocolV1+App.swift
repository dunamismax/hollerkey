import Foundation

// What the app adds to protocol v1's generated types (ProtocolV1.swift), by hand.

extension HelloMessage {
    /// The first message on every room socket.
    public static let first = HelloMessage()
}

extension RoomMember: Identifiable {
    /// A member is known in the room by their member number.
    public var id: Int { member }
}
