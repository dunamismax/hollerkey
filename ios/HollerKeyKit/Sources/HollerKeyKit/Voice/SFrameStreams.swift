import Foundation
import Synchronization

/// What one stream's frames came to, counted as the page's worker counts them
/// (`Tally` in sframe-transform.ts), for the diagnostics log and the checks.
public struct SFrameTally: Equatable, Sendable {
    /// Frames sealed or opened and passed on, and the bytes they held before that.
    public var frames = 0
    public var bytes = 0
    /// Frames dropped on the way out for want of a key to send under, or while held.
    public var unsent = 0
    public var refused: [SFrameRefusal: Int] = Dictionary(
        uniqueKeysWithValues: SFrameRefusal.allCases.map { ($0, 0) })
    /// Frames opened only after waiting for their epoch's key to arrive.
    public var waited = 0
    /// Frames that arrived with no bytes at all, dropped unread (a peer's padding probes).
    public var empty = 0

    public init() {}
}

/// Seals each frame the app's microphone encodes. Without a key to send under the
/// frame is dropped and counted: no frame leaves the app unencrypted.
public final class SFrameSender: Sendable {
    let store: SFrameKeyStore
    let counts = Mutex(SFrameTally())

    public init(store: SFrameKeyStore) { self.store = store }

    public var tally: SFrameTally { counts.withLock { $0 } }

    /// The frame sealed, or nil: drop it.
    public func seal(_ frame: [UInt8]) -> [UInt8]? {
        let sealed = store.seal(frame)
        counts.withLock { t in
            if sealed == nil {
                t.unsent += 1
            } else {
                t.frames += 1
                t.bytes += frame.count
            }
        }
        return sealed
    }
}

/// Opens each frame one remote member's stream is handed. A frame that does not
/// open is dropped and never reaches the decoder, which conceals it as it would a
/// lost packet.
///
/// A frame under a key id the app does not hold waits up to `keyWait` for the next
/// epoch and is then tried once more: when someone joins or leaves, every member
/// moves to the new epoch within a few milliseconds of the others but not at the
/// same instant, and a speaker who got there first is, for that moment, ahead of
/// its listeners. A stream waits once for each epoch the app is given: frames
/// nobody will ever send a key for are not waited on twice.
public final class SFrameReceiver: Sendable {
    /// How long a frame waits for its epoch's key (`KEY_WAIT_MS` in sframe-transform.ts).
    public static let keyWait: Duration = .milliseconds(250)

    let store: SFrameKeyStore
    /// The leaf this stream belongs to, when the app knows it.
    public let from: Int?
    let keyWait: Duration
    struct State {
        var tally = SFrameTally()
        /// The count of epochs at which this stream last waited, or tried again, in vain.
        var gaveUpAt = -1
    }
    let state = Mutex(State())

    public init(store: SFrameKeyStore, from: Int?, keyWait: Duration = SFrameReceiver.keyWait) {
        self.store = store
        self.from = from
        self.keyWait = keyWait
    }

    public var tally: SFrameTally { state.withLock { $0.tally } }

    /// The frame opened without waiting, or nil: drop it. For a transport whose
    /// decryptor cannot wait; a frame from an epoch not yet held is refused at once.
    public func openNow(_ frame: [UInt8]) -> [UInt8]? {
        if frame.isEmpty {
            state.withLock { $0.tally.empty += 1 }
            return nil
        }
        return count(store.open(frame, from: from), waited: false)
    }

    /// The frame opened, waiting for its epoch's key where that may help, or nil: drop it.
    public func open(_ frame: [UInt8]) async -> [UInt8]? {
        if frame.isEmpty {
            state.withLock { $0.tally.empty += 1 }
            return nil
        }
        let added = store.added
        var opened = store.open(frame, from: from)
        var waited = false
        if case .refused(.unknownKey) = opened, state.withLock({ $0.gaveUpAt != added }) {
            if await store.nextAdded(after: added, timeout: keyWait) {
                opened = store.open(frame, from: from)
            }
            if case .opened = opened {
                waited = true
            } else {
                let now = store.added
                state.withLock { $0.gaveUpAt = now }
            }
        }
        return count(opened, waited: waited)
    }

    func count(_ opened: SFrameOpened, waited: Bool) -> [UInt8]? {
        state.withLock { s in
            switch opened {
            case .refused(let why):
                s.tally.refused[why, default: 0] += 1
                return nil
            case .opened(let data, _, _):
                s.tally.frames += 1
                s.tally.bytes += data.count
                if waited { s.tally.waited += 1 }
                return data
            }
        }
    }
}
