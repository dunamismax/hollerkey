import HollerKeyKit
import SwiftUI
import UIKit

/// The app's Settings (P5.3): the voice quality preset, and the device's own voice
/// diagnostics log with Copy and Clear. The log names no room, invite, callsign or key, and
/// leaves the device only when the person copies it (`D-3`).
struct SettingsView: View {
    @Bindable var preferences: VoicePreferences
    let diary: VoiceDiary
    let close: () -> Void

    @State private var copied = false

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
                } header: {
                    Text("Voice")
                } footer: {
                    Text(
                        "What your voice is sent at. Low data suits a slow or metered network; Studio sounds best. A Walkie-Talkie channel's Standard is 48 kbps."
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
}

/// The volume this person gives someone they hear, from 0 to 200%, kept on the device.
struct VolumeSheet: View {
    let callsign: String
    let ref: String
    @Bindable var preferences: VoicePreferences
    let changed: () -> Void
    let close: () -> Void

    var body: some View {
        let volume = Binding(
            get: { preferences.volume(for: ref) },
            set: {
                preferences.setVolume($0, for: ref)
                changed()
            })
        VStack(alignment: .leading, spacing: Metrics.step * 4) {
            Text(callsign)
                .font(.system(size: Metrics.textL, weight: .bold, design: .monospaced))
                .foregroundStyle(Palette.amber.text)
            Text("Volume \(Int((volume.wrappedValue * 100).rounded()))%")
                .font(.system(size: Metrics.textM))
                .foregroundStyle(Palette.paper.text)
                .accessibilityIdentifier("volume.value")
            Slider(value: volume, in: 0...2, step: 0.05)
                .accessibilityLabel("Volume for \(callsign)")
                .accessibilityValue("\(Int((volume.wrappedValue * 100).rounded())) percent")
                .accessibilityIdentifier("volume.slider")
            HStack {
                // The kit's key, a 44-point target: a frame outside a plain button left only
                // its text to tap (the accessibility audit, P4.3a).
                Button("100%") { volume.wrappedValue = 1 }
                    .buttonStyle(SmallKey())
                    .accessibilityIdentifier("volume.reset")
                Spacer()
                Button("Done", action: close)
                    .buttonStyle(SmallKey(colours: ButtonPalette.amber))
                    .accessibilityIdentifier("volume.done")
            }
            Text("Only you hear this change, and only on this device.")
                .font(.system(size: Metrics.textS))
                .foregroundStyle(Palette.haze.text)
        }
        .padding(Metrics.step * 6)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(Palette.chassis.color.ignoresSafeArea())
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("volume.ready")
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
