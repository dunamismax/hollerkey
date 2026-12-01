import Foundation

/// Whether someone is speaking, from the level of what this device hears of them after
/// decryption (the page's `SpeakingGate`, playback.ts): on as soon as a frame's RMS passes
/// the threshold, off once it has stayed under it for `hold` seconds, so the ring does not
/// flicker between words. Levels never come from the voice service (D-2: it strips
/// `ssrc-audio-level`).
public struct SpeakingGate: Sendable {
    public let threshold: Float
    public let hold: Double
    private var last = -Double.infinity

    public init(threshold: Float = 0.012, hold: Double = 0.4) {
        self.threshold = threshold
        self.hold = hold
    }

    /// Takes a frame's RMS at `now` (seconds) and says whether the ring is lit.
    public mutating func update(rms: Float, now: Double) -> Bool {
        if rms >= threshold { last = now }
        return lit(at: now)
    }

    /// Whether the ring is lit at `now`, with no new frame.
    public func lit(at now: Double) -> Bool { now - last < hold }
}

/// The root mean square of a frame's samples.
func rms(_ samples: [Float]) -> Float {
    guard !samples.isEmpty else { return 0 }
    var sum: Float = 0
    for sample in samples { sum += sample * sample }
    return (sum / Float(samples.count)).squareRoot()
}

/// One received stream's statistics as RFC 3550 (section 6.4.1, appendix A.8) keeps them,
/// from the packets' sequence numbers (str0m's, already extended past 16 bits), their RTP
/// times (48 kHz) and when they arrived: packets expected and lost, and the interarrival
/// jitter.
public struct ReceiveStats: Sendable, Equatable {
    public static let clockRate = 48_000.0

    private var base: UInt64?
    private var highest: UInt64 = 0
    public private(set) var received = 0
    /// The interarrival jitter, in RTP units.
    private var jitter = 0.0
    private var lastTransit: Double?

    public init() {}

    public mutating func packet(sequence: UInt64, time: UInt32, arrival: Double) {
        base = min(base ?? sequence, sequence)
        highest = received == 0 ? sequence : max(highest, sequence)
        received += 1
        // The transit time in RTP units; its change from one packet to the next, smoothed
        // by 1/16, is the jitter.
        let transit = arrival * Self.clockRate - Double(time)
        if let lastTransit {
            jitter += (abs(transit - lastTransit) - jitter) / 16
        }
        lastTransit = transit
    }

    /// Packets the sequence numbers say were sent since the first heard.
    public var expected: Int { base.map { Int(highest - $0) + 1 } ?? 0 }
    /// Expected and not received (a duplicate never makes it negative).
    public var lost: Int { max(0, expected - received) }
    /// The interarrival jitter in milliseconds.
    public var jitterMs: Double { jitter / Self.clockRate * 1000 }
}

/// The telemetry drawer's figures (the page's `Telemetry`, P3.3b), as the app measures
/// them: the group's epoch and this device's leaf, whether a Room Secret is bound in, the
/// Opus bitrate asked for, and what this device receives: loss and jitter over every
/// stream heard. The round trip needs RTCP, which the app's transport does not read yet,
/// so it is nil; the app's transport offers UDP alone (docs/voice.md).
public struct VoiceTelemetry: Sendable, Equatable {
    public var epoch: UInt64?
    public var leaf: Int?
    public var secret: Bool
    public var bitrate: Int
    /// Lost of expected, 0 to 1; nil before anything was heard.
    public var loss: Double?
    /// Milliseconds, the largest of the streams heard; nil before anything was heard.
    public var jitter: Int?
    public var roundTrip: Int?
    public var transport: String

    public init(
        epoch: UInt64? = nil, leaf: Int? = nil, secret: Bool = false, bitrate: Int, loss: Double? = nil,
        jitter: Int? = nil, roundTrip: Int? = nil, transport: String = "UDP"
    ) {
        self.epoch = epoch
        self.leaf = leaf
        self.secret = secret
        self.bitrate = bitrate
        self.loss = loss
        self.jitter = jitter
        self.roundTrip = roundTrip
        self.transport = transport
    }

    /// Loss and jitter over every stream heard.
    public static func received(_ streams: [ReceiveStats]) -> (loss: Double?, jitter: Int?) {
        let heard = streams.filter { $0.received > 0 }
        guard !heard.isEmpty else { return (nil, nil) }
        let expected = heard.reduce(0) { $0 + $1.expected }
        let lost = heard.reduce(0) { $0 + $1.lost }
        let jitter = heard.map(\.jitterMs).max() ?? 0
        return (expected > 0 ? Double(lost) / Double(expected) : 0, Int(jitter.rounded()))
    }

    /// The loss as the drawer says it: `1.5%`, or a dash.
    public var lossText: String { loss.map { String(format: "%.1f%%", $0 * 100) } ?? "—" }
    public var jitterText: String { jitter.map { "\($0) ms" } ?? "—" }
    public var roundTripText: String { roundTrip.map { "\($0) ms" } ?? "—" }
    public var epochText: String {
        guard let epoch else { return "—" }
        return leaf.map { "\(epoch) (leaf \($0))" } ?? "\(epoch)"
    }
}
