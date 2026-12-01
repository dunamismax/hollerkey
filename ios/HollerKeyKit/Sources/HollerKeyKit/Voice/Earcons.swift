import Foundation

/// The radio's earcons (P4.3a), from the same recipes as the page's earcons.ts: short
/// sounds synthesized on the device, never sent over the network or loaded as files
/// (AGENTS.md, "Walkie-Talkie Floor Control & Earcons"). `render` is the page's `render`
/// sample for sample (the same arithmetic, accumulated in 32-bit floats as a
/// `Float32Array` is, with the click's and squelch's noise from the same seeds), held to it
/// by `EarconsTests` against `earcons.json`.
public enum Earcons {
    public static let sampleRate = 48_000.0
    /// No cue is louder than this, leaving room for the voices it plays over.
    public static let peak = 0.8

    public enum Wave: Sendable { case sine, triangle, noise }

    /// One tone of a recipe, in seconds from the start of the cue (earcons.ts `Tone`).
    public struct Tone: Sendable {
        var at: Double
        var length: Double
        var frequency: Double
        var to: Double?
        var level: Double
        var wave: Wave
        var decay: Double?
        var attack: Double?
        var release: Double?
    }

    static let attack = 0.002
    static let release = 0.006

    public static func recipe(_ cue: Cue) -> [Tone] {
        switch cue {
        case .key:
            [
                Tone(at: 0, length: 0.006, frequency: 0, level: 0.55, wave: .noise, attack: 0.0005, release: 0.003),
                Tone(at: 0.004, length: 0.045, frequency: 2400, to: 1600, level: 0.35, wave: .sine, decay: 0.02),
            ]
        case .roger:
            [
                Tone(at: 0, length: 0.07, frequency: 1250, level: 0.45, wave: .sine),
                Tone(at: 0.075, length: 0.09, frequency: 1750, level: 0.45, wave: .sine),
                Tone(at: 0.17, length: 0.12, frequency: 0, level: 0.08, wave: .noise, decay: 0.05),
            ]
        case .busy:
            [
                Tone(at: 0, length: 0.09, frequency: 480, level: 0.5, wave: .triangle),
                Tone(at: 0.16, length: 0.09, frequency: 480, level: 0.5, wave: .triangle),
            ]
        case .join:
            [
                Tone(at: 0, length: 0.08, frequency: 660, level: 0.35, wave: .sine),
                Tone(at: 0.09, length: 0.12, frequency: 880, level: 0.35, wave: .sine, decay: 0.08),
            ]
        case .leave:
            [
                Tone(at: 0, length: 0.08, frequency: 880, level: 0.35, wave: .sine),
                Tone(at: 0.09, length: 0.12, frequency: 660, level: 0.35, wave: .sine, decay: 0.08),
            ]
        case .hand:
            [
                Tone(at: 0, length: 0.35, frequency: 1047, level: 0.3, wave: .sine, decay: 0.12),
                Tone(at: 0.08, length: 0.4, frequency: 1319, level: 0.3, wave: .sine, decay: 0.14),
            ]
        case .knock:
            [
                Tone(
                    at: 0, length: 0.06, frequency: 190, to: 150, level: 0.7, wave: .sine, decay: 0.018,
                    attack: 0.001),
                Tone(
                    at: 0.14, length: 0.06, frequency: 190, to: 150, level: 0.7, wave: .sine, decay: 0.018,
                    attack: 0.001),
            ]
        }
    }

    /// How long a cue lasts, in seconds.
    public static func seconds(_ cue: Cue) -> Double {
        recipe(cue).map { $0.at + $0.length }.max() ?? 0
    }

    /// A cue as mono samples at `sampleRate`, every one within ±`peak`, starting and
    /// ending at silence.
    public static func render(_ cue: Cue, sampleRate: Double = sampleRate) -> [Float] {
        var out = [Float](repeating: 0, count: Int((seconds(cue) * sampleRate).rounded(.up)) + 1)
        for (index, tone) in recipe(cue).enumerated() {
            add(tone, to: &out, sampleRate: sampleRate, seed: 0x484b + UInt32(index))
        }
        var loudest = 0.0
        for sample in out { loudest = max(loudest, abs(Double(sample))) }
        if loudest > peak {
            let scale = peak / loudest
            for at in out.indices { out[at] = Float(Double(out[at]) * scale) }
        }
        return out
    }

    private static func add(_ tone: Tone, to out: inout [Float], sampleRate: Double, seed: UInt32) {
        let start = Int((tone.at * sampleRate).rounded(.toNearestOrAwayFromZero))
        let count = Int((tone.length * sampleRate).rounded(.toNearestOrAwayFromZero))
        let attack = (tone.attack ?? Self.attack) * sampleRate
        let release = (tone.release ?? Self.release) * sampleRate
        var random = Noise(seed: seed)
        var phase = 0.0
        var n = 0
        while n < count && start + n < out.count {
            let t = Double(n) / sampleRate
            var envelope = tone.level
            if attack > 0 && Double(n) < attack { envelope *= Double(n) / attack }
            if release > 0 && Double(count - n) < release { envelope *= Double(count - n) / release }
            if let decay = tone.decay { envelope *= exp(-t / decay) }
            let value: Double
            if tone.wave == .noise {
                value = random.next()
            } else {
                let frequency =
                    tone.to.map { tone.frequency + (($0 - tone.frequency) * Double(n)) / Double(count) }
                    ?? tone.frequency
                phase += frequency / sampleRate
                phase -= phase.rounded(.down)
                value = tone.wave == .sine ? sin(2 * Double.pi * phase) : 1 - 4 * abs(phase - 0.5)
            }
            out[start + n] = Float(Double(out[start + n]) + envelope * value)
            n += 1
        }
    }

    /// mulberry32, as earcons.ts's `noise`: the same numbers from the same seed.
    struct Noise {
        var state: UInt32
        init(seed: UInt32) { state = seed }

        mutating func next() -> Double {
            state = state &+ 0x6d2b_79f5
            var t = state
            t = (t ^ (t >> 15)) &* (t | 1)
            t ^= t &+ ((t ^ (t >> 7)) &* (t | 61))
            return Double(t ^ (t >> 14)) / 4_294_967_296 * 2 - 1
        }
    }
}
