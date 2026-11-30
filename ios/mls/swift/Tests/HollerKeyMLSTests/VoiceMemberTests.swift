import CryptoKit
import Foundation
import Testing
@testable import HollerKeyMLS

// The C interface, through the Swift wrapper. That mls-rs and ts-mls agree is
// `pnpm voice:mls`'s to show; these check that the app's side carries every
// value across intact, on this Mac and in the iOS Simulator alike.
struct VoiceMemberTests {
    let service = Curve25519.Signing.PrivateKey().publicKey.rawRepresentation
    let group = Data((0..<16).map { UInt8($0) })

    private func same(_ members: [VoiceMember]) throws {
        let first = members[0]
        for member in members {
            #expect(member.epoch == first.epoch)
            #expect(try member.authenticator() == first.authenticator())
            #expect(try member.baseKey() == first.baseKey())
            #expect(member.roster == first.roster)
            #expect(member.active)
            #expect(member.locked == first.locked)
        }
    }

    private func hex(_ data: Data) -> String { data.map { String(format: "%02x", $0) }.joined() }

    @Test func membersJoinAndAgree() throws {
        let alice = VoiceIdentity(publicRef: "pub-alice", member: 0)
        let (first, info) = try VoiceMember.create(identity: alice, groupID: group, service: service)
        #expect(first.epoch == 0)
        #expect(first.leaf == 0)
        #expect(!first.locked)
        #expect(first.roster == [VoiceLeaf(leaf: 0, identity: alice)])
        #expect(try first.baseKey().count == 16)

        let bob = VoiceIdentity(publicRef: "pub-bob ☎", member: 8)
        let joined = try VoiceMember.join(identity: bob, groupInfo: info, service: service)
        #expect(joined.member.epoch == 1)
        #expect(first.receive(joined.commit) == .commit(epoch: 1))
        try same([first, joined.member])

        let carol = VoiceIdentity(publicRef: "pub-carol", member: 3)
        let third = try VoiceMember.join(identity: carol, groupInfo: joined.groupInfo, service: service)
        #expect(first.receive(third.commit) == .commit(epoch: 2))
        #expect(joined.member.receive(third.commit) == .commit(epoch: 2))
        try same([first, joined.member, third.member])
        #expect(third.member.leaf == 2)
        #expect(first.roster.map(\.identity) == [alice, bob, carol])
        #expect(try first.baseKey() != first.authenticator().prefix(16))
    }

    @Test func aCandidateLeavesItsMemberAsItWas() throws {
        let (first, info) = try VoiceMember.create(identity: .init(publicRef: "a", member: 0), groupID: group, service: service)
        let one = try VoiceMember.join(identity: .init(publicRef: "b", member: 1), groupInfo: info, service: service)
        // Two newcomers from the same epoch: the service takes one, and the other
        // starts again from the GroupInfo after it.
        let two = try VoiceMember.join(identity: .init(publicRef: "c", member: 2), groupInfo: info, service: service)
        #expect(first.receive(one.commit) == .commit(epoch: 1))
        if case .rejected = first.receive(two.commit) {} else { Issue.record("a second commit of epoch 0 was applied") }
        let again = try VoiceMember.join(identity: .init(publicRef: "c", member: 2), groupInfo: one.groupInfo, service: service)
        #expect(first.receive(again.commit) == .commit(epoch: 2))
        #expect(one.member.receive(again.commit) == .commit(epoch: 2))
        try same([first, one.member, again.member])
    }

