import HollerKeyKit
import SwiftUI

/// One person in the room, opened from the member strip (P4.3b, the page's `PersonSheet`):
/// their volume here (0 to 200%), a mute on this device, a block (audio stops both ways at the
/// voice service) and a report of what they said; and for the room's host, their hand, an
/// ask to unmute, the host handed to them, and removing them from the room. Nothing here is
/// ever text a person types (`D-1`).
struct PersonSheet: View {
    let member: RoomMember
    let screen: RoomScreen
    @Bindable var preferences: VoicePreferences
    /// The volumes or a mute changed: the engine plays them at once.
    let changed: () -> Void
    let close: () -> Void

    @State private var confirming: Confirm?
    @State private var said: String?
    @State private var busy = false

    private enum Confirm { case report, kick }

    var body: some View {
        let ref = member.ref
        let volume = Binding(
            get: { preferences.volume(for: ref) },
            set: {
                preferences.setVolume($0, for: ref)
                changed()
            })
        let muted = preferences.isMuted(ref)
        let blocked = screen.blocked.contains(ref)
        let hand = screen.handPlace(of: member)
        ScrollView {
            VStack(alignment: .leading, spacing: Metrics.step * 4) {
                HStack {
                    Text(member.callsign)
                        .font(.system(size: Metrics.textL, weight: .bold, design: .monospaced))
                        .foregroundStyle(Palette.amber.text)
                        .lineLimit(1)
                        .accessibilityAddTraits(.isHeader)
                    Spacer()
                    Button("Done", action: close)
                        .buttonStyle(SmallKey(colours: ButtonPalette.amber))
                        .accessibilityIdentifier("volume.done")
                }
                if let hand {
                    Text("Hand raised, \(hand == 1 ? "first" : "number \(hand)") in line.")
                        .font(.system(size: Metrics.textS))
                        .foregroundStyle(Palette.amber.text)
                        .accessibilityIdentifier("person.hand")
                }
                Text("Volume \(Int((volume.wrappedValue * 100).rounded()))%")
                    .font(.system(size: Metrics.textM))
                    .foregroundStyle(Palette.paper.text)
                    .accessibilityIdentifier("volume.value")
                Slider(value: volume, in: 0...2, step: 0.05)
                    .accessibilityLabel("Volume for \(member.callsign)")
                    .accessibilityValue("\(Int((volume.wrappedValue * 100).rounded())) percent")
                    .accessibilityIdentifier("volume.slider")
                HStack(spacing: Metrics.step * 2) {
                    // The kit's key, a 44-point target: a frame outside a plain button left only
                    // its text to tap (the accessibility audit, P4.3a).
                    Button("100%") { volume.wrappedValue = 1 }
                        .buttonStyle(SmallKey())
                        .accessibilityIdentifier("volume.reset")
                    Button(muted ? "Unmute here" : "Mute here") {
                        preferences.setMuted(!muted, for: ref)
                        changed()
                    }
                    .buttonStyle(SmallKey(on: muted))
                    .accessibilityAddTraits(muted ? .isSelected : [])
                    .accessibilityIdentifier("person.mute")
                    Button(blocked ? "Unblock" : "Block") {
                        act(blocked ? "Unblocked." : "Blocked: neither of you hears the other.") {
                            try await screen.setBlocked(!blocked, ref: ref)
                        }
                    }
                    .buttonStyle(SmallKey(on: blocked))
                    .disabled(busy)
                    .accessibilityAddTraits(blocked ? .isSelected : [])
                    .accessibilityIdentifier("person.block")
                }
                Text("Volume and mute are yours alone, on this device.")
                    .font(.system(size: Metrics.textS))
                    .foregroundStyle(Palette.haze.text)
                if confirming == .report {
                    confirm(
                        "Report what \(member.callsign) said? Nothing was recorded: the report names them and this room. Reports from three people in three rooms silence someone for a day.",
                        action: "Report", id: "person.reportConfirm"
                    ) {
                        act("Reported. Thank you.") { try await screen.report(ref: ref) }
                    }
                } else {
                    Button("Report") { confirming = .report }
                        .buttonStyle(SmallKey())
                        .accessibilityIdentifier("person.report")
                }
                if screen.isHost { hostPart(hand: hand) }
                if let said {
                    Text(said)
                        .font(.system(size: Metrics.textS))
                        .foregroundStyle(Palette.mist.text)
                        .accessibilityIdentifier("person.said")
                }
            }
            .padding(Metrics.step * 6)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(Palette.chassis.color.ignoresSafeArea())
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("volume.ready")
    }

    @ViewBuilder private func hostPart(hand: Int?) -> some View {
        Text("AS HOST")
            .font(.system(size: Metrics.textXS))
            .tracking(1.5)
            .foregroundStyle(Palette.mist.text)
        HStack(spacing: Metrics.step * 2) {
            if hand != nil {
                Button("Lower hand") { screen.connection.dismissHand(member: member.member) }
                    .buttonStyle(SmallKey())
                    .accessibilityIdentifier("person.lowerHand")
            }
            Button("Ask to unmute") {
                screen.connection.askUnmute(member: member.member)
                said = "Asked \(member.callsign) to unmute."
            }
            .buttonStyle(SmallKey())
            .accessibilityIdentifier("person.askUnmute")
            if screen.room?.direct != true {
                Button("Make host") {
                    screen.connection.makeHost(member: member.member)
                    close()
                }
                .buttonStyle(SmallKey())
                .accessibilityIdentifier("person.makeHost")
            }
        }
        if confirming == .kick {
            confirm(
                "Remove \(member.callsign)? They leave the room and its encryption at once, and cannot come back while it runs.",
                action: "Remove", id: "person.kickConfirm"
            ) {
                screen.connection.kick(member: member.member)
                close()
            }
        } else {
            Button("Remove from room") { confirming = .kick }
                .buttonStyle(SmallKey(colours: ButtonPalette.transmit))
                .accessibilityIdentifier("person.kick")
        }
    }

    private func confirm(_ text: String, action: String, id: String, run: @escaping () -> Void) -> some View {
        VStack(alignment: .leading, spacing: Metrics.step * 2) {
            Text(text)
                .font(.system(size: Metrics.textS))
                .foregroundStyle(Palette.paper.text)
                .fixedSize(horizontal: false, vertical: true)
            HStack(spacing: Metrics.step * 2) {
                Button(action, action: run)
                    .buttonStyle(SmallKey(colours: ButtonPalette.transmit))
                    .disabled(busy)
                    .accessibilityIdentifier(id)
                Button("Cancel") { confirming = nil }
                    .buttonStyle(SmallKey())
            }
        }
        .padding(Metrics.step * 3)
        .background(Palette.well.color, in: RoundedRectangle(cornerRadius: Metrics.radiusS))
        .accessibilityElement(children: .contain)
    }

    private func act(_ done: String, _ work: @escaping () async throws -> Void) {
        busy = true
        Task {
            do {
                try await work()
                said = done
            } catch {
                said = (error as? LocalizedError)?.errorDescription ?? "That did not work: try again."
            }
            busy = false
            confirming = nil
        }
    }
}

/// The room host's controls (P4.3b, the page's `HostSheet`): whoever waits in the lobby, to
/// admit or turn down; the raised hands in order; the lock, the waiting lobby, mute everyone,
/// and the room's mode switched live. The host sees callsigns alone (`D-1`, `D-3`).
struct HostSheet: View {
    let screen: RoomScreen
    let close: () -> Void
    @State private var said: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Metrics.step * 4) {
                HStack {
                    Text("HOST CONTROLS")
                        .font(.system(size: Metrics.textXS))
                        .tracking(1.5)
                        .foregroundStyle(Palette.mist.text)
                        .accessibilityAddTraits(.isHeader)
                    Spacer()
                    Button("Close", action: close)
                        .buttonStyle(SmallKey(colours: ButtonPalette.amber))
                        .accessibilityIdentifier("host.close")
                }
                if let room = screen.room { content(room) }
            }
            .padding(Metrics.step * 6)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(Palette.chassis.color.ignoresSafeArea())
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("host.ready")
    }

    @ViewBuilder private func content(_ room: RoomState) -> some View {
        heading("Waiting to get in")
        if room.waiting.isEmpty {
            note(room.lobby ? "Nobody is waiting." : "The waiting lobby is off: links let people straight in.")
                .accessibilityIdentifier("host.nobodyWaiting")
        } else {
            ForEach(room.waiting, id: \.ref) { one in
                row(one.callsign) {
                    Button("Admit") { screen.connection.admit(ref: one.ref) }
                        .buttonStyle(SmallKey(colours: ButtonPalette.amber))
                        .accessibilityIdentifier("host.admit")
                    Button("Decline") { screen.connection.decline(ref: one.ref) }
                        .buttonStyle(SmallKey())
                        .accessibilityIdentifier("host.decline")
                }
                .accessibilityIdentifier("host.waiting")
            }
        }
        heading("Raised hands")
        let hands = screen.hands
        if hands.isEmpty {
            note("No hands are up.")
        } else {
            ForEach(Array(hands.enumerated()), id: \.element.member) { at, one in
                row("\(at + 1)  \(one.callsign)") {
                    Button("Lower") { screen.connection.dismissHand(member: one.member) }
                        .buttonStyle(SmallKey())
                        .accessibilityIdentifier("host.lowerHand")
                }
                .accessibilityIdentifier("host.hand")
            }
        }
        heading("The room")
        HStack(spacing: Metrics.step * 2) {
            Button(room.locked ? "Locked" : "Lock") { screen.connection.lock(!room.locked) }
                .buttonStyle(SmallKey(on: room.locked, wide: true))
                .accessibilityAddTraits(room.locked ? .isSelected : [])
                .accessibilityIdentifier("host.lock")
            Button(room.lobby ? "Lobby on" : "Lobby off") { screen.connection.setLobby(!room.lobby) }
                .buttonStyle(SmallKey(on: room.lobby, wide: true))
                .accessibilityAddTraits(room.lobby ? .isSelected : [])
                .accessibilityIdentifier("host.lobby")
            Button("Mute everyone") {
                screen.connection.muteAll()
                said = "Everyone else was asked to mute."
            }
            .buttonStyle(SmallKey(wide: true))
            .accessibilityIdentifier("host.muteAll")
        }
        if !room.direct {
            HStack(spacing: Metrics.step * 2) {
                ForEach([RoomMode.walkieTalkie, .call, .meeting], id: \.self) { mode in
                    Button(RoomWords.modeName(mode)) { screen.connection.setMode(mode) }
                        .buttonStyle(SmallKey(on: room.mode == mode, wide: true))
                        .accessibilityAddTraits(room.mode == mode ? .isSelected : [])
                        .accessibilityIdentifier("host.mode.\(mode.rawValue)")
                }
            }
            .accessibilityElement(children: .contain)
            .accessibilityLabel("Mode")
        }
        if room.mode == .walkieTalkie, let floor = room.floor {
            heading("Walkie-Talkie floor")
            HStack(spacing: Metrics.step * 2) {
                Button(RoomWords.controlName(.single)) {
                    screen.connection.setFloor(.single, seconds: floor.seconds)
                }
                .buttonStyle(SmallKey(on: floor.control == .single, wide: true))
                .accessibilityAddTraits(floor.control == .single ? .isSelected : [])
                .accessibilityIdentifier("host.floor.single")
                Button(RoomWords.controlName(.open)) {
                    screen.connection.setFloor(.open, seconds: floor.seconds)
                }
                .buttonStyle(SmallKey(on: floor.control == .open, wide: true))
                .accessibilityAddTraits(floor.control == .open ? .isSelected : [])
                .accessibilityIdentifier("host.floor.open")
            }
            if floor.control == .single {
                Text("Max turn timer")
                    .font(.system(size: Metrics.textXS))
                    .foregroundStyle(Palette.mist.text)
                HStack(spacing: Metrics.step * 2) {
                    ForEach([15, 30, 60, 120], id: \.self) { seconds in
                        Button("\(seconds)s") {
                            screen.connection.setFloor(.single, seconds: seconds)
                        }
                        .buttonStyle(SmallKey(on: floor.seconds == seconds, wide: true))
                        .accessibilityAddTraits(floor.seconds == seconds ? .isSelected : [])
                        .accessibilityIdentifier("host.floor.seconds.\(seconds)")
                    }
                }
                if screen.canHostBreakIn, let holder = screen.holder {
                    Button("Priority break-in (\(holder.callsign))") {
                        screen.breakIn()
                        said = "Took the floor from \(holder.callsign)."
                        if screen.inVoice { close() }
                    }
                    .buttonStyle(SmallKey(colours: ButtonPalette.transmit, wide: true))
                    .accessibilityIdentifier("host.breakIn")
                }
            }
        }
        if let said {
            note(said).accessibilityIdentifier("host.said")
        }
    }

    private func heading(_ text: String) -> some View {
        Text(text.uppercased())
            .font(.system(size: Metrics.textXS))
            .tracking(1.5)
            .foregroundStyle(Palette.mist.text)
            .accessibilityAddTraits(.isHeader)
    }

    private func note(_ text: String) -> some View {
        Text(text)
            .font(.system(size: Metrics.textS))
            .foregroundStyle(Palette.mist.text)
    }

    private func row(_ title: String, @ViewBuilder keys: () -> some View) -> some View {
        HStack(spacing: Metrics.step * 2) {
            Text(title)
                .font(.system(size: Metrics.textS, weight: .semibold))
                .foregroundStyle(Palette.paper.text)
                .lineLimit(1)
            Spacer(minLength: 0)
            keys()
        }
        .padding(.horizontal, Metrics.step * 3)
        .frame(minHeight: 52)
        .background(Palette.raised.color, in: RoundedRectangle(cornerRadius: Metrics.radiusS))
        .accessibilityElement(children: .contain)
    }
}
