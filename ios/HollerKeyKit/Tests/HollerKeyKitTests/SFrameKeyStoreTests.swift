import CryptoKit
import Foundation
import Testing

@testable import HollerKeyKit

/// `SFrameKeyStore`, `SFrameSender` and `SFrameReceiver` (P5.2): what the store
/// promises beyond the fixture's script. Counters claimed at once never repeat; the
/// window is 128 counters and marks a counter only once its frame authenticates; no
/// frame leaves without a key or while held; a receiver waits 250 ms for a key once
/// an epoch; and a base key's bytes are zeroed.
struct SFrameKeyStoreTests {
    let key = SymmetricKey(size: .bits128)

    func pair(sender: Int = 3, epoch: UInt64 = 5) throws -> (SFrameKeyStore, SFrameKeyStore) {
        let speaker = SFrameKeyStore()
        let listener = SFrameKeyStore()
        try speaker.add(epoch: epoch, baseKey: key)
        try listener.add(epoch: epoch, baseKey: key)
        try speaker.send(as: sender, epoch: epoch)
        return (speaker, listener)
    }

    @Test func countersClaimedAtOnceNeverRepeat() async throws {
        let (speaker, _) = try pair()
        let counters = await withTaskGroup(of: [UInt64].self) { group in
            for _ in 0..<8 {
                group.addTask {
                    (0..<500).map { _ in SFrame.decodeHeader(speaker.seal([1, 2, 3])!)!.ctr }
                }
            }
            return await group.reduce(into: []) { $0 += $1 }
        }
        #expect(counters.count == 4000)
        #expect(Set(counters).count == 4000)
        #expect(Set(counters) == Set(0..<4000))
    }

