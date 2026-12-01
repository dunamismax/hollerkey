import CoreHaptics
import HollerKeyKit
import UIKit

/// The room screen's Core Haptics (P4.3a): a distinct feel for keying up, letting go, a
/// refused or lost floor, and someone else coming on the air. The engine plays haptics
/// only, so it never touches the audio session, which has one owner (AGENTS.md section 8);
/// on a device without haptics (the Simulator, an iPad) nothing is played. Each pattern is
/// made once, on first use, and the engine is started again after the system stops it.
@MainActor
final class Haptics {
    private var engine: CHHapticEngine?
    private var patterns: [Feel: CHHapticPattern] = [:]
    private var failed = false
    /// What was played, for a debug build's checks (`HOLLERKEY_FEEL_LOG`).
    private(set) var played: [Feel] = []

    static let shared = Haptics()

    func play(_ feel: Feel) {
        #if DEBUG
            played.append(feel)
        #endif
        guard !failed, CHHapticEngine.capabilitiesForHardware().supportsHaptics else { return }
        do {
            let engine = try running()
            let pattern = try patterns[feel] ?? Self.pattern(feel)
            patterns[feel] = pattern
            try engine.makePlayer(with: pattern).start(atTime: CHHapticTimeImmediate)
        } catch {
            // Haptics are a nicety: one that cannot play stays quiet, said once in the log.
            failed = true
            print("haptics: off (\((error as NSError).domain) \((error as NSError).code))")
        }
    }

    private func running() throws -> CHHapticEngine {
        if let engine { return engine }
        let engine = try CHHapticEngine()
        engine.playsHapticsOnly = true
        engine.isAutoShutdownEnabled = true
        engine.resetHandler = { [weak engine] in try? engine?.start() }
        try engine.start()
        self.engine = engine
        return engine
    }

    /// One sharp tap on key-down; a softer double on key-up; three quick buzzes for busy; a
    /// light rising pulse when someone else comes on the air.
    static func pattern(_ feel: Feel) throws -> CHHapticPattern {
        func tap(_ at: TimeInterval, _ intensity: Float, _ sharpness: Float) -> CHHapticEvent {
            CHHapticEvent(
                eventType: .hapticTransient,
                parameters: [
                    CHHapticEventParameter(parameterID: .hapticIntensity, value: intensity),
                    CHHapticEventParameter(parameterID: .hapticSharpness, value: sharpness),
                ], relativeTime: at)
        }
        let events: [CHHapticEvent]
        switch feel {
        case .keyDown:
            events = [tap(0, 1, 0.9)]
        case .keyUp:
            events = [tap(0, 0.6, 0.4), tap(0.08, 0.4, 0.3)]
        case .busy:
            events = [tap(0, 0.9, 0.2), tap(0.12, 0.9, 0.2), tap(0.24, 0.9, 0.2)]
        case .receiveStart:
            events = [
                CHHapticEvent(
                    eventType: .hapticContinuous,
                    parameters: [
                        CHHapticEventParameter(parameterID: .hapticIntensity, value: 0.35),
                        CHHapticEventParameter(parameterID: .hapticSharpness, value: 0.5),
                    ], relativeTime: 0, duration: 0.12)
            ]
        }
        return try CHHapticPattern(events: events, parameters: [])
    }
}
