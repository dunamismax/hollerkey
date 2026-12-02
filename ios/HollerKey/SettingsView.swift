import HollerKeyKit
import SwiftUI
import UIKit

/// The app's Settings (P5.3, P4.3c): audio (the voice quality preset, the talk key's way
/// and the radio beeps), the servers the app talks to (the live site, and each self-hosted
/// one the person agreed to, with Forget and Add), and the device's own voice diagnostics
/// log with Copy and Clear. The log names no room, invite, callsign or key, and leaves the
/// device only when the person copies it (`D-3`).
struct SettingsView: View {
    @Bindable var preferences: VoicePreferences
    let diary: VoiceDiary
    /// The servers the person added, and the one the console is on.
    let servers: [Server]
    let current: Server
    /// The guest's current callsign on `current`, and an action to burn their identity (`P5B.3`).
    var callsign: String?
    var burnIdentity: (() async -> Void)?
    let forget: (Server) -> Void
    let addServer: () -> Void
    let close: () -> Void

    @State private var copied = false
    @State private var confirmBurn = false
    @State private var burning = false
    @State private var burned = false
    @State private var forgotten: Set<Server> = []
    @AppStorage(RoomScreen.toggleKey) private var tapMode = false
    @AppStorage(RoomScreen.earconsKey) private var earcons = true

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Picker("Voice quality", selection: $preferences.preset) {
                        ForEach(VoicePreset.allCases, id: \.self) { preset in
                            Text("\(preset.name) · \(preset.bitrate(walkie: false) / 1000) kbps").tag(preset)
                        }
                    }
                    .accessibilityIdentifier("settings.preset")
                    Picker("Talk key", selection: $tapMode) {
                        Text("Hold to talk").tag(false)
                        Text("Tap on, tap off").tag(true)
                    }
                    .accessibilityIdentifier("settings.talkMode")
                    Toggle("Radio beeps", isOn: $earcons)
                        .accessibilityIdentifier("settings.earcons")
                    Button("Test radio beeps") {
                        RadioCues.shared.play(.roger, voice: nil)
                    }
                    .disabled(!earcons)
                    .accessibilityIdentifier("settings.testBeep")
                } header: {
                    Text("Voice")
                } footer: {
                    Text(
                        "What your voice is sent at: Low data suits a slow or metered network, Studio sounds best, and a Walkie-Talkie channel's Standard is 48 kbps. The talk key and the beeps start each room this way; a channel's own keys change them too."
                    )
                }
                Section {
                    serverRow(.live)
                    ForEach(servers.filter { $0 != .live && !forgotten.contains($0) }, id: \.self) { server in
                        serverRow(server)
                    }
                    Button("Add a server…", action: addServer)
                        .accessibilityIdentifier("settings.addServer")
                } header: {
                    Text("Servers")
                } footer: {
                    Text(
                        "Each server has its own identity on this device. Forgetting a server erases the identity this device keeps for it; a link to it asks again before connecting."
                    )
                }
                if burnIdentity != nil {
                    Section {
                        if let callsign {
                            HStack {
                                Text("Callsign")
                                Spacer()
                                Text(callsign)
                                    .font(.system(size: Metrics.textS, design: .monospaced))
                                    .foregroundStyle(Palette.amber.text)
                            }
                            .accessibilityElement(children: .combine)
                        }
                        if confirmBurn {
                            Text(
                                "Burning your identity takes you out of every room and erases everything this server keeps about you. You get a new callsign."
                            )
                            .font(.system(size: Metrics.textS))
                            .foregroundStyle(Palette.paper.text)
                            Button("Burn it", role: .destructive) {
                                guard let burnIdentity else { return }
                                burning = true
                                confirmBurn = false
                                Task {
                                    await burnIdentity()
                                    burning = false
                                    burned = true
                                }
                            }
                            .disabled(burning)
                            .accessibilityIdentifier("settings.burnConfirm")
                            Button("Keep it") { confirmBurn = false }
                                .accessibilityIdentifier("settings.burnKeep")
                        } else {
                            Button("Burn identity", role: .destructive) {
                                burned = false
                                confirmBurn = true
                            }
                            .disabled(burning)
                            .accessibilityIdentifier("settings.burn")
                        }
                        if burned {
                            Text("Identity burned. You have a new callsign.")
                                .font(.system(size: Metrics.textS))
                                .foregroundStyle(Palette.mist.text)
                                .accessibilityIdentifier("settings.burned")
                        }
                    } header: {
                        Text("Identity")
                    } footer: {
                        Text("No account, email, or phone number. Burn your callsign any time for a clean slate.")
                    }
                }
                if UIDevice.current.userInterfaceIdiom == .pad {
                    Section {
                        shortcutRow("Space or V", "Hold to talk in Walkie-Talkie channels")
                        shortcutRow("M", "Mute or unmute in Calls and Meetings")
                        shortcutRow("D", "Deafen or hear the room")
                        shortcutRow("H", "Raise or lower your hand")
                    } header: {
                        Text("Keyboard shortcuts")
                    }
                }
                Section {
                    if diary.entries.isEmpty {
                        Text("Nothing yet. Voice events will be noted here.")
                            .foregroundStyle(Palette.haze.text)
                            .accessibilityIdentifier("settings.diaryEmpty")
                    } else {
                        ForEach(Array(diary.entries.suffix(100).reversed().enumerated()), id: \.offset) { _, entry in
                            VStack(alignment: .leading, spacing: 2) {
                                Text(entry.time.formatted(date: .omitted, time: .standard))
                                    .font(.system(size: Metrics.textXS, design: .monospaced))
                                    .foregroundStyle(Palette.mist.text)
                                Text(entry.note.words).font(.system(size: Metrics.textS))
                            }
                            .accessibilityElement(children: .combine)
                        }
                    }
                    Button(copied ? "Copied" : "Copy the log") {
                        UIPasteboard.general.string = diary.text
                        copied = true
                    }
                    .disabled(diary.entries.isEmpty)
                    .accessibilityIdentifier("settings.copyDiary")
                    Button("Clear the log", role: .destructive) { diary.clear() }
                        .disabled(diary.entries.isEmpty)
                        .accessibilityIdentifier("settings.clearDiary")
                } header: {
                    Text("Voice diagnostics")
                } footer: {
                    Text(
                        "What the phone's audio and the voice service did, kept on this device only. It names no room or person. If voice fails, copy it and paste it into a report."
                    )
                }
            }
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done", action: close).accessibilityIdentifier("settings.done")
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("settings.ready")
    }

    private func shortcutRow(_ keys: String, _ meaning: String) -> some View {
        HStack(spacing: Metrics.step * 3) {
            Text(keys)
                .font(.system(size: Metrics.textS, weight: .semibold, design: .monospaced))
                .foregroundStyle(Palette.amber.text)
            Spacer()
            Text(meaning)
                .font(.system(size: Metrics.textS))
                .foregroundStyle(Palette.mist.text)
                .multilineTextAlignment(.trailing)
        }
        .accessibilityElement(children: .combine)
    }

    private func serverRow(_ server: Server) -> some View {
        let spoken = Self.spokenServer(server)
        return HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text(server.name)
                    .accessibilityLabel(spoken)
                if server == current {
                    Text("The console is on it").font(.system(size: Metrics.textXS)).foregroundStyle(Palette.mist.text)
                }
            }
            Spacer()
            if server != .live {
                Button("Forget", role: .destructive) {
                    forgotten.insert(server)
                    forget(server)
                }
                .buttonStyle(.borderless)
                .accessibilityLabel("Forget \(spoken)")
                .accessibilityIdentifier("settings.forgetServer")
            }
        }
        .frame(minHeight: 44)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("settings.server")
    }

    /// Human-readable server description for VoiceOver and XCUITest's readability audit:
    /// raw dotted hostnames (`hollerkey.com`) and IP:port literals (`127.0.0.1:4386`)
    /// are flagged as non-human-readable identifiers unless spoken as words.
    private static func spokenServer(_ server: Server) -> String {
        if server == .live { return "HollerKey default server" }
        let words = server.name
            .replacingOccurrences(of: ":", with: " port ")
            .replacingOccurrences(of: ".", with: " dot ")
            .replacingOccurrences(of: "-", with: " ")
        return "Server \(words)"
    }
}

