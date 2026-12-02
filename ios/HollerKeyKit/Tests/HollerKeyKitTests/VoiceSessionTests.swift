import CryptoKit
import Foundation
import HollerKeyMLS
import Testing

@testable import HollerKeyKit

/// The app's voice engine's pieces that need no voice service (P5.3). That the whole
/// engine joins a room with browsers and both hear each other is
/// web/voice/check/native.check.ts's to show (`pnpm voice:check`, on macOS).
@MainActor
struct VoiceSessionTests {
    @Test func readsTheEpochOfACommitAndNothingElse() throws {
        let service = Curve25519.Signing.PrivateKey().publicKey.rawRepresentation
        let (first, info) = try VoiceMember.create(
            identity: VoiceIdentity(publicRef: "a", member: 0), groupID: Data(repeating: 7, count: 16),
            service: service)
        let joined = try VoiceMember.join(identity: VoiceIdentity(publicRef: "b", member: 1), groupInfo: info, service: service)
        // A newcomer's external commit is made in the epoch it joins from.
        #expect(commitEpoch([UInt8](joined.commit)) == 0)
        #expect(first.receive(joined.commit) == .commit(epoch: 1))
        let third = try VoiceMember.join(
            identity: VoiceIdentity(publicRef: "c", member: 2), groupInfo: joined.groupInfo, service: service)
        #expect(commitEpoch([UInt8](third.commit)) == 1)
        // A GroupInfo is not a commit; nor are bytes that are not MLS.
        #expect(commitEpoch([UInt8](info)) == nil)
        #expect(commitEpoch([]) == nil)
        #expect(commitEpoch([0, 1, 0, 1, 0x40]) == nil)
        #expect(commitEpoch([UInt8](joined.commit.prefix(20))) == nil)
    }

    @Test func readsTheMediaServersSideOfATransport() throws {
        let info = VoiceTransportInfo(
            transport: "t1",
            iceParameters: .object([
                "usernameFragment": .string("ufrag"), "password": .string("pwd"), "iceLite": .bool(true),
            ]),
            iceCandidates: [
                .object([
                    "foundation": .string("tcpcandidate"), "priority": .number(1_076_302_079), "address": .string("203.0.113.9"),
                    "protocol": .string("tcp"), "port": .number(3479), "type": .string("host"), "tcpType": .string("passive"),
                ]),
                .object([
                    "foundation": .string("udpcandidate"), "priority": .number(1_076_302_079), "ip": .string("2001:db8::9"),
                    "protocol": .string("udp"), "port": .number(3479), "type": .string("host"),
                ]),
                .object([
                    "foundation": .string("udpcandidate"), "priority": .number(1_076_302_591), "address": .string("203.0.113.9"),
                    "protocol": .string("udp"), "port": .number(3479), "type": .string("host"),
                ]),
            ],
            dtlsParameters: .object([
                "role": .string("auto"),
                "fingerprints": .array([
                    .object(["algorithm": .string("sha-1"), "value": .string("AA:BB")]),
                    .object(["algorithm": .string("sha-256"), "value": .string("0A:1B")]),
                ]),
            ]))
        let remote = try VoiceSession.remote(info) { host, port, _ in
            [host.contains(":") ? "[\(host)]:\(port)" : "\(host):\(port)"]
        }
        #expect(remote.usernameFragment == "ufrag")
        #expect(remote.password == "pwd")
        // UDP first (best priority first), then passive TCP; IPv6 in brackets.
        #expect(remote.candidates == ["udp 203.0.113.9:3479", "udp [2001:db8::9]:3479", "tcp 203.0.113.9:3479"])
        #expect(remote.fingerprint == "0A:1B")

        // NAT64 synthesis turns an announced IPv4 candidate into a synthesized IPv6 address.
        let nat64 = try VoiceSession.remote(info) { host, port, _ in
            host == "203.0.113.9" ? ["[64:ff9b::cb00:7109]:\(port)"] : ["[\(host)]:\(port)"]
        }
        #expect(
            nat64.candidates == [
                "udp [64:ff9b::cb00:7109]:3479", "udp [2001:db8::9]:3479", "tcp [64:ff9b::cb00:7109]:3479",
            ])

