import Foundation
import HollerKeyMLSCore
import Synchronization

// One of the app's two WebRTC transports on the voice service's mediasoup
// Router (P5.3): str0m in Rust (../../src/transport.rs), held to mediasoup by
// `pnpm voice:transport`. It carries frames the app has already sealed with
// SFrame and hands back what arrives as it came: it holds no codec and no key,
// so it cannot send anything the app did not seal (docs/voice.md). This file
// only carries calls and bytes across the C interface.

/// What the media server said of its side in `transport.create`'s answer.
public struct VoiceTransportRemote: Equatable, Sendable {
    public var usernameFragment: String
    public var password: String
    /// UDP and passive TCP candidates (`udp 1.2.3.4:3479`, `tcp [::1]:3479`, or bare `1.2.3.4:3479` for UDP), best first.
    public var candidates: [String]
    /// The `sha-256` fingerprint, as mediasoup writes it (`AB:CD:…`).
    public var fingerprint: String

    public init(usernameFragment: String, password: String, candidates: [String], fingerprint: String) {
        self.usernameFragment = usernameFragment
        self.password = password
        self.candidates = candidates
        self.fingerprint = fingerprint
    }
}

public enum VoiceTransportProtocol: UInt32, Sendable {
    case udp = 1
    case tcp = 2

    public var label: String {
        switch self {
        case .udp: "UDP"
        case .tcp: "TCP"
        }
    }
}

public enum VoiceTransportState: UInt32, Sendable {
    /// ICE and DTLS are up: frames go and come.
    case connected = 1
    /// ICE lost its path: ask for `transport.restart`.
    case disconnected = 2
    /// It ended and will not come back.
    case closed = 3
}

/// A packet that arrived: its stream, RTP sequence number and timestamp, and its payload as it came.
public struct VoicePacket: Sendable {
    public var ssrc: UInt32
    public var sequence: UInt64
    public var time: UInt32
    public var marker: Bool
    public var payload: Data
}

public final class VoiceTransport: Sendable {
    /// Called on the transport's own thread.
    public typealias PacketHandler = @Sendable (VoicePacket) -> Void
    public typealias StateHandler = @Sendable (VoiceTransportState) -> Void

    fileprivate final class Handlers: Sendable {
        let packet: PacketHandler
        let state: StateHandler
        init(packet: @escaping PacketHandler, state: @escaping StateHandler) {
            self.packet = packet
            self.state = state
        }
    }

    private struct Handle: @unchecked Sendable {
        var pointer: OpaquePointer?
    }

    private let handle: Mutex<Handle>
    private struct Context: @unchecked Sendable {
        let pointer: UnsafeMutableRawPointer
    }

    // The handlers, retained while the transport lives.
    private let context: Context
    /// This side's DTLS fingerprint, for `transport.connect` (`role: client`).
    public let localFingerprint: String

    /// Opens the transport, which starts ICE and DTLS at once.
    public init(remote: VoiceTransportRemote, packet: @escaping PacketHandler, state: @escaping StateHandler) throws {
        let handlers = Unmanaged.passRetained(Handlers(packet: packet, state: state))
        let context = handlers.toOpaque()
        var opened: OpaquePointer?
        var fingerprint = HkBytes(ptr: nil, len: 0)
        var error = HkBytes(ptr: nil, len: 0)
        let ufrag = Data(remote.usernameFragment.utf8)
        let pwd = Data(remote.password.utf8)
        let candidates = Data(remote.candidates.joined(separator: "\n").utf8)
        let theirs = Data(remote.fingerprint.utf8)
        let status = ufrag.withUnsafeBytes { ufrag in
            pwd.withUnsafeBytes { pwd in
                candidates.withUnsafeBytes { candidates in
                    theirs.withUnsafeBytes { theirs in
                        hk_transport_open(
                            ufrag.typed, ufrag.count, pwd.typed, pwd.count,
                            candidates.typed, candidates.count, theirs.typed, theirs.count,
                            context, onPacket, onState, &opened, &fingerprint, &error)
                    }
                }
            }
        }
        if status != 0 {
            handlers.release()
            throw VoiceMLSError(description: String(decoding: Self.take(error), as: UTF8.self))
        }
        handle = Mutex(Handle(pointer: opened))
        self.context = Context(pointer: context)
        localFingerprint = String(decoding: Self.take(fingerprint), as: UTF8.self)
    }

    deinit {
        close()
        Unmanaged<Handlers>.fromOpaque(context.pointer).release()
    }

    /// Stops the transport's thread and frees it. Neither handler is called after this returns.
    public func close() {
        handle.withLock { handle in
            if let pointer = handle.pointer {
                hk_transport_free(pointer)
                handle.pointer = nil
            }
        }
    }

