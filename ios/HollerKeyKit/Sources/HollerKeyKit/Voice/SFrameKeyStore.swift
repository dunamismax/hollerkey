import CryptoKit
import Foundation
import Synchronization

/// Why a frame was not opened. None of these is ever passed on to the decoder. The
/// raw values are the page's (`Refusal` in sframe.ts).
public enum SFrameRefusal: String, CaseIterable, Sendable {
    /// No SFrame header, or too short to hold a tag.
    case malformed
    /// A key id this app has no key for: an epoch it has not been given, or a context.
    case unknownKey = "unknown-key"
    /// An epoch this app has retired.
    case staleEpoch = "stale-epoch"
    /// Not the sender this stream belongs to, or this app's own key id.
    case wrongSender = "wrong-sender"
    /// The key, the header, the frame or the tag is not what a member sealed.
    case tampered
    /// A counter already opened under this key, or too far behind to tell.
    case replayed
}

/// What opening a frame came to.
public enum SFrameOpened: Equatable, Sendable {
    case opened(data: [UInt8], sender: Int, epoch: UInt64)
    case refused(SFrameRefusal)
}

/// Why the key store would not do what it was asked. Each is a mistake in the
/// caller, never something a peer can cause.
public enum SFrameKeyError: Error, Equatable, Sendable {
    /// An epoch no newer than the last one added.
    case notNewer(epoch: UInt64)
    /// Sending under an epoch this store holds no key for.
    case noKey(epoch: UInt64)
    /// Sending under an epoch no newer than one already sent under: a counter never restarts.
    case alreadySent(epoch: UInt64)
    /// Sending as a leaf this store has opened frames from in that epoch.
    case someoneElse(sender: Int)
    /// A base key that is not 16 bytes.
    case badKey
}

/// The keys the app holds, ported from the page's `KeyStore` (sframe.ts): the
/// epochs it can open frames from and the one it sends under. It keeps the promises
/// RFC 9605 asks of the application:
///
/// - a (key, key id, counter) is used to seal once: counters only go up, claimed
///   under the lock so two frames sealed at once never share one; an epoch is added
///   once and never an older one after a newer; and a key id is for sealing or for
///   opening, never both (4.4.1, 9.1). CryptoKit's keys carry no use, so the store
///   keeps the two apart itself: the key id it sends as never opens here;
/// - an epoch is forgotten when a newer one takes its slot (5.2), or when it is retired;
/// - a frame is opened once, and only from a counter the 128-frame window can vouch
///   for, marked only after the frame authenticates (9.3).
///
/// There is no unencrypted path: `seal` returns a sealed frame or nil, and `open`
/// returns a member's frame or a refusal. Every call is synchronous and quick (one
/// AES-GCM of a 20 ms Opus frame is a few microseconds), so an audio thread can make
/// it; the only wait, for an epoch's key, is `SFrameReceiver`'s.
public final class SFrameKeyStore: Sendable {
    /// How far behind the newest counter a frame may arrive and still be opened: two
    /// and a half seconds of 20 ms frames. An older one cannot be told from a replay.
    public static let replayWindow = 128

    /// One sender's frames in one epoch, as a receiver tracks them.
    struct Receiving {
        var key: SFrame.FrameKey
        var newest: UInt64?
        /// Bit n set: the counter n before `newest` has been opened. Bit 0 is `newest`.
        var seen: (UInt64, UInt64) = (0, 0)

        func saw(_ behind: UInt64) -> Bool {
            behind < 64 ? seen.0 & (1 << behind) != 0 : seen.1 & (1 << (behind - 64)) != 0
        }

        mutating func mark(_ behind: UInt64) {
            if behind < 64 { seen.0 |= 1 << behind } else { seen.1 |= 1 << (behind - 64) }
        }

        mutating func shift(_ ahead: UInt64) {
            if ahead >= 128 {
                seen = (0, 0)
            } else if ahead >= 64 {
                seen = (0, seen.0 << (ahead - 64))
            } else if ahead > 0 {
                seen = (seen.0 << ahead, seen.1 << ahead | seen.0 >> (64 - ahead))
            }
        }
    }

