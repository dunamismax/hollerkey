import Foundation
import Testing

@testable import HollerKeyKit

/// The radio's earcons (P4.3a) sample for sample as the page renders them: `earcons.json`,
/// written by `pnpm ios:fixtures` from earcons.ts.
struct EarconsTests {
    struct Fixture: Decodable {
        struct One: Decodable {
            let cue: String
            let count: Int
            let peak: Double
            let every: [Double]
        }

        let sampleRate: Double
        let peak: Double
        let stride: Int
        let cues: [One]
    }

    @Test func rendersEveryCueAsThePageDoes() throws {
        let fixture = try JSONDecoder().decode(
            Fixture.self, from: Data(contentsOf: fixtures.appending(path: "earcons.json")))
        #expect(fixture.sampleRate == Earcons.sampleRate)
        #expect(fixture.peak == Earcons.peak)
        #expect(fixture.cues.map(\.cue) == Cue.allCases.map(\.rawValue))
        for one in fixture.cues {
            let cue = try #require(Cue(rawValue: one.cue))
            let samples = Earcons.render(cue)
            #expect(samples.count == one.count, "\(cue)")
            let peak = samples.map { abs(Double($0)) }.max() ?? 0
            #expect(abs(peak - one.peak) < 1e-6, "\(cue) peak")
            let every = Swift.stride(from: 0, to: samples.count, by: fixture.stride).map { Double(samples[$0]) }
            #expect(every.count == one.every.count, "\(cue)")
            // Within a 32-bit float's step: the two libms may round a sine differently.
            let worst = zip(every, one.every).map { abs($0 - $1) }.max() ?? 0
            #expect(worst < 1e-6, "\(cue) differs by \(worst)")
        }
    }

    @Test func noCueIsLouderThanThePeakAndEachEndsInSilence() {
        for cue in Cue.allCases {
            let samples = Earcons.render(cue)
            #expect(samples.allSatisfy { abs($0) <= Float(Earcons.peak) + 1e-6 }, "\(cue)")
            #expect(samples.last == 0, "\(cue)")
        }
    }
}
