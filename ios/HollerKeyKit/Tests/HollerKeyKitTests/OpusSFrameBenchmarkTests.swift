import Foundation
import Testing

@testable import HollerKeyKit

/// Fast, deterministic per-frame Opus + SFrame budget benchmark (`P5.6`, `D-20`):
/// proves that encoding + sealing (AES-128-GCM via SFrame RFC 9605 `0x0004`) and opening +
/// decoding a 20 ms 48 kHz mono Opus frame stay far below the 20 ms real-time frame budget.
/// Runs off `@MainActor`, matching `VoiceSender`/`VoiceListener`'s audio queues so parallel
/// UI/MainActor tests never skew the timing.
struct OpusSFrameBenchmarkTests {
    @Test func opusAndSFramePerFrameCostStaysWellUnder20msBudget() throws {
        let speakerStore = SFrameKeyStore()
        let listenerStore = SFrameKeyStore()
        var speakerKey: [UInt8] = (0..<16).map { UInt8($0 &+ 0x41) }
        var listenerKey = speakerKey
        try speakerStore.add(epoch: 1, baseKeyBytes: &speakerKey)
        try listenerStore.add(epoch: 1, baseKeyBytes: &listenerKey)
        try speakerStore.send(as: 3, epoch: 1)
        speakerStore.hold(false)

        let sender = SFrameSender(store: speakerStore)
        let encoder = try OpusEncoder(bitrate: Opus.defaultBitrate)
        let decoder = try OpusDecoder()

        // Generate 200 continuous 20 ms frames (4 seconds) of a 733 Hz tone at 48 kHz mono.
        let frameCount = 200
        var phase = 0.0
        let step = 2.0 * .pi * 733.0 / Opus.sampleRate
        var pcmFrames: [[Float]] = []
        pcmFrames.reserveCapacity(frameCount)
        for _ in 0..<frameCount {
            var frame = [Float](repeating: 0, count: Opus.frameSamples)
            for i in 0..<Opus.frameSamples {
                frame[i] = Float(sin(phase) * 0.35)
                phase += step
            }
            phase = phase.truncatingRemainder(dividingBy: 2.0 * .pi)
            pcmFrames.append(frame)
        }

        // Warm-up (10 frames) so codec tables and CryptoKit paths are hot.
        for i in 0..<10 {
            let encoded = try pcmFrames[i].withUnsafeBufferPointer { try encoder.encode($0) }
            let packet = try #require(encoded)
            let sealed = try #require(sender.seal(packet))
            guard case let .opened(opened, _, _) = listenerStore.open(sealed, from: 3) else {
                Issue.record("warm-up frame refused")
                return
            }
            _ = try decoder.decode(opened)
        }

        let clock = ContinuousClock()
        var encodeSealMs: [Double] = []
        var openDecodeMs: [Double] = []
        encodeSealMs.reserveCapacity(frameCount)
        openDecodeMs.reserveCapacity(frameCount)
        var totalDecodedSamples = 0
        var openedCount = 0

        for frame in pcmFrames {
            let t0 = clock.now
            let encoded = try frame.withUnsafeBufferPointer { try encoder.encode($0) }
            let packet = try #require(encoded)
            let sealed = try #require(sender.seal(packet))
            let t1 = clock.now

            guard case let .opened(opened, _, _) = listenerStore.open(sealed, from: 3) else {
                Issue.record("frame refused during benchmark")
                return
            }
            let decoded = try decoder.decode(opened)
            let t2 = clock.now

            openedCount += 1
            encodeSealMs.append(Self.milliseconds(t1 - t0))
            openDecodeMs.append(Self.milliseconds(t2 - t1))
            totalDecodedSamples += decoded.count
        }

        #expect(openedCount == frameCount)
        #expect(totalDecodedSamples >= (frameCount - 2) * Opus.frameSamples)

        let sendStats = Self.summary(encodeSealMs)
        let recvStats = Self.summary(openDecodeMs)
        let combinedMean = sendStats.mean + recvStats.mean
        let combinedP95 = sendStats.p95 + recvStats.p95

        print(
            String(
                format:
                    "OPUS-SFRAME-BUDGET frames=%d encode+seal(mean=%.3fms p50=%.3fms p95=%.3fms max=%.3fms) open+decode(mean=%.3fms p50=%.3fms p95=%.3fms max=%.3fms) combined_p95=%.3fms/20ms",
                frameCount,
                sendStats.mean, sendStats.p50, sendStats.p95, sendStats.max,
                recvStats.mean, recvStats.p50, recvStats.p95, recvStats.max,
                combinedP95
            )
        )

        // 20 ms real-time frame budget: combined encode+seal + open+decode must stay comfortably under 5 ms mean / 10 ms p95.
        #expect(combinedMean < 5.0)
        #expect(combinedP95 < 10.0)
        #expect(sendStats.p95 < 5.0)
        #expect(recvStats.p95 < 5.0)
    }

    private static func milliseconds(_ duration: Duration) -> Double {
        let components = duration.components
        return Double(components.seconds) * 1_000.0 + Double(components.attoseconds) / 1e15
    }

    private static func summary(_ values: [Double]) -> (mean: Double, p50: Double, p95: Double, max: Double) {
        let sorted = values.sorted()
        let mean = values.reduce(0, +) / Double(values.count)
        let p50 = sorted[sorted.count / 2]
        let p95 = sorted[min(sorted.count - 1, Int(Double(sorted.count) * 0.95))]
        let max = sorted.last ?? 0
        return (mean, p50, p95, max)
    }
}
