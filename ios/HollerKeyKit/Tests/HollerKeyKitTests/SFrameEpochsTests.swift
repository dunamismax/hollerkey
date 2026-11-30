import CryptoKit
import Foundation
import Testing

@testable import HollerKeyKit

/// Time moved by hand.
@MainActor
final class ManualTimers: EpochTimers {
    final class Pending: EpochTimer {
        let at: ContinuousClock.Instant
        let run: @MainActor () -> Void
        var cancelled = false
        init(at: ContinuousClock.Instant, run: @escaping @MainActor () -> Void) {
            self.at = at
            self.run = run
        }
        func cancel() { cancelled = true }
    }

    var clock: ContinuousClock.Instant = .now
    var pending: [Pending] = []

    func now() -> ContinuousClock.Instant { clock }

    func schedule(after delay: Duration, _ run: @escaping @MainActor () -> Void) -> EpochTimer {
        let one = Pending(at: clock + delay, run: run)
        pending.append(one)
        return one
    }

    func advance(_ by: Duration) {
        clock += by
        while let due = pending.filter({ !$0.cancelled && $0.at <= clock }).min(by: { $0.at < $1.at }) {
            pending.removeAll { $0 === due }
            due.run()
        }
    }
}

/// `SFrameEpochs` (P5.2), as group-keys.spec.ts holds the page's `EpochKeys`: a new
/// epoch is sent under at once and the one before stays open 2 s; the group's leaves
/// are checked against the room's members and a stranger holds everything the app
/// sends; someone who just left has 3 s before they count as one.
@MainActor
struct SFrameEpochsTests {
    let alice = LeafIdentity(publicRef: "alice-ref", member: 1)
    let bob = LeafIdentity(publicRef: "bob-ref", member: 2)
    let carol = LeafIdentity(publicRef: "carol-ref", member: 3)

    func bytes(_ epoch: UInt64) -> [UInt8] { (0..<16).map { UInt8(truncatingIfNeeded: Int(epoch) * 16 + $0) } }

    @discardableResult
    func advance(_ epochs: SFrameEpochs, _ epoch: UInt64, leaf: Int, roster: [GroupLeaf]) throws -> SFrameEpochs.Epoch {
        var key = bytes(epoch)
        let taken = try epochs.advance(epoch: epoch, baseKey: &key, leaf: leaf, roster: roster)
        #expect(key.allSatisfy { $0 == 0 })
        return taken
    }

    /// A speaker in another epoch, sealing as `leaf`.
    func speaker(_ epoch: UInt64, leaf: Int) throws -> SFrameKeyStore {
        let store = SFrameKeyStore()
        try store.add(epoch: epoch, baseKey: SymmetricKey(data: bytes(epoch)))
        try store.send(as: leaf, epoch: epoch)
        return store
    }

    @Test func nothingIsSentBeforeTheFirstCheck() throws {
        let store = SFrameKeyStore()
        _ = SFrameEpochs(store: store, timers: ManualTimers())
        #expect(store.held)
    }

    @Test func aNewEpochIsSentUnderAtOnceAndTheOneBeforeOpensForTwoSeconds() throws {
        let timers = ManualTimers()
        let store = SFrameKeyStore()
        let epochs = SFrameEpochs(store: store, timers: timers)
        let roster = [GroupLeaf(leaf: 0, identity: alice), GroupLeaf(leaf: 1, identity: bob)]
        epochs.members([alice, bob])
        let first = try advance(epochs, 1, leaf: 0, roster: roster)
        #expect(first.check.ok)
        #expect(!store.held)
        #expect(store.sending! == (sender: 0, epoch: 1))
        let late = try speaker(1, leaf: 1).seal([5])!
        try advance(epochs, 2, leaf: 0, roster: roster)
        #expect(store.sending! == (sender: 0, epoch: 2))
        #expect(SFrame.decodeHeader(store.seal([1])!)!.kid == SFrame.kid(sender: 0, epoch: 2))
        timers.advance(.milliseconds(1999))
        #expect(store.open(late, from: 1) == .opened(data: [5], sender: 1, epoch: 1))
        timers.advance(.milliseconds(1))
        #expect(store.epochs == [2])
        #expect(store.open(try speaker(1, leaf: 1).seal([5])!, from: 1) == .refused(.staleEpoch))
        // Asked again for the same epoch: nothing changes, and the bytes are still zeroed.
        #expect(try advance(epochs, 2, leaf: 0, roster: roster) == epochs.latest)
    }

    @Test func aStrangerHoldsEverythingTheAppSends() throws {
        let store = SFrameKeyStore()
        let epochs = SFrameEpochs(store: store, timers: ManualTimers())
        epochs.members([alice, bob])
        let taken = try advance(
            epochs, 1, leaf: 0,
            roster: [GroupLeaf(leaf: 0, identity: alice), GroupLeaf(leaf: 1, identity: carol), GroupLeaf(leaf: 2, identity: nil)])
        #expect(taken.check.strangers.map(\.leaf) == [1, 2])
        #expect(store.held)
        #expect(store.seal([1]) == nil)
        // The stranger was in fact admitted; the nameless leaf goes in the next epoch.
        epochs.members([alice, bob, carol])
        #expect(store.held)
        try advance(epochs, 2, leaf: 0, roster: [GroupLeaf(leaf: 0, identity: alice), GroupLeaf(leaf: 1, identity: carol)])
        #expect(!store.held)
        #expect(store.seal([1]) != nil)
    }

    /// Without the room's members first, the app's own new leaf is a stranger
    /// (AGENTS.md, "Stranger hold order").
    @Test func membersBeforeTheEpoch() throws {
        let store = SFrameKeyStore()
        let epochs = SFrameEpochs(store: store, timers: ManualTimers())
        let taken = try advance(epochs, 1, leaf: 0, roster: [GroupLeaf(leaf: 0, identity: alice)])
        #expect(!taken.check.ok)
        #expect(store.held)
        #expect(epochs.members([alice]).ok)
        #expect(!store.held)
    }

    @Test func someoneWhoLeftHasThreeSeconds() throws {
        let timers = ManualTimers()
        let store = SFrameKeyStore()
        let epochs = SFrameEpochs(store: store, timers: timers)
        var told: [GroupCheck] = []
        epochs.onCheck = { told.append($0) }
        let roster = [GroupLeaf(leaf: 0, identity: alice), GroupLeaf(leaf: 1, identity: bob)]
        epochs.members([alice, bob])
        try advance(epochs, 1, leaf: 0, roster: roster)
        #expect(epochs.members([alice]).ok)
        timers.advance(.milliseconds(2999))
        #expect(!store.held)
        #expect(told.isEmpty)
        timers.advance(.milliseconds(1))
        #expect(store.held)
        #expect(told.map(\.strangers) == [[GroupLeaf(leaf: 1, identity: bob)]])
        // Their removal's epoch arrives: sending resumes.
        try advance(epochs, 2, leaf: 0, roster: [GroupLeaf(leaf: 0, identity: alice)])
        #expect(!store.held)
    }

    @Test func closingHoldsAndStopsTheTimers() throws {
        let timers = ManualTimers()
        let store = SFrameKeyStore()
        let epochs = SFrameEpochs(store: store, timers: timers)
        epochs.members([alice])
        try advance(epochs, 1, leaf: 0, roster: [GroupLeaf(leaf: 0, identity: alice)])
        try advance(epochs, 2, leaf: 0, roster: [GroupLeaf(leaf: 0, identity: alice)])
        epochs.close()
        #expect(store.held)
        timers.advance(.seconds(10))
        #expect(store.epochs == [1, 2])
    }
}
