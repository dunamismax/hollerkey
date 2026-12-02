import Foundation
import Observation

/// One thing that happened to the app's voice, for the device's own diagnostics log
/// (P5.3). Every note is made from a fixed vocabulary: a mode, a close code, a route's
/// kind, one of the app's own sentences. None carries a room's id, an invite, a callsign,
/// a member's reference or a key, so the log can be read out or pasted anywhere (`D-3`).
public enum VoiceNote: Sendable, Equatable, Codable {
    /// The audio session was set: `ambient`, `voice` or `listening`.
    case session(String)
    case interruptionBegan
    case interruptionEnded(shouldResume: Bool)
    case interruptionTooLong
    case mediaServicesReset
    /// The audio's route changed, for a reason, to an output of a kind (Speaker,
    /// Receiver, BluetoothHFP, Headphones…).
    case route(reason: String, output: String)
    case routeLost
    case joining(microphone: Bool)
    case joined
    /// The voice service's connection closed with this code.
    case closed(Int)
    /// Joining again after a loss, the nth time.
    case rejoining(Int)
    case networkChanged
    case backgrounded
    case left
    /// What the person was told, one of the app's own sentences.
    case failure(String)
    /// CallKit lifecycle and actions (P5.4).
    case callKitStarted
    case callKitActivated
    case callKitDeactivated
    case callKitEnded
    case callKitMuted(Bool)
    case callKitHeld(Bool)
    /// Wired / AirPods headset button or Action Button action (P5.4).
    case headsetAction(String)
    /// Microphone low-power standby (muted) vs live (P5.4).
    case inputMuted(Bool)

    public var words: String {
        switch self {
        case let .session(mode): "audio session: \(mode)"
        case .interruptionBegan: "interruption began"
        case let .interruptionEnded(resume): "interruption ended" + (resume ? ", may resume" : ", no resume")
        case .interruptionTooLong: "interruption outlasted the hold: leaving voice"
        case .mediaServicesReset: "media services reset: engine rebuilt"
        case let .route(reason, output): "route: \(reason) → \(output)"
        case .routeLost: "route lost: the output went away"
        case let .joining(microphone): microphone ? "joining with the microphone" : "joining listening only"
        case .joined: "in voice"
        case let .closed(code): "voice service closed: \(code)"
        case let .rejoining(n): "joining again (try \(n))"
        case .networkChanged: "network changed"
        case .backgrounded: "app went to the background: staying in voice"
        case .left: "left voice"
        case let .failure(text): "said: \(text)"
        case .callKitStarted: "CallKit: call started"
        case .callKitActivated: "CallKit: audio session activated"
        case .callKitDeactivated: "CallKit: audio session deactivated"
        case .callKitEnded: "CallKit: call ended"
        case let .callKitMuted(muted): muted ? "CallKit: muted" : "CallKit: unmuted"
        case let .callKitHeld(held): held ? "CallKit: on hold" : "CallKit: resumed from hold"
        case let .headsetAction(action): "headset: \(action)"
        case let .inputMuted(muted): muted ? "microphone: standby" : "microphone: live"
        }
    }
}

/// Where the diary keeps its notes between launches: the app's own `UserDefaults`, in
/// tests one of their own. Never uploaded.
public protocol DiaryStore: AnyObject {
    func load() -> [VoiceDiary.Entry]
    func save(_ entries: [VoiceDiary.Entry])
}

public final class DefaultsDiaryStore: DiaryStore {
    static let key = "hollerkey.voiceDiary"
    let defaults: UserDefaults

    public init(defaults: UserDefaults = .standard) { self.defaults = defaults }

    public func load() -> [VoiceDiary.Entry] {
        guard let data = defaults.data(forKey: Self.key) else { return [] }
        return (try? JSONDecoder().decode([VoiceDiary.Entry].self, from: data)) ?? []
    }

    public func save(_ entries: [VoiceDiary.Entry]) {
        defaults.set(try? JSONEncoder().encode(entries), forKey: Self.key)
    }
}

/// The device's own voice diagnostics log (P5.3): what the audio session, the route and
/// the voice service did, with times, kept on this device alone and shown in Settings with
/// Copy. HollerKey keeps no access log and its voice service's log names nobody (`D-3`), so
/// a failure only a real iPhone shows is read from here, by the person who saw it.
@MainActor
@Observable
public final class VoiceDiary {
    public struct Entry: Sendable, Equatable, Codable {
        public let time: Date
        public let note: VoiceNote
    }

    /// The most notes kept; the oldest go first.
    public static let most = 300

    public private(set) var entries: [Entry]
    @ObservationIgnored private let store: (any DiaryStore)?
    @ObservationIgnored private let now: () -> Date

    public init(store: (any DiaryStore)? = nil, now: @escaping () -> Date = Date.init) {
        self.store = store
        self.now = now
        entries = Array((store?.load() ?? []).suffix(Self.most))
    }

    public func note(_ note: VoiceNote) {
        entries.append(Entry(time: now(), note: note))
        if entries.count > Self.most { entries.removeFirst(entries.count - Self.most) }
        store?.save(entries)
    }

    public func clear() {
        entries = []
        store?.save([])
    }

    /// The log as text to copy: one line a note, the time in UTC to the millisecond.
    public var text: String {
        let format = Date.ISO8601FormatStyle(includingFractionalSeconds: true)
        return entries.map { "\($0.time.formatted(format)) \($0.note.words)" }.joined(separator: "\n")
    }
}