        // Real getaddrinfo resolution preserves loopback IPv4 and IPv6 addresses.
        #expect(VoiceSession.synthesizeAddresses(host: "127.0.0.1", port: 3479, tcp: false) == ["127.0.0.1:3479"])
        #expect(VoiceSession.synthesizeAddresses(host: "::1", port: 3479, tcp: true) == ["[::1]:3479"])

        // A TCP-only server answer is valid (passive ICE-TCP fallback).
        var tcpOnly = info
        tcpOnly.iceCandidates = [info.iceCandidates[0]]
        let tcpRemote = try VoiceSession.remote(tcpOnly) { host, port, _ in ["\(host):\(port)"] }
        #expect(tcpRemote.candidates == ["tcp 203.0.113.9:3479"])

        // No usable candidates at all is refused.
        var noCandidates = info
        noCandidates.iceCandidates = []
        #expect(throws: VoiceJoinError.self) { try VoiceSession.remote(noCandidates) }
        var noSha256 = info
        noSha256.dtlsParameters = .object(["fingerprints": .array([])])
        #expect(throws: VoiceJoinError.self) { try VoiceSession.remote(noSha256) }
    }

    @Test func asksForNoHeaderExtension() {
        let welcome = VoiceHelloResponse(
            v: 1, peer: "p", member: 0, publicRef: "a", service: "", group: "",
            routerRtpCapabilities: .object([
                "codecs": .array([.object(["mimeType": .string("audio/opus"), "preferredPayloadType": .number(111)])]),
                "headerExtensions": .array([.object(["uri": .string("urn:ietf:params:rtp-hdrext:sdes:mid")])]),
            ]),
            peers: [])
        let capabilities = VoiceSession.capabilities(welcome)
        #expect(capabilities["headerExtensions"] == .array([]))
        #expect(capabilities["codecs"] == welcome.routerRtpCapabilities["codecs"])
    }

    @Test func opusCarriesAToneThroughAppleCodecs() throws {
        let encoder = try OpusEncoder(bitrate: 48_000)
        let decoder = try OpusDecoder()
        var phase = 0.0
        var out: [Float] = []
        for _ in 0..<25 {
            var frame = [Float](repeating: 0, count: Opus.frameSamples)
            for n in frame.indices {
                frame[n] = Float(sin(phase) * 0.3)
                phase += 2 * .pi * 733 / Opus.sampleRate
            }
            let packet = try frame.withUnsafeBufferPointer { try encoder.encode($0) }
            let bytes = try #require(packet)
            // A sealed frame must fit a packet: about 100 bytes at 48 kbps.
            #expect((20...400).contains(bytes.count))
            out += try decoder.decode(bytes)
        }
        #expect(out.count > 22 * Opus.frameSamples)
        let tail = out.suffix(9600)
        let rms = (tail.reduce(0) { $0 + Double($1 * $1) } / Double(tail.count)).squareRoot()
        #expect(abs(rms - 0.3 / 2.0.squareRoot()) < 0.05)
        // A frame of the wrong length is refused.
        #expect(throws: OpusError.self) { try [Float](repeating: 0, count: 10).withUnsafeBufferPointer { try encoder.encode($0) } }
    }

    @Test func saysEveryEndInWords() {
        for code in [1006, 4401, 4403, 4409, 4410, 4412, 4429, 4503, 4504] {
            #expect(!NativeVoice.words(closed: code).isEmpty)
        }
        #expect(NativeVoice.words(closed: 4504).contains("network"))
        #expect(NativeVoice.words(for: VoiceSignalsClosed(code: 4412)).contains("Room Secret"))
        #expect(NativeVoice.words(for: VoiceRefusal(error: VoiceError(rawValue: "full"), groupInfo: .none)).contains("as many people"))
        #expect(NativeVoice.comeBack.contains(1012))
        #expect(!NativeVoice.comeBack.contains(4412))
    }
}
