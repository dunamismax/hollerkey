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
    let forget: (Server) -> Void
    let addServer: () -> Void
    let close: () -> Void

    @State private var copied = false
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

    private func serverRow(_ server: Server) -> some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text(server.name)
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
                .accessibilityLabel("Forget \(server.name)")
                .accessibilityIdentifier("settings.forgetServer")
            }
        }
        .frame(minHeight: 44)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("settings.server")
    }
}

/// The room's safety code (P4.3a): the four words everyone in this epoch of the room's group
/// sees alike, browser or app, to read aloud; and the stranger alert when the group holds
/// someone the room does not.
struct SafetyCodeSheet: View {
    let code: [String]
    let strangers: Bool
    let close: () -> Void

    var body: some View {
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
        }
        .padding(Metrics.step * 6)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(Palette.chassis.color.ignoresSafeArea())
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("voice.codeSheet")
    }
}