    struct Epoch {
        var epoch: UInt64
        var baseKey: SymmetricKey
        /// The leaf this app sends as under this epoch, once it has.
        var sender: Int?
        var receiving: [Int: Receiving] = [:]
    }

    struct Sending {
        var epoch: UInt64
        var sender: Int
        var key: SFrame.FrameKey
        var next: UInt64 = 0
    }

    enum Slot {
        case held(Epoch)
        case retired(UInt64)
    }

    struct State {
        var slots: [Int: Slot] = [:]
        var newest: UInt64?
        var lastSent: UInt64?
        var sending: Sending?
        var held = false
        var added = 0
        var waiters: [Int: CheckedContinuation<Bool, Never>] = [:]
        var nextWaiter = 0
    }

    let state = Mutex(State())

    public init() {}

    /// A new epoch's base key, from which every member's keys are derived on demand.
    /// Frames sealed under it open at once; the store goes on sending under the epoch
    /// it was until `send(as:epoch:)` moves it.
    public func add(epoch: UInt64, baseKey: SymmetricKey) throws(SFrameKeyError) {
        guard baseKey.bitCount == 8 * SFrame.keyBytes else { throw .badKey }
        let woken: [CheckedContinuation<Bool, Never>] = try state.withLock { (s: inout State) throws(SFrameKeyError) -> [CheckedContinuation<Bool, Never>] in
            if let newest = s.newest, epoch <= newest { throw .notNewer(epoch: epoch) }
            s.newest = epoch
            let slot = SFrame.slot(of: epoch)
            if let sending = s.sending, SFrame.slot(of: sending.epoch) == slot { s.sending = nil }
            s.slots[slot] = .held(Epoch(epoch: epoch, baseKey: baseKey))
            s.added += 1
            defer { s.waiters = [:] }
            return Array(s.waiters.values)
        }
        for waiter in woken { waiter.resume(returning: true) }
    }

    /// `add(epoch:baseKey:)` from the bytes `HollerKeyMLS` exports, which are zeroed
    /// here whatever happens: the key lives in CryptoKit from now on.
    public func add(epoch: UInt64, baseKeyBytes bytes: inout [UInt8]) throws(SFrameKeyError) {
        defer { for n in bytes.indices { bytes[n] = 0 } }
        guard bytes.count == SFrame.keyBytes else { throw .badKey }
        try add(epoch: epoch, baseKey: SymmetricKey(data: bytes))
    }

    /// How many epochs this store has been given.
    public var added: Int { state.withLock { $0.added } }

    /// Wait up to `timeout` for the epoch after the `seen`-th to be added: true if
    /// it was (or already has been), false if the time ran out first.
    public func nextAdded(after seen: Int, timeout: Duration) async -> Bool {
        await withCheckedContinuation { (waiter: CheckedContinuation<Bool, Never>) in
            let id: Int? = state.withLock { s in
                if s.added > seen { return nil }
                let id = s.nextWaiter
                s.nextWaiter += 1
                s.waiters[id] = waiter
                return id
            }
            guard let id else { return waiter.resume(returning: true) }
            Task {
                try? await Task.sleep(for: timeout)
                let late = self.state.withLock { $0.waiters.removeValue(forKey: id) }
                late?.resume(returning: false)
            }
        }
    }

    /// Stop sending, or start again, without touching a key or a counter. While held
    /// the store seals nothing: the group holds someone who is not in the room, and
    /// the app will not speak to them.
    public func hold(_ held: Bool) { state.withLock { $0.held = held } }

    public var held: Bool { state.withLock { $0.held } }

    /// Forget an epoch: its frames are refused from now on, and if the store was
    /// sending under it, it sends nothing until `send(as:epoch:)` names another.
    public func retire(epoch: UInt64) {
        state.withLock { s in
            let slot = SFrame.slot(of: epoch)
            guard case .held(let held) = s.slots[slot], held.epoch == epoch else { return }
            s.slots[slot] = .retired(epoch)
            if s.sending?.epoch == epoch { s.sending = nil }
        }
    }

