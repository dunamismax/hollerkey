import Foundation
import Testing
@testable import HollerKeyMLS

// The transport across the C interface. That it talks to mediasoup is
// `pnpm voice:transport`'s check (web/scripts/transport-native.ts); here, that
// the Swift side opens, refuses and closes as it says.
@Suite struct VoiceTransportTests {
    private let remote = VoiceTransportRemote(
        usernameFragment: "abcdefghijklmnop", password: "abcdefghijklmnopqrstuvwxyz012345",
        candidates: ["127.0.0.1:9"], fingerprint: Array(repeating: "AB", count: 32).joined(separator: ":"))

    @Test func opensWithAFingerprintOfItsOwnAndClosesTwice() throws {
        let transport = try VoiceTransport(remote: remote, packet: { _ in }, state: { _ in })
        let parts = transport.localFingerprint.split(separator: ":")
        #expect(parts.count == 32)
        #expect(parts.allSatisfy { $0.count == 2 && $0.allSatisfy(\.isHexDigit) })
        let other = try VoiceTransport(remote: remote, packet: { _ in }, state: { _ in })
        #expect(other.localFingerprint != transport.localFingerprint)
        transport.close()
        transport.close()
        #expect(throws: VoiceMLSError.self) { try transport.send(Data([1]), time: 0) }
    }

    @Test func dropsAFrameBeforeItIsConnectedAndSendsOnlyOneStream() throws {
        let transport = try VoiceTransport(remote: remote, packet: { _ in }, state: { _ in })
        try transport.addSender(ssrc: 1234)
        #expect(throws: VoiceMLSError.self) { try transport.addSender(ssrc: 5678) }
        // Nothing to send to yet: dropped, as a lost packet is, not an error.
        try transport.send(Data([1, 2, 3]), time: 960)
        transport.addReceiver(ssrc: 42)
        transport.removeReceiver(ssrc: 42)
    }

    @Test func refusesWhatIsNotAMediaServer() {
        var bad = remote
        bad.candidates = []
        #expect(throws: VoiceMLSError.self) { try VoiceTransport(remote: bad, packet: { _ in }, state: { _ in }) }
        bad = remote
        bad.candidates = ["not an address"]
        #expect(throws: VoiceMLSError.self) { try VoiceTransport(remote: bad, packet: { _ in }, state: { _ in }) }
        bad = remote
        bad.fingerprint = "zz"
        #expect(throws: VoiceMLSError.self) { try VoiceTransport(remote: bad, packet: { _ in }, state: { _ in }) }
    }
}