/// The room's safety code (P4.3a): the four words everyone in this epoch of the room's group
/// sees alike, browser or app, to read aloud; and the stranger alert when the group holds
/// someone the room does not. Under it, the page's telemetry drawer (P4.3b): what protects
/// the voice and how it travels, never a key or a secret.
struct SafetyCodeSheet: View {
    let code: [String]
    let strangers: Bool
    var telemetry: VoiceTelemetry?
    let close: () -> Void

    var body: some View {
        ScrollView {
            content
        }
        .background(Palette.chassis.color.ignoresSafeArea())
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("voice.codeSheet")
    }

    private var content: some View {
        VStack(alignment: .leading, spacing: Metrics.step * 4) {
            Text("SAFETY CODE")
                .font(.system(size: Metrics.textXS))
                .tracking(1.5)
                .foregroundStyle(Palette.mist.text)
            if code.isEmpty {
                Text("Working it out…")
                    .font(.system(size: Metrics.textM))
                    .foregroundStyle(Palette.mist.text)
            } else {
                Text(code.joined(separator: " "))
                    .font(.system(size: Metrics.textL, weight: .bold, design: .monospaced))
                    .foregroundStyle(Palette.amber.text)
                    .padding(Metrics.step * 3)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Palette.well.color, in: RoundedRectangle(cornerRadius: Metrics.radiusS))
                    .accessibilityIdentifier("voice.codeWords")
            }
            if strangers {
                Text(RoomView.strangers)
                    .font(.system(size: Metrics.textS))
                    .foregroundStyle(Palette.transmit.text)
                    .accessibilityIdentifier("voice.strangers")
            }
            Text(
                "Read it aloud: everyone in this room sees the same four words. Different words mean someone else holds the encryption."
            )
            .font(.system(size: Metrics.textS))
            .foregroundStyle(Palette.haze.text)
            HStack {
                Spacer()
                Button("Done", action: close)
                    .buttonStyle(SmallKey(colours: ButtonPalette.amber))
                    .accessibilityIdentifier("voice.codeDone")
            }
            if let telemetry { TelemetryList(telemetry: telemetry) }
        }
        .padding(Metrics.step * 6)
        .frame(maxWidth: .infinity, alignment: .topLeading)
    }
}

