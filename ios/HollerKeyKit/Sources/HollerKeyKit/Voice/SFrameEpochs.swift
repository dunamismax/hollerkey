import Foundation

/// Who a leaf of the room's MLS group says it is: a guest's public reference and
/// their member number in the room (`Identity` in group.ts; `VoiceIdentity` in
/// HollerKeyMLS, which the app maps into this).
public struct LeafIdentity: Hashable, Sendable {
    public var publicRef: String
    public var member: Int

    public init(publicRef: String, member: Int) {
        self.publicRef = publicRef
        self.member = member
    }
}

/// One leaf of the group: its index, and who it says it is, if it says.
public struct GroupLeaf: Equatable, Sendable {
    public var leaf: Int
    public var identity: LeafIdentity?

    public init(leaf: Int, identity: LeafIdentity?) {
        self.leaf = leaf
        self.identity = identity
    }
}

/// The group's leaves against the room's members, as the room server reports them
/// (`Members` in group-keys.ts). A leaf is a stranger when it does not say who it
/// is, or says it is someone who is not a member and has not just left.
public struct GroupCheck: Equatable, Sendable {
    public var ok: Bool { strangers.isEmpty }
    public var strangers: [GroupLeaf]

    public static func of(roster: [GroupLeaf], members: [LeafIdentity], leaving: [LeafIdentity] = []) -> GroupCheck {
        GroupCheck(strangers: roster.filter { leaf in
            guard let identity = leaf.identity else { return true }
            return !members.contains(identity) && !leaving.contains(identity)
        })
    }
}

/// The clock and timers `SFrameEpochs` runs on, so a test can move time by hand.
@MainActor
public protocol EpochTimers: AnyObject {
    func now() -> ContinuousClock.Instant
    /// Run `run` after `delay`, unless the returned token is cancelled first.
    func schedule(after delay: Duration, _ run: @escaping @MainActor () -> Void) -> EpochTimer
}

/// A scheduled run, cancellable.
@MainActor
public protocol EpochTimer: AnyObject {
    func cancel()
}

/// Real time, on the main actor.
@MainActor
public final class SystemEpochTimers: EpochTimers {
    final class Scheduled: EpochTimer {
        var task: Task<Void, Never>?
        func cancel() { task?.cancel() }
    }

    public init() {}

    public func now() -> ContinuousClock.Instant { .now }

    public func schedule(after delay: Duration, _ run: @escaping @MainActor () -> Void) -> EpochTimer {
        let scheduled = Scheduled()
        scheduled.task = Task { @MainActor in
            try? await Task.sleep(for: delay)
            if !Task.isCancelled { run() }
        }
        return scheduled
    }
}

/// From the room's MLS group to the keys its audio is sealed under, ported from the
/// page's `EpochKeys` (group-keys.ts): each epoch's SFrame base key into the key
/// store, sending under it at once, the epoch before kept open for `grace` for
/// frames still on their way, and the group's leaves checked against the room's
/// members, holding everything the app sends while the group holds a stranger.
///
/// Give it the room's members (`members(_:)`) before advancing to an epoch, or the
/// app counts its own new leaf as a stranger (AGENTS.md, "Stranger hold order").
/// The safety code is the caller's, from the same epoch's authenticator.
@MainActor
public final class SFrameEpochs {
    /// How long the epoch before stays open (`GRACE_MS`).
    public static let grace: Duration = .milliseconds(2000)
    /// How long someone who has just left the room may stay in the group before they
    /// count as a stranger (`DEPARTURE_GRACE_MS`). Someone never admitted is one at once.
    public static let departureGrace: Duration = .milliseconds(3000)

    public struct Epoch: Equatable, Sendable {
        public var epoch: UInt64
        /// The app's leaf: the sender in its frames' key ids.
        public var leaf: Int
        public var check: GroupCheck
    }

    let store: SFrameKeyStore
    let timers: EpochTimers
    let grace: Duration
    var members: [LeafIdentity] = []
    var leaving: [(identity: LeafIdentity, until: ContinuousClock.Instant, timer: EpochTimer)] = []
    var roster: [GroupLeaf] = []
    var current: UInt64?
    public private(set) var latest: Epoch?
    var retiring: [UInt64: EpochTimer] = [:]

    /// Told when the check of leaves against members changes by itself: the grace of
    /// someone who left ran out and they are in the group still. The hold is already
    /// in place when this is called; the screen shows the stranger alert.
    public var onCheck: ((GroupCheck) -> Void)?

    public init(store: SFrameKeyStore, timers: EpochTimers? = nil, grace: Duration = SFrameEpochs.grace) {
        self.store = store
        self.timers = timers ?? SystemEpochTimers()
        self.grace = grace
        // Nothing is sent before the first epoch's members have been checked.
        store.hold(true)
    }

    /// The group reached a new epoch, or the app has just joined: take its key, check
    /// who is in it, and send under it. `baseKey` is zeroed here.
    @discardableResult
    public func advance(epoch: UInt64, baseKey: inout [UInt8], leaf: Int, roster: [GroupLeaf]) throws(SFrameKeyError)
        -> Epoch
    {
        // Asked twice for one epoch: the second asking changes nothing.
        if let latest, latest.epoch == epoch {
            for n in baseKey.indices { baseKey[n] = 0 }
            return latest
        }
        try store.add(epoch: epoch, baseKeyBytes: &baseKey)
        self.roster = roster
        let check = self.check()
        // Held before the app sends under the new epoch, never after.
        store.hold(!check.ok)
        try store.send(as: leaf, epoch: epoch)
        let before = current
        current = epoch
        if let before, before != epoch {
            retiring[before] = timers.schedule(after: grace) { [weak self] in
                self?.retiring[before] = nil
                self?.store.retire(epoch: before)
            }
        }
        let taken = Epoch(epoch: epoch, leaf: leaf, check: check)
        latest = taken
        return taken
    }

    func check() -> GroupCheck {
        let now = timers.now()
        return GroupCheck.of(
            roster: roster, members: members, leaving: leaving.filter { $0.until > now }.map(\.identity))
    }

    /// Look again, and hold or release sending by what is found.
    @discardableResult
    func recheck() -> GroupCheck {
        let check = self.check()
        if current != nil { store.hold(!check.ok) }
        latest?.check = check
        return check
    }

    /// The room's members changed: someone was admitted, left or was kicked. The app
    /// stops sending the moment its group holds someone never admitted and, once
    /// their grace has run out, someone who left and is in the group still. It starts
    /// again when the group matches the members.
    @discardableResult
    public func members(_ now: [LeafIdentity]) -> GroupCheck {
        let at = timers.now()
        for identity in members where !now.contains(identity) && !leaving.contains(where: { $0.identity == identity }) {
            var timer: EpochTimer?
            timer = timers.schedule(after: Self.departureGrace) { [weak self] in
                guard let self else { return }
                self.leaving.removeAll { $0.timer === timer }
                let before = self.latest?.check.ok
                let check = self.recheck()
                if check.ok != before { self.onCheck?(check) }
            }
            leaving.append((identity, at + Self.departureGrace, timer!))
        }
        members = now
        return recheck()
    }

    /// The app left voice, or was removed from the group: send nothing more.
    public func close() {
        store.hold(true)
        for timer in retiring.values { timer.cancel() }
        retiring = [:]
        for one in leaving { one.timer.cancel() }
        leaving = []
    }
}
