import Foundation

#if os(iOS)
    import MediaPlayer
#endif

/// Platform binding for wired/AirPods headset media buttons (`MPRemoteCommandCenter` on iOS,
/// a fake in unit tests, P5.4).
@MainActor
public protocol RemoteCommandBinding: AnyObject {
    func enable(title: String, onToggle: @escaping @MainActor () -> Void)
    func disable()
}

/// Wired & AirPods headset media-button PTT / mute toggle (P5.4).
///
/// - In Walkie-Talkie mode, pressing the headset play/pause button latches or unlatches
///   transmission (`tap()`, playing local key-click / roger beep earcons so it works with
///   the screen locked).
/// - In Call and Meeting mode, pressing a wired headset media button toggles mute (paired
///   with CallKit's Lock Screen and AirPods stem mute controls).
/// - Releases command targets and clears Now Playing metadata as soon as voice ends so
///   music/podcast apps reclaim headset buttons immediately.
@MainActor
public final class HeadsetControls {
    public private(set) var active = false
    public private(set) var walkie = true

    private let binding: any RemoteCommandBinding
    private let diary: VoiceDiary?
    private var handler: (@MainActor () -> Void)?

    public init(binding: any RemoteCommandBinding, diary: VoiceDiary? = nil) {
        self.binding = binding
        self.diary = diary
    }

    /// Privacy-safe Now Playing title: never a room name, invite code, or callsign (`D-3`).
    public nonisolated static let nowPlayingTitle = "HollerKey"

    /// Activates headset media-button handling while in voice.
    public func activate(walkie: Bool, onToggle: @escaping @MainActor () -> Void) {
        self.walkie = walkie
        handler = onToggle
        active = true
        binding.enable(title: Self.nowPlayingTitle) { [weak self] in
            guard let self, self.active else { return }
            self.diary?.note(.headsetAction(self.walkie ? "toggle transmit" : "toggle mute"))
            self.handler?()
        }
    }

    /// Updates mode without tearing down active controls if the host switches room mode live.
    public func update(walkie: Bool) {
        self.walkie = walkie
    }

    /// Releases headset controls when leaving voice.
    public func deactivate() {
        guard active else { return }
        active = false
        handler = nil
        binding.disable()
    }
}

#if os(iOS)
    /// Real iOS `MPRemoteCommandCenter` + `MPNowPlayingInfoCenter` binding (P5.4).
    @MainActor
    public final class SystemRemoteCommands: RemoteCommandBinding {
        private var targets: [(MPRemoteCommand, Any)] = []

        public init() {}

        public func enable(title: String, onToggle: @escaping @MainActor () -> Void) {
            disable()
            let center = MPRemoteCommandCenter.shared()
            let commands: [MPRemoteCommand] = [
                center.togglePlayPauseCommand,
                center.playCommand,
                center.pauseCommand,
            ]
            for command in commands {
                command.isEnabled = true
                let token = command.addTarget { _ in
                    Task { @MainActor in onToggle() }
                    return .success
                }
                targets.append((command, token))
            }
            // Keep skip/seek disabled so headset buttons never confuse the radio with media playback.
            center.nextTrackCommand.isEnabled = false
            center.previousTrackCommand.isEnabled = false
            MPNowPlayingInfoCenter.default().nowPlayingInfo = [
                MPMediaItemPropertyTitle: title,
                MPNowPlayingInfoPropertyIsLiveStream: true,
                MPNowPlayingInfoPropertyPlaybackRate: 1.0,
            ]
        }

        public func disable() {
            for (command, token) in targets {
                command.removeTarget(token)
                command.isEnabled = false
            }
            targets = []
            MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        }
    }
#endif