/// The telemetry drawer's lines, as the page's TelemetrySheet.svelte has them.
struct TelemetryList: View {
    let telemetry: VoiceTelemetry

    var body: some View {
        VStack(alignment: .leading, spacing: Metrics.step * 2) {
            Text("TELEMETRY")
                .font(.system(size: Metrics.textXS))
                .tracking(1.5)
                .foregroundStyle(Palette.mist.text)
                .accessibilityAddTraits(.isHeader)
            Grid(alignment: .leading, horizontalSpacing: Metrics.step * 4, verticalSpacing: Metrics.step * 2) {
                row("Frames", "SFrame AES_128_GCM_SHA256_128", id: "telemetry.cipher")
                row("Group", "MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519", id: "telemetry.group")
                row("Epoch", telemetry.epochText, id: "telemetry.epoch")
                row("Room Secret", telemetry.secret ? "PSK bound" : "None", id: "telemetry.psk")
                row("Opus", "\(telemetry.bitrate / 1000) kbps", id: "telemetry.bitrate")
                row("Round trip", telemetry.roundTripText, id: "telemetry.rtt")
                row("Jitter", telemetry.jitterText, id: "telemetry.jitter")
                row("Loss", telemetry.lossText, id: "telemetry.loss")
                row("Transport", telemetry.transport, id: "telemetry.transport")
            }
            Text("The voice service forwards frames it cannot open and never records them. Jitter and loss are of what this device receives.")
                .font(.system(size: Metrics.textXS))
                .foregroundStyle(Palette.mist.text)
                .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("telemetry")
    }

    private func row(_ name: String, _ value: String, id: String) -> some View {
        GridRow {
            Text(name).font(.system(size: Metrics.textS)).foregroundStyle(Palette.mist.text)
            Text(value)
                .font(.system(size: Metrics.textS, design: .monospaced))
                .foregroundStyle(Palette.paper.text)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier(id)
        }
        .accessibilityElement(children: .combine)
    }
}
