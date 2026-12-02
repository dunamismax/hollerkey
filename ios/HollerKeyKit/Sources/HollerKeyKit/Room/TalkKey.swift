import Foundation

/// A radio cue, synthesized on the device and never sent (web/src/lib/voice/earcons.ts's `CUES`).
public enum Cue: String, Sendable, Hashable, CaseIterable {
    case key, roger, busy, join, leave, hand, knock
}

/// Where the talk key of a Walkie-Talkie channel stands (talk-key.ts's `TalkState`).
public enum TalkState: String, Sendable, Hashable {
    /// Nobody transmits here; the key is up.
    case standby
    /// The key is down and the claim has not been answered yet.
    case waiting
    /// This person is on the air.
    case transmitting
    /// The key is down, but the floor is someone else's (or was taken back).
    case busy
    /// Someone else holds the floor.
    case receiving
}

/// The app's talk key in a Walkie-Talkie channel (P4.3a), line for line the page's
/// (web/src/lib/room/talk-key.ts, P2.3), and held to it by `talk-key.json`, which replays
/// the same presses and server messages through both (TalkKeyParityTests).
///
/// The microphone sends only while the key is down and the person may transmit: at once
/// with Open PTT, and with Single-Speaker Floor Control only once the server granted the
/// floor. Pressing sends `floor.claim`; until the answer nothing is sent. `floor.busy`
/// sounds the busy tone and the key stays dead until it is let go and pressed again.
/// Letting go sends `floor.release` and, after a transmission, the Roger Beep. When the
/// server takes the floor back, sending stops at once and the busy tone sounds.
@MainActor
public final class TalkKey {
    private enum Claim { case none, asked, granted, refused }

    public let room: String
    /// This guest's public reference, to find their member number in the room.
    public let ref: String
    private let send: @MainActor (ClientMessage) -> Void
    /// Starts or stops the microphone's audio.
    private let sending: @MainActor (Bool) -> Void
    private let cue: @MainActor (Cue) -> Void
    /// Something the screen shows changed.
    private let onChange: @MainActor (TalkState) -> Void

    public private(set) var floor: FloorState?
    private var me: Int?
    private var pressed = false
    private var claim = Claim.none
    public private(set) var transmitting = false
    public private(set) var state = TalkState.standby

    public init(
        room: String, ref: String,
        send: @escaping @MainActor (ClientMessage) -> Void,
        sending: @escaping @MainActor (Bool) -> Void = { _ in },
        cue: @escaping @MainActor (Cue) -> Void = { _ in },
        onChange: @escaping @MainActor (TalkState) -> Void = { _ in }
    ) {
        self.room = room
        self.ref = ref
        self.send = send
        self.sending = sending
        self.cue = cue
        self.onChange = onChange
    }

    /// The key went down: the button, Space or V.
    public func press() {
        if pressed { return }
        pressed = true
        claim = .asked
        send(.floorClaim(FloorClaimMessage(room: room)))
        update()
    }

    /// Host Priority Break-In (`D-4`, `P5B.2`): take the floor from whoever holds it.
    public func breakIn() {
        pressed = true
        claim = .asked
        send(.floorBreakIn(FloorBreakInMessage(room: room)))
        update()
    }

    /// The key came up.
    public func lift() {
        if !pressed { return }
        pressed = false
        let was = transmitting
        // A claim still unanswered is let go too: its grant, if it comes, is released.
        if claim != .refused { send(.floorRelease(FloorReleaseMessage(room: room))) }
        claim = .none
        update()
        if was { cue(.roger) }
    }

    /// A message from the room socket.
    public func heard(_ message: ServerMessage) {
        switch message {
        case let .room(message):
            guard message.room.id == room else { return }
            me = message.room.members.first { $0.ref == ref }?.member
            setFloor(message.room.floor)
        case let .floorState(message):
            if message.room == room { setFloor(message.floor) }
        case let .floorGranted(message):
            guard message.room == room else { return }
            if pressed && claim == .asked {
                claim = .granted
                // The floor's new state follows the grant: it is this person's now.
                if var floor, floor.control == .single, let me {
                    floor.holder = me
                    floor.leftMS = message.leftMS
                    self.floor = floor
                }
                update()
            }
        case let .floorBusy(message):
            guard message.room == room else { return }
            if pressed && claim == .asked {
                claim = .refused
                update()
                cue(.busy)
            }
        case let .floorRevoked(message):
            guard message.room == room else { return }
            if pressed { claim = .refused }
            update()
            cue(.busy)
        case let .left(message):
            if message.room == room { reset() }
        default:
            return
        }
    }

    /// The room is gone, or its socket: nothing is sent, and the key is up.
    public func reset() {
        pressed = false
        claim = .none
        floor = nil
        update()
    }

    private func setFloor(_ floor: FloorState?) {
        self.floor = floor
        // The floor went to someone else under a grant of this press: it is lost.
        if claim == .granted, let floor, floor.control == .single, floor.holder != me {
            claim = .refused
        }
        update()
    }

    private func update() {
        let open = floor?.control == .open
        let now: Bool
        if let floor, pressed, claim != .refused {
            now = open || (claim == .granted && me != nil && floor.holder == me)
        } else {
            now = false
        }
        if now != transmitting {
            transmitting = now
            sending(now)
            if now { cue(.key) }
        }
        let next: TalkState
        if now {
            next = .transmitting
        } else if pressed && claim == .refused {
            next = .busy
        } else if pressed {
            next = .waiting
        } else if let holder = floor?.holder, holder != me {
            next = .receiving
        } else {
            next = .standby
        }
        if next != state {
            state = next
            onChange(next)
        }
    }
}
