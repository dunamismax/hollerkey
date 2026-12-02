import Foundation
import Testing

@testable import HollerKeyKit

/// The speaking rings and the telemetry drawer (P4.3b): the page's speaking gate, RFC 3550's
/// loss and jitter of what this device receives, and the drawer's words.
@Suite struct TelemetryTests {
    @Test func theGateLightsAtOnceAndHoldsBetweenWordsAsThePagesDoes() {
        var gate = SpeakingGate()
        #expect(gate.threshold == 0.012)
        #expect(gate.hold == 0.4)
        let quiet = gate.update(rms: 0.005, now: 10)
        #expect(!quiet)
        let loud = gate.update(rms: 0.02, now: 10.02)
        #expect(loud)
        // Quiet between words: still lit within the hold, then dark.
        let between = gate.update(rms: 0.001, now: 10.3)
        #expect(between)
        #expect(gate.lit(at: 10.41))
        #expect(!gate.lit(at: 10.43))
        #expect(rms([0.5, -0.5, 0.5, -0.5]) == 0.5)
        #expect(rms([]) == 0)
    }

    @Test func lossIsExpectedLessReceivedBySequenceNumber() {
        var stats = ReceiveStats()
        #expect(stats.expected == 0 && stats.lost == 0)
        for sequence in UInt64(100)..<110 where sequence != 104 {
            stats.packet(sequence: sequence, time: UInt32(sequence) * 960, arrival: Double(sequence) * 0.02)
        }
        #expect(stats.expected == 10)
        #expect(stats.received == 9)
        #expect(stats.lost == 1)
        // A late packet after its successors, and a duplicate, never count as more than sent.
        stats.packet(sequence: 104, time: 104 * 960, arrival: 2.2)
        stats.packet(sequence: 104, time: 104 * 960, arrival: 2.21)
        #expect(stats.lost == 0)
        // An earlier one than any seen moves the start back: 99 is missing, but the
        // duplicate counts as received, as RFC 3550's count does.
        stats.packet(sequence: 98, time: 98 * 960, arrival: 2.22)
        #expect(stats.expected == 12)
        #expect(stats.received == 12)
        #expect(stats.lost == 0)
    }

    @Test func jitterIsRFC3550sSmoothedChangeInTransit() {
        var steady = ReceiveStats()
        for n in 0..<50 { steady.packet(sequence: UInt64(n), time: UInt32(n * 960), arrival: 5 + Double(n) * 0.02) }
        #expect(steady.jitterMs < 0.001)
        var late = ReceiveStats()
        late.packet(sequence: 0, time: 0, arrival: 0)
        late.packet(sequence: 1, time: 960, arrival: 0.03)  // 10 ms late: D = 480 units
        late.packet(sequence: 2, time: 1920, arrival: 0.04)  // on time again: D = 480
        // J = 480/16 = 30, then 30 + (480 - 30)/16 = 58.125 units, in milliseconds at 48 kHz.
        #expect(abs(late.jitterMs - 58.125 / 48) < 0.0001)
    }

    @Test func theDrawerSaysLossAndJitterOverEveryStreamHeard() {
        #expect(VoiceTelemetry.received([]) == (nil, nil))
        #expect(VoiceTelemetry.received([ReceiveStats()]) == (nil, nil))
        var a = ReceiveStats(), b = ReceiveStats()
        for n in 0..<100 where n % 10 != 0 { a.packet(sequence: UInt64(n), time: UInt32(n * 960), arrival: Double(n) * 0.02) }
        for n in 0..<100 { b.packet(sequence: UInt64(n), time: UInt32(n * 960), arrival: Double(n) * 0.02 + (n == 50 ? 0.03 : 0)) }
        let (loss, jitter) = VoiceTelemetry.received([a, b])
        // a lost 9 of the 99 its numbers span (0 was missed, 1 to 99 heard): 9 of 199 over both.
        #expect(a.expected == 99 && a.lost == 9)
        #expect(loss == 9.0 / 199.0)
        #expect(jitter == Int(b.jitterMs.rounded()))
        let shown = VoiceTelemetry(
            epoch: 7, leaf: 2, secret: true, bitrate: 48_000, loss: loss, jitter: jitter, roundTrip: 24,
            transport: "TCP")
        #expect(shown.epochText == "7 (leaf 2)")
        #expect(shown.lossText == "4.5%")
        #expect(shown.roundTripText == "24 ms")
        #expect(shown.transport == "TCP")
        #expect(VoiceTelemetry(bitrate: 64_000).jitterText == "—")
        #expect(VoiceTelemetry(bitrate: 64_000).roundTripText == "—")
    }
}
