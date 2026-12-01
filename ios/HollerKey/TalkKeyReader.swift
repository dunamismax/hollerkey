import GameController
import HollerKeyKit
import UIKit

/// A hardware keyboard's keys on the room screen (P4.3a, ported from RiverMind Poker's
/// `TalkKeyReader`, `b96252e`): Space or V held talks, D deafens, M mutes in a Call. A
/// SwiftUI shortcut acts on a key's press alone, and no UIKit responder in a SwiftUI screen
/// gets presses while nothing holds the focus (RiverMind found a recognizer on the window saw
/// none), so the keys are read from the GameController keyboard, which reports every key
/// going down and coming up whatever has the focus.
///
/// Whatever ends a hold (the key's release, the keyboard going away, a text field taking
/// the keys, the reader stopping as the screen goes) lets go of it, so the microphone is
/// never left open. A key with Command, Control or Option held belongs to the system.
@MainActor
final class TalkKeyReader {
    private var down: (KeyboardKey) -> Void = { _ in }
    private var up: (KeyboardKey) -> Void = { _ in }
    /// Space or V is held, and was handed on.
    private var holding = false
    private var editing = Set<ObjectIdentifier>()
    private var observers: [NSObjectProtocol] = []

    static let keys: [GCKeyCode: KeyboardKey] = [.spacebar: .talk, .keyV: .talk, .keyD: .deafen, .keyM: .mute, .keyH: .hand]

    func start(down: @escaping (KeyboardKey) -> Void, up: @escaping (KeyboardKey) -> Void) {
        stop()
        self.down = down
        self.up = up
        let center = NotificationCenter.default
        let watch: [(Notification.Name, Bool)] = [
            (UITextField.textDidBeginEditingNotification, true), (UITextField.textDidEndEditingNotification, false),
            (UITextView.textDidBeginEditingNotification, true), (UITextView.textDidEndEditingNotification, false),
        ]
        for (name, begins) in watch {
            observers.append(
                center.addObserver(forName: name, object: nil, queue: .main) { [weak self] note in
                    let field = note.object.map { ObjectIdentifier($0 as AnyObject) }
                    MainActor.assumeIsolated { self?.editing(field, begins: begins) }
                })
        }
        observers.append(
            center.addObserver(forName: .GCKeyboardDidConnect, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.hook() }
            })
        observers.append(
            center.addObserver(forName: .GCKeyboardDidDisconnect, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.cancel() }
            })
        hook()
    }

    func stop() {
        cancel()
        for observer in observers { NotificationCenter.default.removeObserver(observer) }
        observers = []
        editing = []
        GCKeyboard.coalesced?.keyboardInput?.keyChangedHandler = nil
    }

    /// A hold ends without a release.
    func cancel() {
        guard holding else { return }
        holding = false
        up(.talk)
    }

    private func editing(_ field: ObjectIdentifier?, begins: Bool) {
        guard let field else { return }
        if begins {
            editing.insert(field)
            cancel()
        } else {
            editing.remove(field)
        }
    }

    private func hook() {
        guard let keyboard = GCKeyboard.coalesced else { return }
        keyboard.handlerQueue = .main
        keyboard.keyboardInput?.keyChangedHandler = { [weak self] input, _, code, pressed in
            guard let key = Self.keys[code] else { return }
            let modified = [GCKeyCode.leftGUI, .rightGUI, .leftControl, .rightControl, .leftAlt, .rightAlt]
                .contains { input.button(forKeyCode: $0)?.isPressed == true }
            MainActor.assumeIsolated { self?.changed(key, pressed: pressed, modified: modified) }
        }
    }

    private func changed(_ key: KeyboardKey, pressed: Bool, modified: Bool) {
        if key == .talk {
            if pressed {
                guard !holding, editing.isEmpty, !modified else { return }
                holding = true
                down(.talk)
            } else {
                cancel()
            }
            return
        }
        if pressed && editing.isEmpty && !modified { down(key) }
    }
}
