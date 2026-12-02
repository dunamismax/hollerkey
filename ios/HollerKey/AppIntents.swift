import AppIntents
import HollerKeyKit

/// Saved Channel Preset slots (`CH 1–CH 8`) selectable in the iPhone Action Button picker
/// and Siri Shortcuts without an extra Xcode target (`P5.4`).
enum ChannelSlotOption: String, AppEnum, Sendable {
    case ch1, ch2, ch3, ch4, ch5, ch6, ch7, ch8

    nonisolated static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Saved Channel")

    nonisolated static let caseDisplayRepresentations: [ChannelSlotOption: DisplayRepresentation] = [
        .ch1: "CH 1",
        .ch2: "CH 2",
        .ch3: "CH 3",
        .ch4: "CH 4",
        .ch5: "CH 5",
        .ch6: "CH 6",
        .ch7: "CH 7",
        .ch8: "CH 8",
    ]

    nonisolated var index: Int {
        switch self {
        case .ch1: 0
        case .ch2: 1
        case .ch3: 2
        case .ch4: 3
        case .ch5: 4
        case .ch6: 5
        case .ch7: 6
        case .ch8: 7
        }
    }
}

/// Bind to the iPhone Action Button to toggle Walkie-Talkie transmission (latch/unlatch)
/// or Call/Meeting mute without unlocking the screen (`P5.4`).
struct ToggleTransmitIntent: AppIntent {
    nonisolated static let title: LocalizedStringResource = "Toggle Talk Key"
    nonisolated static let description = IntentDescription(
        "Key up or stand by on an active Walkie-Talkie channel, or toggle mute in a Call or Meeting."
    )
    nonisolated static let openAppWhenRun = false

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        let result = HollerKeyApp.actions.toggleTransmit()
        return .result(dialog: IntentDialog(stringLiteral: result.summary))
    }
}

/// Explicitly latch or unlatch Push-to-Talk (or toggle when `transmit` is omitted) (`P5.4`).
struct LatchPTTIntent: AppIntent {
    nonisolated static let title: LocalizedStringResource = "Latch Push-to-Talk"
    nonisolated static let description = IntentDescription(
        "Latch or unlatch transmission on an active Walkie-Talkie channel."
    )
    nonisolated static let openAppWhenRun = false

    @Parameter(title: "Transmit")
    var transmit: Bool?

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        let result = HollerKeyApp.actions.setLatch(transmit)
        return .result(dialog: IntentDialog(stringLiteral: result.summary))
    }
}

/// Toggle microphone mute in a Call or Meeting (or stand by in Walkie-Talkie) (`P5.4`).
struct ToggleMuteIntent: AppIntent {
    nonisolated static let title: LocalizedStringResource = "Toggle Mute"
    nonisolated static let description = IntentDescription("Mute or unmute your microphone in HollerKey.")
    nonisolated static let openAppWhenRun = false

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        let result = HollerKeyApp.actions.toggleMute()
        return .result(dialog: IntentDialog(stringLiteral: result.summary))
    }
}

/// Toggle deafen in any active voice room (`P5.4`).
struct ToggleDeafenIntent: AppIntent {
    nonisolated static let title: LocalizedStringResource = "Toggle Deafen"
    nonisolated static let description = IntentDescription("Silence or resume incoming audio in HollerKey.")
    nonisolated static let openAppWhenRun = false

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        let result = HollerKeyApp.actions.toggleDeafen()
        return .result(dialog: IntentDialog(stringLiteral: result.summary))
    }
}

/// Jump directly into a Saved Channel Preset (`CH 1–CH 8`) from the Action Button or Shortcuts (`P5.4`).
struct OpenChannelPresetIntent: AppIntent {
    nonisolated static let title: LocalizedStringResource = "Open Saved Channel"
    nonisolated static let description = IntentDescription("Jump straight into a Saved Channel Preset (CH 1–CH 8).")
    nonisolated static let openAppWhenRun = true

    @Parameter(title: "Channel", default: .ch1)
    var channel: ChannelSlotOption

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        let result = HollerKeyApp.actions.openPreset(slot: channel.index)
        return .result(dialog: IntentDialog(stringLiteral: result.summary))
    }
}

/// Exposes HollerKey's Action Button and Siri Shortcuts automatically (`P5.4`).
struct HollerKeyShortcuts: AppShortcutsProvider {
    nonisolated static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: ToggleTransmitIntent(),
            phrases: [
                "Toggle talk key in \(.applicationName)",
                "Key up \(.applicationName)",
            ],
            shortTitle: "Toggle Talk Key",
            systemImageName: "mic.fill"
        )
        AppShortcut(
            intent: LatchPTTIntent(),
            phrases: [
                "Latch push to talk in \(.applicationName)",
                "Push to talk in \(.applicationName)",
            ],
            shortTitle: "Latch PTT",
            systemImageName: "waveform"
        )
        AppShortcut(
            intent: ToggleMuteIntent(),
            phrases: [
                "Toggle mute in \(.applicationName)",
                "Mute \(.applicationName)",
            ],
            shortTitle: "Toggle Mute",
            systemImageName: "mic.slash.fill"
        )
        AppShortcut(
            intent: ToggleDeafenIntent(),
            phrases: [
                "Toggle deafen in \(.applicationName)",
                "Deafen \(.applicationName)",
            ],
            shortTitle: "Toggle Deafen",
            systemImageName: "speaker.slash.fill"
        )
        AppShortcut(
            intent: OpenChannelPresetIntent(),
            phrases: [
                "Open saved channel in \(.applicationName)",
                "Tune channel in \(.applicationName)",
            ],
            shortTitle: "Open Channel",
            systemImageName: "radio.fill"
        )
    }
}