    /// Send as this leaf of the group under this epoch, from counter 0. Asking again
    /// for what is already so changes nothing; an epoch sent under before, or an
    /// older one, is refused: a counter never restarts.
    public func send(as sender: Int, epoch: UInt64) throws(SFrameKeyError) {
        try state.withLock { (s: inout State) throws(SFrameKeyError) in
            if let sending = s.sending, sending.epoch == epoch, sending.sender == sender { return }
            let slot = SFrame.slot(of: epoch)
            guard case .held(var held) = s.slots[slot], held.epoch == epoch else { throw .noKey(epoch: epoch) }
            if let last = s.lastSent, epoch <= last { throw .alreadySent(epoch: last) }
            if held.receiving[sender] != nil { throw .someoneElse(sender: sender) }
            let kid = SFrame.kid(sender: sender, epoch: epoch)
            held.sender = sender
            s.slots[slot] = .held(held)
            s.lastSent = epoch
            s.sending = Sending(epoch: epoch, sender: sender, key: SFrame.frameKey(baseKey: held.baseKey, kid: kid))
        }
    }

    /// The leaf and epoch the store sends as, if any.
    public var sending: (sender: Int, epoch: UInt64)? {
        state.withLock { s in s.sending.map { ($0.sender, $0.epoch) } }
    }

    /// The epochs the store can open frames from, oldest first.
    public var epochs: [UInt64] {
        state.withLock { s in
            s.slots.values.compactMap { if case .held(let held) = $0 { held.epoch } else { nil } }.sorted()
        }
    }

    /// The next frame, sealed, or nil when there is nothing to send under or the
    /// store is held. A frame that cannot be sealed is never sent as it is.
    public func seal(_ frame: [UInt8]) -> [UInt8]? {
        state.withLock { s -> [UInt8]? in
            guard var sending = s.sending, !s.held, sending.next < UInt64.max else { return nil }
            let ctr = sending.next
            sending.next += 1
            s.sending = sending
            return try? SFrame.seal(sending.key, ctr: ctr, frame)
        }
    }

    /// Open a frame. `from` is the leaf whose stream it arrived on, when the app
    /// knows it: the server can route one person's frames into another's stream, and
    /// this is what stops them being played as that person's.
    public func open(_ frame: [UInt8], from: Int? = nil) -> SFrameOpened {
        guard let header = SFrame.decodeHeader(frame), frame.count >= header.length + SFrame.tagBytes else {
            return .refused(.malformed)
        }
        guard let parts = SFrame.parts(of: header.kid) else { return .refused(.unknownKey) }
        return state.withLock { s -> SFrameOpened in
            switch s.slots[parts.slot] {
            case nil: return .refused(.unknownKey)
            case .retired: return .refused(.staleEpoch)
            case .held(var held):
                if held.sender == parts.sender || (from != nil && from != parts.sender) {
                    return .refused(.wrongSender)
                }
                var receiving =
                    held.receiving[parts.sender]
                    ?? Receiving(key: SFrame.frameKey(baseKey: held.baseKey, kid: header.kid))
                // Remember the derived key even when this frame fails, as the page does.
                defer {
                    held.receiving[parts.sender] = receiving
                    s.slots[parts.slot] = .held(held)
                }
                guard let data = try? SFrame.open(receiving.key, header: header, frame) else {
                    return .refused(.tampered)
                }
                // Only now, with the frame known to be a member's, does its counter count.
                if let newest = receiving.newest, header.ctr <= newest {
                    let behind = newest - header.ctr
                    if behind >= UInt64(Self.replayWindow) || receiving.saw(behind) { return .refused(.replayed) }
                    receiving.mark(behind)
                } else {
                    receiving.shift(receiving.newest.map { header.ctr - $0 } ?? 128)
                    receiving.mark(0)
                    receiving.newest = header.ctr
                }
                return .opened(data: data, sender: parts.sender, epoch: held.epoch)
            }
        }
    }
}
