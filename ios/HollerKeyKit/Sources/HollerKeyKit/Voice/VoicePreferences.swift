import Foundation
import Observation

/// The Opus presets a person may choose (D-4, docs/voice.md), as the page's settings.ts
/// has them: every one mono, 20 ms frames, in-band FEC and DTX.
public enum VoicePreset: String, CaseIterable, Sendable, Codable {
    case low, standard, studio

    /// The average bitrate the preset asks the encoder for, in bits a second: a
    /// Walkie-Talkie channel's standard takes less than a call's (settings.ts `bitrateOf`).
    public func bitrate(walkie: Bool) -> Int {
        switch self {
        case .low: 24_000
        case .standard: walkie ? 48_000 : 64_000
        case .studio: 96_000
        }
    }

    public var name: String {
        switch self {
        case .low: "Low data"
        case .standard: "Standard"
        case .studio: "Studio"
        }
    }
}

/// What a person chose about voice on this device (P5.3): the Opus preset, the volume they
/// gave each person, from 0 to 200%, and whom they muted here (P4.3b), by that person's
/// public reference, as the page keeps them (settings.ts `volumes`, `mutes`). Kept in the
/// app's own `UserDefaults`; never uploaded.
@MainActor
@Observable
public final class VoicePreferences {
    /// The most people whose volumes are kept, the latest set kept longest.
    public static let most = 200
    static let key = "hollerkey.voicePreferences"

    private struct Stored: Codable {
        var preset: String?
        var volumes: [Volume]?
        /// Whom this person muted here; absent in what earlier builds kept.
        var mutes: [String]?
    }

    private struct Volume: Codable {
        let ref: String
        let volume: Double
    }

    public var preset: VoicePreset {
        didSet { save() }
    }

    /// Volumes in the order they were last set, the oldest first.
    private var order: [String] = []
    private var volumes: [String: Double] = [:]
    /// Muted here, the oldest first.
    private var mutes: [String] = []
    @ObservationIgnored private let defaults: UserDefaults?

    public init(defaults: UserDefaults? = nil) {
        self.defaults = defaults
        preset = .standard
        guard let data = defaults?.data(forKey: Self.key),
            let stored = try? JSONDecoder().decode(Stored.self, from: data)
        else { return }
        preset = stored.preset.flatMap(VoicePreset.init(rawValue:)) ?? .standard
        for one in stored.volumes ?? [] where Self.isRef(one.ref) {
            setVolume(one.volume, for: one.ref, saving: false)
        }
        for ref in stored.mutes ?? [] where Self.isRef(ref) { setMuted(true, for: ref, saving: false) }
    }

    /// From 0 to 2, to the hundredth; anything else is 1 (settings.ts `clampVolume`).
    public static func clamp(_ volume: Double) -> Double {
        guard volume.isFinite else { return 1 }
        return min(2, max(0, (volume * 100).rounded() / 100))
    }

    static func isRef(_ ref: String) -> Bool { !ref.isEmpty && ref.count <= 64 }

    public func volume(for ref: String) -> Double { volumes[ref] ?? 1 }

    public func setVolume(_ volume: Double, for ref: String) {
        setVolume(volume, for: ref, saving: true)
    }

    /// Whether this person muted them here: their audio plays at nothing on this device
    /// alone, and their volume is kept for when they are unmuted.
    public func isMuted(_ ref: String) -> Bool { mutes.contains(ref) }

    public func setMuted(_ muted: Bool, for ref: String) {
        setMuted(muted, for: ref, saving: true)
    }

    /// What their audio is played at: their volume, or nothing while muted here.
    public func gain(for ref: String) -> Double { isMuted(ref) ? 0 : volume(for: ref) }

    private func setMuted(_ muted: Bool, for ref: String, saving: Bool) {
        guard Self.isRef(ref) else { return }
        mutes.removeAll { $0 == ref }
        if muted { mutes.append(ref) }
        if mutes.count > Self.most { mutes.removeFirst(mutes.count - Self.most) }
        if saving { save() }
    }

    private func setVolume(_ volume: Double, for ref: String, saving: Bool) {
        guard Self.isRef(ref) else { return }
        order.removeAll { $0 == ref }
        order.append(ref)
        volumes[ref] = Self.clamp(volume)
        if order.count > Self.most {
            for gone in order.prefix(order.count - Self.most) { volumes[gone] = nil }
            order.removeFirst(order.count - Self.most)
        }
        if saving { save() }
    }

    private func save() {
        guard let defaults else { return }
        let stored = Stored(
            preset: preset.rawValue, volumes: order.map { Volume(ref: $0, volume: volumes[$0] ?? 1) },
            mutes: mutes)
        defaults.set(try? JSONEncoder().encode(stored), forKey: Self.key)
    }
}