    /// The one stream this transport sends: the producer's `encodings[0].ssrc`.
    public func addSender(ssrc: UInt32) throws {
        try handle.withLock { handle in
            guard let pointer = handle.pointer else { throw Self.closed }
            var error = HkBytes(ptr: nil, len: 0)
            try Self.check(hk_transport_add_sender(pointer, ssrc, &error), error)
        }
    }

    /// Sends one sealed frame with its RTP timestamp (48 kHz samples). Dropped until connected.
    public func send(_ payload: Data, time: UInt32, marker: Bool = false) throws {
        try handle.withLock { handle in
            guard let pointer = handle.pointer else { throw Self.closed }
            var error = HkBytes(ptr: nil, len: 0)
            let status = payload.withUnsafeBytes { bytes in
                hk_transport_send(pointer, bytes.typed, bytes.count, time, marker, &error)
            }
            try Self.check(status, error)
        }
    }

    /// Expects a stream: a consumer's `encodings[0].ssrc`.
    public func addReceiver(ssrc: UInt32) {
        handle.withLock { handle in
            if let pointer = handle.pointer { hk_transport_add_receiver(pointer, ssrc) }
        }
    }

    public func removeReceiver(ssrc: UInt32) {
        handle.withLock { handle in
            if let pointer = handle.pointer { hk_transport_remove_receiver(pointer, ssrc) }
        }
    }

    /// `transport.restart`'s new ICE credentials: ICE starts again, and DTLS and every stream stand.
    public func restartIce(usernameFragment: String, password: String) throws {
        try handle.withLock { handle in
            guard let pointer = handle.pointer else { throw Self.closed }
            var error = HkBytes(ptr: nil, len: 0)
            let ufrag = Data(usernameFragment.utf8)
            let pwd = Data(password.utf8)
            let status = ufrag.withUnsafeBytes { ufrag in
                pwd.withUnsafeBytes { pwd in
                    hk_transport_restart_ice(pointer, ufrag.typed, ufrag.count, pwd.typed, pwd.count, &error)
                }
            }
            try Self.check(status, error)
        }
    }

    /// Most recent RTCP / STUN round-trip time in milliseconds, or nil before measured.
    public var roundTripMs: Int? {
        handle.withLock { handle in
            guard let pointer = handle.pointer else { return nil }
            let ms = hk_transport_rtt_ms(pointer)
            return ms >= 0 ? Int(ms) : nil
        }
    }

    /// Active nominated transport protocol (`UDP` or `TCP`), or nil before connected.
    public var activeProtocol: VoiceTransportProtocol? {
        handle.withLock { handle in
            guard let pointer = handle.pointer else { return nil }
            return VoiceTransportProtocol(rawValue: hk_transport_protocol(pointer))
        }
    }

    private static let closed = VoiceMLSError(description: "the transport is closed")

    private static func take(_ bytes: HkBytes) -> Data {
        defer { hk_bytes_free(bytes) }
        guard let pointer = bytes.ptr, bytes.len > 0 else { return Data() }
        return Data(bytes: pointer, count: bytes.len)
    }

    private static func check(_ status: Int32, _ error: HkBytes) throws {
        if status != 0 {
            throw VoiceMLSError(description: String(decoding: take(error), as: UTF8.self))
        }
    }

    fileprivate static func handlers(_ context: UnsafeMutableRawPointer?) -> Handlers? {
        guard let context else { return nil }
        return Unmanaged<Handlers>.fromOpaque(context).takeUnretainedValue()
    }

    fileprivate static func packet(_ context: UnsafeMutableRawPointer?, _ packet: VoicePacket) {
        handlers(context)?.packet(packet)
    }

    fileprivate static func state(_ context: UnsafeMutableRawPointer?, _ state: UInt32) {
        if let state = VoiceTransportState(rawValue: state) { handlers(context)?.state(state) }
    }
}

private func onPacket(
    context: UnsafeMutableRawPointer?, ssrc: UInt32, seq: UInt64, time: UInt32, marker: Bool,
    payload: UnsafePointer<UInt8>?, len: Int
) {
    let bytes = payload.map { Data(bytes: $0, count: len) } ?? Data()
    VoiceTransport.packet(
        context, VoicePacket(ssrc: ssrc, sequence: seq, time: time, marker: marker, payload: bytes))
}

private func onState(context: UnsafeMutableRawPointer?, state: UInt32) {
    VoiceTransport.state(context, state)
}

private extension UnsafeRawBufferPointer {
    var typed: UnsafePointer<UInt8>? { baseAddress?.assumingMemoryBound(to: UInt8.self) }
}
