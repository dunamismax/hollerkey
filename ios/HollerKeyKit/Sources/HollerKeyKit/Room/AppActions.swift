import Foundation

/// Outcome of an Action Button or Siri Shortcuts intent action (P5.4).
public struct AppActionResult: Sendable, Equatable {
    public let ok: Bool
    public let summary: String

    public init(ok: Bool, summary: String) {
        self.ok = ok
        self.summary = summary
    }
}

/// Connects iOS Action Button / Siri Shortcuts App Intents to the live room screen and
/// Saved Channel Presets (`CH 1–CH 8`, P5.4). Lives in `HollerKeyKit` so every action
/// path is unit-tested on macOS without a simulator.
@MainActor
public final class AppActionRouter {
    public weak var screen: RoomScreen?
    public let dial: ChannelDial
    public var openLink: (@MainActor (RoomLink) -> Void)?
    /// A preset link requested before the UI registered `openLink` (cold launch from Action Button).
    public private(set) var pendingLink: RoomLink?
    public var diary: VoiceDiary?

    public init(dial: ChannelDial, diary: VoiceDiary? = nil) {
        self.dial = dial
        self.diary = diary
    }

    public func register(screen: RoomScreen) {
        self.screen = screen
    }

    public func unregister(screen: RoomScreen) {
        if self.screen === screen { self.screen = nil }
    }

    /// Delivers any link queued during cold launch once `openLink` is ready.
    public func flushPending() {
        guard let link = pendingLink, let openLink else { return }
        pendingLink = nil
        openLink(link)
    }

    /// Toggles Walkie-Talkie transmission (latch/unlatch) or Call/Meeting mute.
    public func toggleTransmit() -> AppActionResult {
        guard let screen, screen.inVoice else {
            return AppActionResult(ok: false, summary: "Not in voice.")
        }
        if screen.walkie {
            if screen.voice.listening {
                return AppActionResult(ok: false, summary: "Listening only.")
            }
            if screen.voice.deafened {
                return AppActionResult(ok: false, summary: "Deafened.")
            }
            let wasTalking = screen.latched || screen.transmitting || screen.talk == .waiting
            screen.tap()
            diary?.note(.headsetAction(wasTalking ? "intent unlatch" : "intent latch"))
            return AppActionResult(ok: true, summary: wasTalking ? "Standing by." : "Transmitting.")
        } else {
            if screen.voice.listening {
                return AppActionResult(ok: false, summary: "Listening only.")
            }
            screen.toggleMute()
            diary?.note(.headsetAction(screen.voice.muted ? "intent mute" : "intent unmute"))
            return AppActionResult(ok: true, summary: screen.voice.muted ? "Muted." : "Unmuted.")
        }
    }

    /// Explicitly latches (`true`), unlatches (`false`), or toggles (`nil`) Walkie-Talkie PTT.
    public func setLatch(_ transmit: Bool?) -> AppActionResult {
        guard let transmit else { return toggleTransmit() }
        guard let screen, screen.inVoice else {
            return AppActionResult(ok: false, summary: "Not in voice.")
        }
        guard screen.walkie else {
            return AppActionResult(ok: false, summary: "Not in a Walkie-Talkie channel.")
        }
        if transmit {
            guard screen.canTalk else {
                return AppActionResult(ok: false, summary: screen.voice.deafened ? "Deafened." : "Listening only.")
            }
            screen.latch()
            diary?.note(.headsetAction("intent latch"))
            return AppActionResult(ok: true, summary: "Transmitting.")
        } else {
            screen.lift()
            diary?.note(.headsetAction("intent unlatch"))
            return AppActionResult(ok: true, summary: "Standing by.")
        }
    }

    /// Toggles microphone mute in Calls/Meetings, or releases transmission in Walkie-Talkie.
    public func toggleMute() -> AppActionResult {
        guard let screen, screen.inVoice else {
            return AppActionResult(ok: false, summary: "Not in voice.")
        }
        if screen.walkie {
            screen.lift()
            diary?.note(.headsetAction("intent unlatch"))
            return AppActionResult(ok: true, summary: "Standing by.")
        }
        if screen.voice.listening {
            return AppActionResult(ok: false, summary: "Listening only.")
        }
        screen.toggleMute()
        diary?.note(.headsetAction(screen.voice.muted ? "intent mute" : "intent unmute"))
        return AppActionResult(ok: true, summary: screen.voice.muted ? "Muted." : "Unmuted.")
    }

    /// Toggles deafen in any active voice room.
    public func toggleDeafen() -> AppActionResult {
        guard let screen, screen.inVoice else {
            return AppActionResult(ok: false, summary: "Not in voice.")
        }
        screen.toggleDeafen()
        diary?.note(.headsetAction(screen.voice.deafened ? "intent deafen" : "intent undeafen"))
        return AppActionResult(ok: true, summary: screen.voice.deafened ? "Deafened." : "Hearing room.")
    }

    /// Opens a Saved Channel Preset (`slot` 0...7 for `CH 1`...`CH 8`).
    public func openPreset(slot: Int) -> AppActionResult {
        guard (0..<ChannelDial.slots).contains(slot) else {
            return AppActionResult(ok: false, summary: "Channel out of range.")
        }
        let number = slot + 1
        guard let preset = dial.presets[slot], let link = preset.link else {
            return AppActionResult(ok: false, summary: "CH \(number) is empty.")
        }
        if let openLink {
            openLink(link)
        } else {
            pendingLink = link
        }
        return AppActionResult(ok: true, summary: "Opening CH \(number).")
    }
}