    @Test func theWindowIs128CountersAndOnlyAMembersFrameMovesIt() throws {
        let (speaker, listener) = try pair()
        let frames = (0..<300).map { _ in speaker.seal([9])! }
        #expect(listener.open(frames[200], from: 3) != .refused(.replayed))
        #expect(listener.open(frames[73], from: 3) == .opened(data: [9], sender: 3, epoch: 5))  // 127 behind
        #expect(listener.open(frames[72], from: 3) == .refused(.replayed))  // 128 behind
        #expect(listener.open(frames[73], from: 3) == .refused(.replayed))
        #expect(listener.open(frames[136], from: 3) == .opened(data: [9], sender: 3, epoch: 5))
        #expect(listener.open(frames[136], from: 3) == .refused(.replayed))
        // A forged frame with a far counter does not move the window.
        var forged = frames[299]
        forged[forged.count - 1] ^= 1
        #expect(listener.open(forged, from: 3) == .refused(.tampered))
        #expect(listener.open(frames[199], from: 3) == .opened(data: [9], sender: 3, epoch: 5))
        // Every counter of the window, each once, out of order.
        for n in (201...299).reversed() { #expect(listener.open(frames[n], from: 3) != .refused(.replayed)) }
        for n in 201...299 { #expect(listener.open(frames[n], from: 3) == .refused(.replayed)) }
        // 64 apart, across the window's two words.
        for n in [234, 235, 236, 171] {
            #expect(listener.open(frames[n], from: 3) == .refused(.replayed), "counter \(n)")
        }
        #expect(listener.open(frames[172], from: 3) == .opened(data: [9], sender: 3, epoch: 5))  // 127 behind, unseen
        #expect(listener.open(frames[172], from: 3) == .refused(.replayed))
    }

    @Test func nothingLeavesWithoutAKeyOrWhileHeld() throws {
        let store = SFrameKeyStore()
        let sender = SFrameSender(store: store)
        #expect(sender.seal([1]) == nil)
        try store.add(epoch: 1, baseKey: key)
        #expect(sender.seal([1]) == nil)
        try store.send(as: 2, epoch: 1)
        #expect(sender.seal([1]) != nil)
        store.hold(true)
        #expect(sender.seal([1]) == nil)
        store.hold(false)
        let resumed = try #require(sender.seal([1, 2]))
        #expect(SFrame.decodeHeader(resumed)!.ctr == 1)
        store.retire(epoch: 1)
        #expect(sender.seal([1]) == nil)
        #expect(sender.tally.frames == 2)
        #expect(sender.tally.bytes == 3)
        #expect(sender.tally.unsent == 4)
    }

    @Test func epochsComeInOrderAndACounterNeverRestarts() throws {
        let store = SFrameKeyStore()
        try store.add(epoch: 4, baseKey: key)
        #expect(throws: SFrameKeyError.notNewer(epoch: 4)) { try store.add(epoch: 4, baseKey: key) }
        #expect(throws: SFrameKeyError.notNewer(epoch: 3)) { try store.add(epoch: 3, baseKey: key) }
        #expect(throws: SFrameKeyError.noKey(epoch: 5)) { try store.send(as: 2, epoch: 5) }
        try store.send(as: 1, epoch: 4)
        try store.send(as: 1, epoch: 4)  // asked again: nothing changes
        _ = store.seal([1])
        try store.add(epoch: 5, baseKey: key)
        // A leaf this store has opened frames from in epoch 5 is someone else's.
        let other = SFrameKeyStore()
        try other.add(epoch: 5, baseKey: key)
        try other.send(as: 7, epoch: 5)
        #expect(store.open(other.seal([1])!) == .opened(data: [1], sender: 7, epoch: 5))
        #expect(throws: SFrameKeyError.someoneElse(sender: 7)) { try store.send(as: 7, epoch: 5) }
        try store.send(as: 1, epoch: 5)
        #expect(SFrame.decodeHeader(store.seal([1])!)!.ctr == 0)
        #expect(store.epochs == [4, 5])
        try store.add(epoch: 20, baseKey: key)  // takes epoch 4's slot
        #expect(store.epochs == [5, 20])
        #expect(throws: SFrameKeyError.alreadySent(epoch: 5)) { try store.send(as: 2, epoch: 5) }
    }

    @Test func aBaseKeysBytesAreZeroed() throws {
        let store = SFrameKeyStore()
        var bytes = [UInt8](repeating: 0xab, count: 16)
        try store.add(epoch: 1, baseKeyBytes: &bytes)
        #expect(bytes == [UInt8](repeating: 0, count: 16))
        var short = [UInt8](repeating: 0xab, count: 15)
        #expect(throws: SFrameKeyError.badKey) { try store.add(epoch: 2, baseKeyBytes: &short) }
        #expect(short == [UInt8](repeating: 0, count: 15))
    }

    /// A frame from an epoch the listener has not been given waits for its key, and
    /// opens when the key comes within 250 ms.
    @Test func aFrameWaitsForItsKey() async throws {
        let speaker = SFrameKeyStore()
        try speaker.add(epoch: 6, baseKey: key)
        try speaker.send(as: 3, epoch: 6)
        let listener = SFrameKeyStore()
        try listener.add(epoch: 5, baseKey: SymmetricKey(size: .bits128))
        let receiver = SFrameReceiver(store: listener, from: 3)
        let frame = speaker.seal([4, 2])!
        async let opened = receiver.open(frame)
        try await Task.sleep(for: .milliseconds(40))
        try listener.add(epoch: 6, baseKey: key)
        #expect(await opened == [4, 2])
        #expect(receiver.tally.waited == 1)
        #expect(receiver.tally.frames == 1)
    }

    /// A key that never comes costs one wait an epoch, not one a frame.
    @Test func aStreamWaitsOnceAnEpoch() async throws {
        let speaker = SFrameKeyStore()
        try speaker.add(epoch: 9, baseKey: key)
        try speaker.send(as: 3, epoch: 9)
        let listener = SFrameKeyStore()
        try listener.add(epoch: 5, baseKey: key)
        let receiver = SFrameReceiver(store: listener, from: 3, keyWait: .milliseconds(100))
        let clock = ContinuousClock()
        let first = clock.now
        #expect(await receiver.open(speaker.seal([1])!) == nil)
        #expect(clock.now - first >= .milliseconds(100))
        let second = clock.now
        #expect(await receiver.open(speaker.seal([1])!) == nil)
        #expect(clock.now - second < .milliseconds(50))
        #expect(receiver.tally.refused[.unknownKey] == 2)
        #expect(receiver.tally.waited == 0)
        // Empty frames are dropped unread.
        #expect(await receiver.open([]) == nil)
        #expect(receiver.openNow([]) == nil)
        #expect(receiver.tally.empty == 2)
    }

    @Test func aReceiverRefusesAnotherLeafsFrames() throws {
        let (speaker, listener) = try pair(sender: 3)
        let wrong = SFrameReceiver(store: listener, from: 4)
        let right = SFrameReceiver(store: listener, from: 3)
        let frame = speaker.seal([7])!
        #expect(wrong.openNow(frame) == nil)
        #expect(wrong.tally.refused[.wrongSender] == 1)
        #expect(right.openNow(frame) == [7])
        #expect(right.openNow(frame) == nil)
        #expect(right.tally.refused[.replayed] == 1)
    }
}