    @Test func refusesWhatTheDesignNeverSends() throws {
        let (first, info) = try VoiceMember.create(identity: .init(publicRef: "a", member: 0), groupID: group, service: service)
        guard case .rejected(let reason) = first.receive(Data([0, 1, 2, 3])) else {
            Issue.record("garbage was applied")
            return
        }
        #expect(!reason.isEmpty)
        #expect(first.commitRank == nil)
        #expect(first.pendingRemovals.isEmpty)
        #expect(throws: VoiceMLSError.self) { try first.commit() }
        let other = Curve25519.Signing.PrivateKey().publicKey.rawRepresentation
        #expect(throws: VoiceMLSError.self) {
            try VoiceMember.join(identity: .init(publicRef: "b", member: 1), groupInfo: info, service: other)
        }
        #expect(throws: VoiceMLSError.self) {
            try VoiceMember.create(identity: .init(publicRef: "", member: 0), groupID: group, service: service)
        }
        #expect(first.epoch == 0)
    }

    @Test func identitiesFollowGroupTs() {
        #expect(VoiceIdentity(encoded: Data("0:x".utf8)) == VoiceIdentity(publicRef: "x", member: 0))
        #expect(VoiceIdentity(encoded: Data("12:a:b".utf8)) == VoiceIdentity(publicRef: "a:b", member: 12))
        for bad in ["01:x", "1000:x", "x:y", ":y", "3:", "-1:x"] {
            #expect(VoiceIdentity(encoded: Data(bad.utf8)) == nil, "\(bad)")
        }
        #expect(VoiceIdentity(encoded: Data("1:\(String(repeating: "é", count: 128))".utf8)) != nil)
        #expect(VoiceIdentity(encoded: Data("1:\(String(repeating: "é", count: 129))".utf8)) == nil)
    }

    // psk.ts's bytes for one link secret and one passphrase (from Node, P5.1).
    @Test func roomSecretsMatchPskTs() throws {
        let link = try VoiceRoomPsk.link(room: "hk-vector-room", secret: Data((0..<16).map { UInt8($0) }))
        #expect(String(decoding: link.id, as: UTF8.self) == "hollerkey-room-psk-v1:hk-vector-room")
        #expect(hex(link.secret) == "d57e71058d20ffa764a4feea8aefe9971f591d119e31f2dcefa67bf5877d54f2")
        let spoken = try VoiceRoomPsk.passphrase(room: "hk-vector-room", normalized: "correct horse battery staple")
        #expect(spoken.id == link.id)
        #expect(hex(spoken.secret) == "29fbbf68320b4bae027e45caa0f740e391ac6a5cc6c3b738063f6f8ea27eb68c")
        #expect(throws: VoiceMLSError.self) { try VoiceRoomPsk.link(room: "hk-vector-room", secret: Data(count: 15)) }
        #expect(throws: VoiceMLSError.self) { try VoiceRoomPsk.link(room: "not a room", secret: Data(count: 16)) }
        #expect(throws: VoiceMLSError.self) { try VoiceRoomPsk.passphrase(room: "r", normalized: "too short") }
    }

    // In a locked room every commit carries the room's PSK; a newcomer with
    // another secret, or none, makes a commit no member applies.
    @Test func aLockedRoomTakesOnlyItsOwnSecret() throws {
        let room = "locked-room"
        let psk = try VoiceRoomPsk.link(room: room, secret: Data(repeating: 7, count: 16))
        let (first, info) = try VoiceMember.create(
            identity: .init(publicRef: "a", member: 0), groupID: group, service: service, psk: psk)
        #expect(first.locked)
        let joined = try VoiceMember.join(
            identity: .init(publicRef: "b", member: 1), groupInfo: info, service: service, psk: psk)
        #expect(first.receive(joined.commit) == .commit(epoch: 1))
        try same([first, joined.member])

        let wrong = try VoiceRoomPsk.link(room: room, secret: Data(repeating: 8, count: 16))
        for intruder in [try VoiceMember.join(identity: .init(publicRef: "c", member: 2), groupInfo: joined.groupInfo,
                                              service: service, psk: wrong),
                         try VoiceMember.join(identity: .init(publicRef: "d", member: 3), groupInfo: joined.groupInfo,
                                              service: service)] {
            for member in [first, joined.member] {
                if case .rejected = member.receive(intruder.commit) {} else {
                    Issue.record("a commit without the room's secret was applied")
                }
            }
        }
        try same([first, joined.member])
        #expect(first.epoch == 1)

        let third = try VoiceMember.join(
            identity: .init(publicRef: "e", member: 4), groupInfo: joined.groupInfo, service: service, psk: psk)
        #expect(first.receive(third.commit) == .commit(epoch: 2))
        #expect(joined.member.receive(third.commit) == .commit(epoch: 2))
        try same([first, joined.member, third.member])
    }
}
