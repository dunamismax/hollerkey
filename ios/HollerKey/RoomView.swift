import AVKit
import HollerKeyKit
import SwiftUI

/// The room screen (P4.3a): the page's Walkie-Talkie screen (P3.2) as the app has it, and a
/// Call or a Meeting made from the console in the same screen with a mute key in the talk
/// key's place (their full screen is P4.3b). Top to bottom: the room's name and Leave; the
/// status panel (TX, RX, Standby and Busy lamps and one line saying who is on the air); the
/// talk key in its floor-timer ring, with the meter and the seconds left; the voice
/// controls; and the member strip. The status panel, the key's box, the controls and the
/// strip each keep one size, so the key and the controls under the thumb never move when
/// people join, key up or leave (`D-10`). On a wide screen (an iPad, a phone on its side) the
/// key and its controls stand in a column beside the status and the members.
struct RoomView: View {
    let link: RoomLink
    let connection: RoomConnection
    let dial: ChannelDial
    let switchChannel: (RoomLink) -> Void
    let leave: () -> Void
    let done: () -> Void
    /// Made once for the connection (SwiftUI keeps the first; the app gives each connection
    /// its own view by identity), and fed every room message from `onAppear`.
    @State private var screen: RoomScreen

    init(
        link: RoomLink, connection: RoomConnection, voice: @autoclosure () -> any VoiceEngine,
        dial: ChannelDial, switchChannel: @escaping (RoomLink) -> Void,
        leave: @escaping () -> Void, done: @escaping () -> Void
    ) {
        self.link = link
        self.connection = connection
        self.dial = dial
        self.switchChannel = switchChannel
        self.leave = leave
        self.done = done
        let engine = voice()
        _screen = State(
            initialValue: RoomScreen(
                connection: connection, voice: engine, cue: { RadioCues.shared.play($0, voice: engine) },
                feel: { Haptics.shared.play($0) }))
        _invites = State(initialValue: RoomInvites(link: link, api: connection.client, dial: dial))
    }

    /// The Invite Sheet's links and codes (P4.3c), kept while the room is open: the host's
    /// new link replaces the room's for Copy as for the sheet.
    @State private var invites: RoomInvites
    @State private var showInvite = false
    @State private var showDial = false

    @State private var reader = TalkKeyReader()
    @State private var copied = false
    @State private var showPassphrase = false
    @State private var showAudio = false
    /// The person whose sheet is open, from the member strip or speaker stage.
    @State private var tuning: RoomMember?
    @State private var showCode = false
    @State private var showHost = false
    @Environment(\.scenePhase) private var scenePhase
    private let preferences = HollerKeyApp.preferences
    private let audioSession = HollerKeyApp.audioSession

    var body: some View {
        Group {
            if let end = connection.ended {
                endedView(end)
            } else if let room = connection.room {
                GeometryReader { geometry in
                    let size = geometry.size
                    // Side by side when wider than tall and either wide enough or too short for
                    // the stack (about 610 points): an iPhone held sideways, an iPad's Stage
                    // Manager window down to 600 by 480 (LayoutUITests, P4.3a).
                    if size.width > size.height && (size.width >= 640 || size.height < 610) {
                        HStack(alignment: .top, spacing: Metrics.step * 6) {
                            VStack(spacing: Metrics.step * 3) {
                                header(room)
                                status
                                if screen.inVoice && !screen.walkie {
                                    speakerStage(room).frame(maxHeight: .infinity)
                                    memberSummary(room)
                                } else {
                                    members(room)
                                    Spacer(minLength: 0)
                                }
                            }
                            .frame(maxWidth: .infinity)
                            VStack(spacing: Metrics.step * 3) {
                                Spacer(minLength: 0)
                                if !screen.inVoice || screen.walkie {
                                    key(room)
                                }
                                controls(room)
                            }
                            .frame(width: Self.keyColumn(width: size.width))
                        }
                        .accessibilityElement(children: .contain)
                        .accessibilityIdentifier("room.wide")
                    } else {
                        VStack(spacing: Metrics.step * 3) {
                            header(room)
                            status
                            if screen.inVoice && !screen.walkie {
                                speakerStage(room).frame(maxHeight: .infinity)
                                controls(room)
                                memberSummary(room)
                            } else {
                                key(room).frame(maxHeight: .infinity)
                                controls(room)
                                members(room)
                            }
                        }
                        .frame(maxWidth: 560)
                        .frame(maxWidth: .infinity)
                    }
                }
            } else {
                joiningView
            }
        }
        .padding(Metrics.step * 4)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(Palette.chassis.color.ignoresSafeArea())
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("room.ready")
        .onAppear {
            let screen = screen
            HollerKeyApp.actions.register(screen: screen)
            connection.onMessage = { [weak screen] message in screen?.heard(message) }
            if let room = connection.room { screen.heard(.room(RoomMessage(room: room))) }
            screen.syncBackground()
            reader.start(down: { screen.keyDown($0) }, up: { screen.keyUp($0) })
        }
        .onDisappear {
            reader.stop()
            HollerKeyApp.headset.deactivate()
            HollerKeyApp.actions.unregister(screen: screen)
            screen.lift()
        }
        .onChange(of: connection.status) { _, status in
            if status == .closed { screen.socketLost() }
        }
        .onChange(of: screen.voice.phase) { _, phase in
            screen.syncBackground()
            if phase == .inVoice {
                let screen = screen
                HollerKeyApp.headset.activate(walkie: screen.walkie) { [weak screen] in
                    screen?.headsetToggle()
                }
            } else if phase == .out {
                HollerKeyApp.headset.deactivate()
            }
        }
        .onChange(of: screen.walkie) { _, walkie in
            HollerKeyApp.headset.update(walkie: walkie)
        }
        .onChange(of: scenePhase) { _, phase in
            // Release any held screen/keyboard key when leaving the foreground, while keeping
            // voice, the room socket, and any deliberate latched/headset/Action Button state
            // alive via UIBackgroundModes: ["audio"] (P5.4).
            if phase != .active {
                reader.cancel()
                screen.release()
            }
            if phase == .background { (screen.voice as? NativeVoice)?.backgrounded() }
        }
        // The preset's bitrate, a Walkie-Talkie channel's standard lower than a call's.
        .task(id: "\(preferences.preset.rawValue) \(screen.walkie)") {
            (screen.voice as? NativeVoice)?.setBitrate(preferences.preset.bitrate(walkie: screen.walkie))
        }
        // A stranger in the group: the key lets go, as the page's does, and the code opens.
        .onChange(of: screen.voice.strangers) { _, strangers in
            if strangers {
                screen.lift()
                showCode = true
            }
        }
        .sheet(isPresented: $showCode) {
            SafetyCodeSheet(code: screen.voice.code, strangers: screen.voice.strangers, telemetry: screen.voice.telemetry) {
                showCode = false
            }
            .presentationDetents([.medium, .large])
        }
        .sheet(item: $tuning) { member in
            PersonSheet(
                member: member, screen: screen, preferences: preferences,
                changed: { (screen.voice as? NativeVoice)?.applyVolumes() }, close: { tuning = nil }
            )
            .presentationDetents(screen.isHost ? [.large] : [.medium, .large])
        }
        .sheet(isPresented: $showInvite) {
            if let room = connection.room {
                InviteSheet(room: room, invites: invites, host: screen.isHost) { showInvite = false }
                    .presentationDetents([.large])
            }
        }
        .sheet(isPresented: $showHost) {
            HostSheet(screen: screen) { showHost = false }
                .presentationDetents([.large])
        }
        .sheet(isPresented: $showAudio) {
            RoomAudioSheet(
                screen: screen,
                preferences: preferences,
                audioSession: audioSession,
                showListenToggle: screen.room?.mode == .meeting
            ) {
                showAudio = false
            }
            .presentationDetents([.medium, .large])
        }
        .sheet(isPresented: $showDial) {
            RoomDialSheet(channels: otherDialChannels) { target in
                showDial = false
                screen.leaveVoice()
                switchChannel(target)
            } close: {
                showDial = false
            }
            .presentationDetents([.medium, .large])
        }
        // A sheet about someone who has gone, or host controls no longer this guest's, closes.
        .onChange(of: connection.room?.members.map(\.ref) ?? []) { _, refs in
            if let tuning, !refs.contains(tuning.ref) { self.tuning = nil }
        }
        .onChange(of: screen.isHost) { _, host in
            if !host { showHost = false }
        }
        .task { await screen.loadRelations() }
        #if DEBUG
            // `HOLLERKEY_SHEET=invite` opens the Invite Sheet once the room is in, and
            // `HOLLERKEY_INVITE_DO=make,spoken,save,rotate,plain` presses its keys in order, for a
            // check by hand in the Simulator, which only an attended session can tap (P4.3c).
            .task(id: connection.room?.id) {
                let environment = ProcessInfo.processInfo.environment
                guard environment["HOLLERKEY_SHEET"] == "invite", let room = connection.room else { return }
                showInvite = true
                for action in (environment["HOLLERKEY_INVITE_DO"] ?? "").split(separator: ",") {
                    try? await Task.sleep(for: .milliseconds(600))
                    switch action {
                    case "make": await invites.makeLink(room: room.id)
                    case "spoken": await invites.makeSpokenCode(room: room.id)
                    case "save": invites.saveToDial(room: room)
                    case "rotate": await invites.rotate(room: room.id)
                    case "plain": invites.withSecret = false
                    default: break
                    }
                }
            }
        #endif
    }

    /// The wide layout's key column: 360 points, less in a narrow window, so the status and
    /// the members keep 220.
    static func keyColumn(width: CGFloat) -> CGFloat {
        min(360, max(300, width - 220 - Metrics.step * 6))
    }

    // MARK: - The parts

    /// Other saved channels on this device's Channel Dial, excluding the current room (`P5B.3`).
    private var otherDialChannels: [(slot: Int, preset: ChannelPreset, target: RoomLink)] {
        dial.presets.enumerated().compactMap { slot, preset in
            guard let preset, let target = preset.link else { return nil }
            if target.server == link.server && target.code == link.code { return nil }
            return (slot, preset, target)
        }
    }

    /// The server host shown under the channel name: `link.server.name`, or in a debug
    /// screenshot capture (`HOLLERKEY_DISPLAY_ORIGIN`) the public host (`hollerkey.com`).
    private var shownServerName: String {
        #if DEBUG
            if let text = ProcessInfo.processInfo.environment["HOLLERKEY_DISPLAY_ORIGIN"],
               let display = Server(origin: text)
            {
                return display.name
            }
        #endif
        return link.server.name
    }

    private func header(_ room: RoomState) -> some View {
        let alone = room.members.count == 1
        return HStack(spacing: Metrics.step * 2) {
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: Metrics.step * 2) {
                    Text(room.name)
                        .font(.system(size: Metrics.textL, weight: .bold, design: .monospaced))
                        .foregroundStyle(Palette.amber.text)
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                        .accessibilityAddTraits(.isHeader)
                        .accessibilityIdentifier("room.name")
                    if link.secret != .none || !screen.passphrase.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                        ArtView(named: "lock")
                            .frame(width: 16, height: 16)
                            .accessibilityLabel("Locked with a Room Secret")
                            .accessibilityIdentifier("room.locked")
                    }
                }
                Text("\(RoomWords.roomKind(room)) on \(shownServerName)")
                    .font(.system(size: Metrics.textS))
                    .foregroundStyle(Palette.haze.text)
                    .lineLimit(1)
                    .accessibilityIdentifier("room.kind")
            }
            Spacer(minLength: 0)
            if screen.isHost {
                Button("Host") { showHost = true }
                    .buttonStyle(SmallKey(on: !room.waiting.isEmpty))
                    .fixedSize(horizontal: true, vertical: false)
                    .accessibilityLabel("Host controls")
                    .accessibilityValue(waitingValue)
                    .accessibilityIdentifier("room.host")
            }
            if !otherDialChannels.isEmpty {
                Button("Dial") { showDial = true }
                    .buttonStyle(SmallKey())
                    .fixedSize(horizontal: true, vertical: false)
                    .accessibilityLabel("Channel dial")
                    .accessibilityIdentifier("room.dial")
            }
            Button {
                showInvite = true
            } label: {
                ViewThatFits(in: .horizontal) {
                    glyphLabel("Invite", "link")
                    ArtView(named: "link").frame(width: 16, height: 16)
                }
            }
            .buttonStyle(SmallKey(colours: alone ? ButtonPalette.amber : ButtonPalette.slate))
            .fixedSize(horizontal: true, vertical: false)
            .accessibilityLabel("Invite")
            .accessibilityIdentifier("room.invite")
            Button("Leave") {
                screen.leaveVoice()
                leave()
            }
            .buttonStyle(SmallKey())
            .fixedSize(horizontal: true, vertical: false)
            .accessibilityIdentifier("room.leave")
        }
    }

    /// The lamps, unified Encrypted · Signal pill, and one line: fixed height, so it never pushes the key.
    private var status: some View {
        HStack(alignment: .center, spacing: Metrics.step * 2) {
            VStack(alignment: .leading, spacing: Metrics.step * 2) {
                // In a narrow column the lamps take two rows, inside the panel's fixed height.
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: Metrics.step * 3.5) {
                        lamp("TX", lit: screen.transmitting, colour: Palette.transmit, id: "lamp.tx")
                        lamp("RX", lit: screen.receiving, colour: Palette.signal, id: "lamp.rx")
                        lamp("Standby", lit: screen.standby, colour: Palette.amber, id: "lamp.standby")
                        lamp("Busy", lit: screen.busy, colour: Palette.transmit, id: "lamp.busy")
                    }
                    VStack(alignment: .leading, spacing: Metrics.step * 2) {
                        HStack(spacing: Metrics.step * 3) {
                            lamp("TX", lit: screen.transmitting, colour: Palette.transmit, id: "lamp.tx")
                            lamp("RX", lit: screen.receiving, colour: Palette.signal, id: "lamp.rx")
                        }
                        HStack(spacing: Metrics.step * 3) {
                            lamp("Standby", lit: screen.standby, colour: Palette.amber, id: "lamp.standby")
                            lamp("Busy", lit: screen.busy, colour: Palette.transmit, id: "lamp.busy")
                        }
                    }
                }
                .font(.system(size: Metrics.textXS))
                .tracking(1.5)
                .foregroundStyle(Palette.mist.text)
                if let problem = problem {
                    Text(problem)
                        .font(.system(size: Metrics.textS))
                        .foregroundStyle(Palette.transmit.text)
                        .lineLimit(2)
                        .accessibilityIdentifier("room.problem")
                } else if let notice = connection.notice {
                    Text(notice.text)
                        .font(.system(size: Metrics.textS))
                        .foregroundStyle(Palette.amberLight.text)
                        .lineLimit(2)
                        .accessibilityIdentifier("room.notice")
                } else {
                    Text(screen.callout)
                        .font(.system(size: Metrics.textM, weight: .semibold))
                        .foregroundStyle(Palette.paper.text)
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                        .accessibilityIdentifier("room.callout")
                }
            }
            Spacer(minLength: 0)
            if screen.inVoice {
                Button {
                    showCode = true
                } label: {
                    HStack(spacing: Metrics.step) {
                        ArtView(named: "shield")
                            .frame(width: 14, height: 14)
                            .colorMultiply(screen.voice.strangers ? Palette.transmit.color : Palette.signal.color)
                            .accessibilityHidden(true)
                        Text(screen.voice.strangers ? "Alert" : "E2EE")
                            .font(.system(size: Metrics.textXS, weight: .semibold, design: .monospaced))
                    }
                }
                .buttonStyle(
                    SmallKey(
                        colours: screen.voice.strangers ? ButtonPalette.transmit : ButtonPalette.slate,
                        on: screen.voice.strangers
                    )
                )
                .accessibilityLabel("Safety code")
                .accessibilityValue(screen.voice.code.joined(separator: " "))
                .accessibilityIdentifier("voice.code")
            }
        }
        .padding(.horizontal, Metrics.step * 3)
        .frame(maxWidth: .infinity, minHeight: 88, maxHeight: 88, alignment: .leading)
        .background(Palette.panel.color, in: RoundedRectangle(cornerRadius: Metrics.radiusM))
        .overlay(
            RoundedRectangle(cornerRadius: Metrics.radiusM)
                .stroke(
                    LinearGradient(
                        colors: [.white.opacity(0.14), .white.opacity(0.04)],
                        startPoint: .top,
                        endPoint: .bottom
                    ),
                    lineWidth: 1
                )
        )
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Status")
    }

    /// The stranger alert, as the page says it.
    static let strangers =
        "Someone in this room’s encryption is not in the room. Your microphone is held. Check the safety code aloud."

    /// A voice failure, or the connection lost: said in words on the screen, never only logged.
    private var problem: String? {
        if connection.status == .closed { return "Connection lost. Trying again…" }
        if screen.voice.strangers { return Self.strangers }
        return screen.voice.failure
    }

    private func lamp(_ name: String, lit: Bool, colour: RGB, id: String) -> some View {
        HStack(spacing: 6) {
            Lamp(lit: lit, colour: colour)
            Text(name.uppercased())
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(name)
        .accessibilityValue(lit ? "On" : "Off")
        .accessibilityIdentifier(id)
    }

    private func key(_ room: RoomState) -> some View {
        VStack(spacing: Metrics.step * 2.5) {
            TimelineView(.periodic(from: .now, by: 0.25)) { context in
                TalkKeyView(screen: screen, left: screen.turnLeft(at: context.date))
            }
            .frame(width: 216, height: 216)
            if !screen.inVoice {
                HStack(spacing: Metrics.step * 1.5) {
                    ArtView(named: "shield")
                        .frame(width: 14, height: 14)
                        .colorMultiply(Palette.signal.color)
                        .accessibilityHidden(true)
                    Text("End-to-end encrypted · no server can hear you")
                        .font(.system(size: Metrics.textXS))
                        .foregroundStyle(Palette.mist.text)
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                }
                .frame(height: 24)
            } else {
                HStack(spacing: Metrics.step * 3) {
                    Meter(level: screen.voice.level)
                    TimelineView(.periodic(from: .now, by: 0.25)) { context in
                        Text(screen.secondsLeft(at: context.date).map { "\($0)s" } ?? "--")
                            .font(.system(size: Metrics.textS, design: .monospaced))
                            .foregroundStyle(Palette.amber.text)
                            .frame(width: 64)
                            .padding(.vertical, 2)
                            .background(Palette.well.color, in: RoundedRectangle(cornerRadius: Metrics.radiusS))
                            .overlay(
                                RoundedRectangle(cornerRadius: Metrics.radiusS)
                                    .stroke(.white.opacity(0.08), lineWidth: 1)
                            )
                            .accessibilityLabel(
                                screen.secondsLeft(at: context.date).map { "\($0) seconds left" } ?? "Nobody on the air"
                            )
                            .accessibilityIdentifier("talk.timer")
                    }
                }
                .frame(height: 24)
            }
        }
    }

    /// Purpose-built live Speaker Stage for Group Calls and Group Meetings (`P5B.2`).
    private func speakerStage(_ room: RoomState) -> some View {
        let people = screen.stageMembers
        let minCardWidth: CGFloat = people.count <= 4 ? 150 : 124
        return VStack(spacing: Metrics.step * 2) {
            ScrollView {
                LazyVGrid(
                    columns: [GridItem(.adaptive(minimum: minCardWidth), spacing: Metrics.step * 2.5)],
                    spacing: Metrics.step * 2.5
                ) {
                    ForEach(people) { member in
                        let you = member.ref == connection.guest?.ref
                        SpeakerCard(
                            member: member, you: you, host: member.member == room.host,
                            badge: RoomWords.memberBadge(screen.voiceState(of: member)),
                            volume: you ? nil : preferences.volume(for: member.ref),
                            hand: screen.handPlace(of: member),
                            mutedHere: !you && preferences.isMuted(member.ref),
                            blocked: screen.blocked.contains(member.ref),
                            speaking: screen.isSpeaking(member)
                        )
                        .onTapGesture { if !you { tuning = member } }
                        .accessibilityAddTraits(you ? [] : .isButton)
                        .accessibilityHint(
                            you
                                ? ""
                                : "Their volume, mute, block and report\(screen.isHost ? ", and your host controls for them" : "")."
                        )
                    }
                }
                .padding(.vertical, Metrics.step)
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("room.stage")
            Meter(level: screen.voice.level)
                .frame(height: 20)
        }
    }

    private func controls(_ room: RoomState) -> some View {
        VStack(spacing: Metrics.step * 2) {
            if !screen.inVoice {
                HStack(spacing: Metrics.step * 2) {
                    Button {
                        Task { await screen.joinVoice(microphone: false) }
                    } label: {
                        glyphLabel("Listen only", "listen")
                    }
                    .buttonStyle(SmallKey(wide: true))
                    .disabled(screen.joining)
                    .accessibilityIdentifier("voice.listen")
                    if room.mode == .meeting {
                        handKey(stacked: false)
                    } else if room.members.count == 1 {
                        Button(copied ? "Copied" : "Copy link") {
                            UIPasteboard.general.url = invites.link.url()
                            copied = true
                            Task {
                                try? await Task.sleep(for: .seconds(2))
                                copied = false
                            }
                        }
                        .buttonStyle(SmallKey())
                        .accessibilityIdentifier("room.quickCopy")
                    }
                    if link.secret == .none {
                        Button {
                            showPassphrase.toggle()
                        } label: {
                            glyphLabel("Passphrase", "lock")
                        }
                        .buttonStyle(SmallKey(on: showPassphrase))
                        .accessibilityLabel("Have a passphrase?")
                        .accessibilityIdentifier("voice.passphraseToggle")
                    }
                }
                if link.secret == .none && showPassphrase {
                    SecureField("Enter room passphrase", text: $screen.passphrase)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .submitLabel(.done)
                        .padding(.horizontal, Metrics.step * 2.5)
                        .frame(minHeight: 44)
                        .background(Palette.well.color, in: RoundedRectangle(cornerRadius: Metrics.radiusS))
                        .overlay(
                            RoundedRectangle(cornerRadius: Metrics.radiusS)
                                .stroke(Palette.bezel.color.opacity(0.65), lineWidth: 1)
                        )
                        .foregroundStyle(Palette.paper.text)
                        .accessibilityLabel("Room passphrase")
                        .accessibilityIdentifier("voice.passphrase")
                }
            } else {
                // Calm, fixed-coordinate 4-control thumb dock (`P5B.2`).
                HStack(spacing: Metrics.step * 2) {
                    if screen.walkie {
                        control(
                            screen.voice.deafened ? "Hear" : "Deafen", "deafen",
                            on: screen.voice.deafened, id: "voice.deafen"
                        ) {
                            screen.toggleDeafen()
                        }
                        control(
                            screen.voice.listening ? "Talk" : "Listen", "listen",
                            on: screen.voice.listening, id: "voice.listening"
                        ) {
                            screen.toggleListening()
                        }
                        outputKey
                        control(
                            screen.toggle ? "Tap" : "Hold", "radio",
                            on: screen.toggle, id: "voice.talkMode"
                        ) {
                            screen.toggle.toggle()
                        }
                    } else {
                        Button {
                            screen.toggleMute()
                        } label: {
                            glyphLabel(
                                screen.voice.muted ? "Unmute" : "Mute",
                                screen.voice.muted ? "mic-off" : "mic"
                            )
                            .labelStyle(StackedLabel())
                        }
                        .buttonStyle(
                            SmallKey(
                                colours: screen.voice.muted ? ButtonPalette.transmit : ButtonPalette.slate,
                                on: screen.voice.muted,
                                wide: true
                            )
                        )
                        .disabled(screen.voice.listening)
                        .accessibilityLabel(screen.voice.muted ? "Unmute" : "Mute")
                        .accessibilityAddTraits(screen.voice.muted ? .isSelected : [])
                        .accessibilityIdentifier("voice.mute")
                        control(
                            screen.voice.deafened ? "Hear" : "Deafen", "deafen",
                            on: screen.voice.deafened, id: "voice.deafen"
                        ) {
                            screen.toggleDeafen()
                        }
                        if room.mode == .meeting {
                            handKey(stacked: true)
                        } else {
                            control(
                                screen.voice.listening ? "Talk" : "Listen", "listen",
                                on: screen.voice.listening, id: "voice.listening"
                            ) {
                                screen.toggleListening()
                            }
                        }
                        outputKey
                    }
                }
                HStack(spacing: Metrics.step * 2) {
                    if screen.canHostBreakIn {
                        Button("Break in") { screen.breakIn() }
                            .buttonStyle(SmallKey(colours: ButtonPalette.transmit))
                            .accessibilityIdentifier("room.breakIn")
                    } else if screen.walkie && !screen.latched && !screen.toggle && !screen.voice.listening {
                        Text("Slide up to latch")
                            .font(.system(size: Metrics.textXS))
                            .foregroundStyle(Palette.haze.text)
                    }
                    #if DEBUG
                        // Who the app hears, for ios/voice-crossplay.sh (P5.6a): not drawn.
                        Text(screen.voice.heardSummary.isEmpty ? "none" : screen.voice.heardSummary)
                            .font(.system(size: 1))
                            .foregroundStyle(.clear)
                            .frame(width: 1, height: 1)
                            .accessibilityIdentifier("voice.heard")
                    #endif
                    Spacer(minLength: 0)
                    Button("Disconnect voice") { screen.leaveVoice() }
                        .buttonStyle(SmallKey())
                        .accessibilityIdentifier("voice.leave")
                }
            }
        }
        .frame(height: 44 * 2 + Metrics.step * 2, alignment: .top)
    }

    private var outputKey: some View {
        Button {
            showAudio = true
        } label: {
            Label {
                Text(audioSession.route.label)
                    .lineLimit(1)
            } icon: {
                Image(systemName: Self.routeIcon(audioSession.route))
                    .font(.system(size: 15, weight: .semibold))
            }
            .labelStyle(StackedLabel())
        }
        .buttonStyle(SmallKey(wide: true))
        .accessibilityLabel("Audio output: \(audioSession.route.label)")
        .accessibilityIdentifier("voice.output")
    }

    static func routeIcon(_ route: AudioRoute) -> String {
        switch route {
        case .speaker: "speaker.wave.2.fill"
        case .receiver: "phone.fill"
        case .bluetooth: "airpodspro"
        case .headphones: "headphones"
        case .other: "speaker.wave.2"
        }
    }

    /// The raised hand (P4.3b): in the row of voice controls in voice, beside the join keys
    /// out of it, since a hand needs no voice, as the page's.
    private func handKey(stacked: Bool) -> some View {
        Button {
            screen.toggleHand()
        } label: {
            if stacked {
                glyphLabel(screen.handRaised ? "Lower" : "Hand", "hand").labelStyle(StackedLabel())
            } else {
                glyphLabel(screen.handRaised ? "Lower hand" : "Raise hand", "hand")
            }
        }
        .buttonStyle(SmallKey(on: screen.handRaised, wide: stacked))
        .accessibilityLabel(screen.handRaised ? "Lower your hand" : "Raise your hand")
        .accessibilityAddTraits(screen.handRaised ? .isSelected : [])
        .accessibilityIdentifier("room.hand")
    }

    /// How many wait in the lobby, for the Host key's VoiceOver value.
    private var waitingValue: String {
        let waiting = screen.room?.waiting.count ?? 0
        return waiting == 0 ? "" : waiting == 1 ? "1 waiting" : "\(waiting) waiting"
    }

    private func control(_ title: String, _ glyph: String, on: Bool, id: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            glyphLabel(title, glyph).labelStyle(StackedLabel())
        }
        .buttonStyle(SmallKey(on: on, wide: true))
        .accessibilityAddTraits(on ? .isSelected : [])
        .accessibilityIdentifier(id)
    }

    private func glyphLabel(_ title: String, _ glyph: String) -> some View {
        Label {
            Text(title)
        } icon: {
            ArtView(named: glyph).frame(width: 16, height: 16).accessibilityHidden(true)
        }
    }

    /// Slim summary bar shown when the Speaker Stage already displays everyone in the center.
    private func memberSummary(_ room: RoomState) -> some View {
        HStack(spacing: Metrics.step * 2) {
            Text(RoomWords.hereCount(room.members.count, of: room.capacity).uppercased())
                .accessibilityLabel(RoomWords.hereCount(room.members.count, of: room.capacity))
                .accessibilityIdentifier("room.count")
            Tag(RoomWords.roomKind(room))
            Tag(RoomWords.keepName(persistent: room.persistent))
            Spacer(minLength: 0)
        }
        .font(.system(size: Metrics.textXS))
        .tracking(1.5)
        .foregroundStyle(Palette.mist.text)
    }

    /// Who is here: one strip, its height fixed, scrolling sideways.
    private func members(_ room: RoomState) -> some View {
        VStack(alignment: .leading, spacing: Metrics.step) {
            HStack(spacing: Metrics.step * 2) {
                Text(RoomWords.hereCount(room.members.count, of: room.capacity).uppercased())
                    .accessibilityLabel(RoomWords.hereCount(room.members.count, of: room.capacity))
                    .accessibilityIdentifier("room.count")
                Tag(RoomWords.roomKind(room))
                Tag(RoomWords.keepName(persistent: room.persistent))
            }
            .font(.system(size: Metrics.textXS))
            .tracking(1.5)
            .foregroundStyle(Palette.mist.text)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: Metrics.step * 2) {
                    ForEach(room.members) { member in
                        let you = member.ref == connection.guest?.ref
                        MemberChip(
                            member: member, you: you, host: member.member == room.host,
                            holder: room.floor?.holder == member.member,
                            badge: RoomWords.memberBadge(screen.voiceState(of: member)),
                            volume: you ? nil : preferences.volume(for: member.ref),
                            hand: screen.handPlace(of: member),
                            mutedHere: !you && preferences.isMuted(member.ref),
                            blocked: screen.blocked.contains(member.ref),
                            speaking: screen.isSpeaking(member)
                        )
                        .onTapGesture { if !you { tuning = member } }
                        .accessibilityAddTraits(you ? [] : .isButton)
                        .accessibilityHint(you ? "" : "Their volume, mute, block and report\(screen.isHost ? ", and your host controls for them" : "").")
                    }
                }
            }
            .accessibilityIdentifier("room.members")
        }
        .frame(maxWidth: .infinity, minHeight: 76, maxHeight: 76, alignment: .topLeading)
    }

    private var joiningView: some View {
        HStack(spacing: Metrics.step * 2) {
            Lamp(lit: true, colour: Palette.amber)
            Text(
                connection.status == .closed
                    ? "Connection lost. Trying again…"
                    : connection.waiting != nil ? "Waiting for the host to let you in…" : "Tuning in…")
                .foregroundStyle(Palette.mist.text)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("room.joining")
    }

    @ViewBuilder private func endedView(_ end: RoomEnd) -> some View {
        VStack(spacing: Metrics.step * 4) {
            Text(Self.words(end))
                .foregroundStyle(Palette.paper.text)
                .multilineTextAlignment(.center)
                .accessibilityIdentifier("room.ended")
            Button("Back to the console", action: done)
                .buttonStyle(KitButton(colours: ButtonPalette.amber))
                .frame(maxWidth: 360)
                .accessibilityIdentifier("room.done")
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    static func words(_ end: RoomEnd) -> String {
        switch end {
        case .left: "You left the room."
        case .closed: "The room has closed."
        case let .notFound(text), let .full(text), let .unauthorized(text), let .removed(text): text
        }
    }
}

/// The talk key in its ring (P4.3a): held to talk, slid up to latch, tapped on and off in
/// Tap mode, and in a Call or a Meeting a tap mutes and unmutes. Out of voice a tap joins.
/// The ring is the floor's timer: what is left of the holder's turn, red in its last ten
/// seconds. The key keeps one size in every state, and nothing on it moves (`D-10`): its
/// states are colour and glow.
struct TalkKeyView: View {
    let screen: RoomScreen
    /// What is left of the holder's turn, 0 to 1.
    let left: Double

    /// How far up the key a finger slides to latch it, in points (the page's `LATCH_PX`).
    static let latchDistance: CGFloat = 56

    @State private var touch: Touch?
    @GestureState private var pressing = false

    private struct Touch {
        /// The touch started by turning a latched or Tap-mode key off, or joining: its lift does nothing.
        var spent: Bool
    }

    private var colours: (face: RGB, ring: RGB, label: RGB) {
        if screen.transmitting { return (Palette.transmitDark, Palette.transmit, Palette.white) }
        if screen.busy { return (Palette.transmitDeep, Palette.transmit, Palette.transmit) }
        if screen.receiving { return (Palette.signalDeep, Palette.signal, Palette.signal) }
        if !screen.inVoice || !screen.walkie { return (Palette.raised, Palette.bezel, Palette.paper) }
        return (Palette.amberDeep, Palette.amber, Palette.amberLight)
    }

    var body: some View {
        let label = screen.keyLabel
        let colours = colours
        ZStack {
            Circle().stroke(Palette.bezel.color.opacity(0.3), lineWidth: 4)
            Circle()
                .trim(from: 0, to: left)
                .stroke(
                    left > 0 && (screen.secondsLeft(at: .now) ?? 99) <= 10 ? Palette.transmit.color : Palette.amber.color,
                    style: StrokeStyle(lineWidth: 4, lineCap: .round)
                )
                .rotationEffect(.degrees(-90))
                .accessibilityHidden(true)
            Circle()
                .fill(colours.face.color)
                .overlay(Circle().stroke(colours.ring.color, lineWidth: 3))
                .shadow(color: screen.transmitting ? Palette.transmit.color.opacity(0.7) : .clear, radius: 18)
                .padding(16)
            VStack(spacing: 2) {
                Text(label.top)
                    .font(.system(size: Metrics.textXL, weight: .heavy, design: .monospaced))
                Text(label.small)
                    .font(.system(size: Metrics.textS, weight: .semibold))
            }
            .foregroundStyle(colours.label.color)
        }
        .contentShape(Circle())
        .gesture(
            DragGesture(minimumDistance: 0)
                .updating($pressing) { _, state, _ in state = true }
                .onChanged { value in
                    if touch == nil { touch = Touch(spent: began()) }
                    if let touch, !touch.spent, !screen.latched, -value.translation.height > Self.latchDistance {
                        screen.latch()
                    }
                }
                .onEnded { _ in finishTouch() }
        )
        .onChange(of: pressing) { _, active in
            if !active { finishTouch() }
        }
        .onChange(of: screen.joining) { _, joining in
            if joining && !pressing { finishTouch() }
        }
        .onChange(of: screen.inVoice) { _, _ in
            if !pressing { finishTouch() }
        }
        .onDisappear { finishTouch() }
        .disabled(screen.joining)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Talk key: \(label.top), \(label.small)")
        .accessibilityHint(hint)
        .accessibilityAddTraits(.isButton)
        .accessibilityAddTraits(screen.transmitting ? .isSelected : [])
        .accessibilityAction { activate() }
        .accessibilityIdentifier("talk.key")
    }

    private var hint: String {
        if !screen.inVoice { return "Joins the room's voice with your microphone." }
        if !screen.walkie { return "Mutes and unmutes your microphone." }
        return "Hold to talk, or slide up the key to latch it. Space or V held talks from a keyboard. With VoiceOver, activate to key up or let go."
    }

    /// A finger came down: true when that touch has done its work already.
    private func began() -> Bool {
        if !screen.inVoice {
            Task { await screen.joinVoice(microphone: true) }
            return true
        }
        if !screen.walkie {
            screen.toggleMute()
            return true
        }
        if screen.latched || screen.toggle {
            screen.tap()
            return true
        }
        screen.press()
        return false
    }

    /// Cleans up an active touch on lift or SwiftUI gesture cancellation (e.g. `.disabled(true)`
    /// while joining voice, an incoming alert, or leaving the screen).
    private func finishTouch() {
        if let touch, !touch.spent { screen.release() }
        touch = nil
    }

    /// VoiceOver's activate: a hold cannot be made, so it latches or lets go.
    private func activate() {
        if !screen.inVoice {
            Task { await screen.joinVoice(microphone: true) }
        } else if !screen.walkie {
            screen.toggleMute()
        } else {
            screen.tap()
        }
    }
}

/// The microphone's level as twelve bars.
struct Meter: View {
    let level: Int

    var body: some View {
        HStack(spacing: 2) {
            ForEach(0..<12, id: \.self) { bar in
                RoundedRectangle(cornerRadius: 1)
                    .fill(bar < level ? (bar >= 9 ? Palette.transmit.color : Palette.signal.color) : Palette.raised.color)
                    .frame(width: 5, height: 16)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Microphone level \(level) of 12")
    }
}

/// A member of the strip: their callsign and what stands about them.
struct MemberChip: View {
    let member: RoomMember
    let you: Bool
    let host: Bool
    let holder: Bool
    let badge: String?
    /// The volume this person gave them, shown when it is not 100%.
    var volume: Double?
    /// Their place in the hand queue, from 1.
    var hand: Int?
    var mutedHere = false
    var blocked = false
    /// Heard speaking just now: a lit ring, as the page's (colour alone, never a moving one).
    var speaking = false

    var body: some View {
        HStack(spacing: Metrics.step * 2) {
            ArtView(named: "mic")
                .frame(width: 14, height: 14)
                .opacity(holder ? 1 : 0.6)
                .accessibilityHidden(true)
            Text(member.callsign).font(.system(size: Metrics.textS, weight: .semibold)).foregroundStyle(Palette.paper.text)
            if you { Tag("You") }
            if host { Tag("Host", colour: Palette.amber) }
            if holder { Tag("TX", colour: Palette.transmit) }
            if let badge { Tag(badge, colour: Palette.blueLight) }
            if let hand { Tag("Hand \(hand)", colour: Palette.amber) }
            if blocked {
                Tag("Blocked", colour: Palette.transmit)
            } else if mutedHere {
                Tag("Muted here", colour: Palette.transmit)
            } else if let volume, volume != 1 {
                Tag("\(Int((volume * 100).rounded()))%", colour: Palette.amber)
            }
        }
        .padding(.horizontal, Metrics.step * 3)
        .frame(minHeight: 44)
        .background(Palette.raised.color, in: RoundedRectangle(cornerRadius: Metrics.radiusS))
        .overlay(
            RoundedRectangle(cornerRadius: Metrics.radiusS)
                .stroke(
                    speaking ? Palette.signal.color : holder ? Palette.transmit.color : .clear,
                    lineWidth: speaking ? 2 : 1)
        )
        .shadow(color: speaking ? Palette.signal.color.opacity(0.6) : .clear, radius: 4)
        .accessibilityElement(children: .combine)
        .accessibilityValue(speaking ? "Speaking" : "")
        .accessibilityIdentifier("room.member")
    }
}

/// A small tag of the kit.
struct Tag: View {
    let text: String
    var colour: RGB = Palette.mist

    init(_ text: String, colour: RGB = Palette.mist) {
        self.text = text
        self.colour = colour
    }

    var body: some View {
        Text(text)
            .font(.system(size: Metrics.textXS, weight: .semibold))
            .foregroundStyle(colour.text)
            .padding(.horizontal, 6)
            .padding(.vertical, 2)
            .overlay(RoundedRectangle(cornerRadius: 4).stroke(colour.color.opacity(0.6), lineWidth: 1))
    }
}

/// A label with its icon above its title, for the row of voice controls.
struct StackedLabel: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        VStack(spacing: 2) {
            configuration.icon
            configuration.title.font(.system(size: Metrics.textXS, weight: .semibold))
        }
        .frame(maxWidth: .infinity)
    }
}

/// A speaker card on the Group Call & Group Meeting Speaker Stage (`P5B.2`).
struct SpeakerCard: View {
    let member: RoomMember
    let you: Bool
    let host: Bool
    let badge: String?
    var volume: Double?
    var hand: Int?
    var mutedHere = false
    var blocked = false
    var speaking = false

    var body: some View {
        VStack(alignment: .leading, spacing: Metrics.step * 2) {
            HStack {
                ArtView(named: badge == "Muted" ? "mic-off" : badge == "Deafened" ? "deafen" : badge == "Listening" ? "listen" : "mic")
                    .frame(width: 20, height: 20)
                    .colorMultiply(speaking ? Palette.signal.color : Palette.paper.color)
                    .accessibilityHidden(true)
                Spacer(minLength: 0)
                if speaking {
                    Lamp(lit: true, colour: Palette.signal)
                } else if hand != nil {
                    Lamp(lit: true, colour: Palette.violetLight)
                }
            }
            Text(member.callsign)
                .font(.system(size: Metrics.textM, weight: .semibold))
                .foregroundStyle(Palette.paper.text)
                .lineLimit(1)
            HStack(spacing: Metrics.step) {
                if you { Tag("You") }
                if host { Tag("Host", colour: Palette.amber) }
                if let hand { Tag("Hand \(hand)", colour: Palette.violetLight) }
                if let badge { Tag(badge, colour: Palette.blueLight) }
                if blocked {
                    Tag("Blocked", colour: Palette.transmit)
                } else if mutedHere {
                    Tag("Muted here", colour: Palette.transmit)
                } else if let volume, volume != 1 {
                    Tag("\(Int((volume * 100).rounded()))%", colour: Palette.amber)
                }
            }
        }
        .padding(Metrics.step * 3)
        .frame(maxWidth: .infinity, minHeight: 92, alignment: .topLeading)
        .background(Palette.panel.color, in: RoundedRectangle(cornerRadius: Metrics.radiusM))
        .overlay(
            RoundedRectangle(cornerRadius: Metrics.radiusM)
                .stroke(
                    speaking
                        ? Palette.signal.color
                        : hand != nil ? Palette.violetLight.color : .white.opacity(0.08),
                    lineWidth: speaking ? 2 : 1
                )
        )
        .shadow(color: speaking ? Palette.signal.color.opacity(0.35) : .clear, radius: 10)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityValue(speaking ? "Speaking" : "")
        .accessibilityIdentifier("room.member")
    }
}

/// In-room Audio Output & Radio Beeps sheet (`P5B.2`, `P5B.3`): Speakerphone / Earpiece
/// toggle routed strictly through `VoiceAudioSession`, native `AVRoutePickerView` for
/// AirPods / Bluetooth / AirPlay routes, Radio Beeps toggle + test cue, and Listen-only
/// toggle for Meetings.
struct RoomAudioSheet: View {
    @Bindable var screen: RoomScreen
    @Bindable var preferences: VoicePreferences
    let audioSession: VoiceAudioSession
    let showListenToggle: Bool
    let close: () -> Void

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Metrics.step * 4) {
                    VStack(alignment: .leading, spacing: Metrics.step * 2) {
                        Text("AUDIO OUTPUT")
                            .font(.system(size: Metrics.textXS))
                            .tracking(1.5)
                            .foregroundStyle(Palette.mist.text)
                            .accessibilityAddTraits(.isHeader)
                        HStack(spacing: Metrics.step * 2) {
                            Button {
                                audioSession.setSpeaker(true)
                            } label: {
                                Label("Speaker", systemImage: "speaker.wave.2.fill")
                            }
                            .buttonStyle(SmallKey(on: audioSession.route == .speaker, wide: true))
                            .accessibilityAddTraits(audioSession.route == .speaker ? .isSelected : [])
                            .accessibilityIdentifier("audio.speaker")
                            Button {
                                audioSession.setSpeaker(false)
                            } label: {
                                Label("Earpiece", systemImage: "phone.fill")
                            }
                            .buttonStyle(SmallKey(on: audioSession.route == .receiver, wide: true))
                            .accessibilityAddTraits(audioSession.route == .receiver ? .isSelected : [])
                            .accessibilityIdentifier("audio.receiver")
                        }
                        HStack(spacing: Metrics.step * 2) {
                            Text("AirPods, Bluetooth & AirPlay")
                                .font(.system(size: Metrics.textS))
                                .foregroundStyle(Palette.paper.text)
                            Spacer()
                            SystemRoutePicker()
                                .frame(width: 44, height: 44)
                                .accessibilityLabel("Choose AirPods or Bluetooth output")
                                .accessibilityIdentifier("audio.routePicker")
                        }
                        .padding(.horizontal, Metrics.step * 3)
                        .padding(.vertical, Metrics.step)
                        .background(Palette.raised.color, in: RoundedRectangle(cornerRadius: Metrics.radiusS))
                    }
                    if showListenToggle {
                        VStack(alignment: .leading, spacing: Metrics.step * 2) {
                            Text("MICROPHONE")
                                .font(.system(size: Metrics.textXS))
                                .tracking(1.5)
                                .foregroundStyle(Palette.mist.text)
                            Button {
                                screen.toggleListening()
                            } label: {
                                Label {
                                    Text(screen.voice.listening ? "Use microphone" : "Switch to listen only")
                                } icon: {
                                    ArtView(named: "listen").frame(width: 16, height: 16).accessibilityHidden(true)
                                }
                            }
                            .buttonStyle(SmallKey(on: screen.voice.listening, wide: true))
                            .accessibilityIdentifier("voice.listening")
                        }
                    }
                    VStack(alignment: .leading, spacing: Metrics.step * 2) {
                        Text("RADIO BEEPS")
                            .font(.system(size: Metrics.textXS))
                            .tracking(1.5)
                            .foregroundStyle(Palette.mist.text)
                        Toggle("Key clicks, Roger Beeps & chimes", isOn: $screen.earcons)
                            .font(.system(size: Metrics.textS))
                            .foregroundStyle(Palette.paper.text)
                            .frame(minHeight: 44)
                            .accessibilityIdentifier("voice.earcons")
                        Button("Test radio beep") {
                            RadioCues.shared.play(.roger, voice: screen.voice)
                        }
                        .buttonStyle(SmallKey())
                        .disabled(!screen.earcons)
                        .accessibilityIdentifier("audio.testBeep")
                    }
                    VStack(alignment: .leading, spacing: Metrics.step * 2) {
                        Text("VOICE QUALITY")
                            .font(.system(size: Metrics.textXS))
                            .tracking(1.5)
                            .foregroundStyle(Palette.mist.text)
                        HStack(spacing: Metrics.step * 2) {
                            ForEach(VoicePreset.allCases, id: \.self) { preset in
                                Button(preset.name) { preferences.preset = preset }
                                    .buttonStyle(SmallKey(on: preferences.preset == preset, wide: true))
                                    .accessibilityAddTraits(preferences.preset == preset ? .isSelected : [])
                                    .accessibilityIdentifier("audio.preset.\(preset.rawValue)")
                            }
                        }
                    }
                }
                .padding(Metrics.step * 4)
            }
            .background(Palette.chassis.color.ignoresSafeArea())
            .navigationTitle("Audio & Output")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done", action: close).accessibilityIdentifier("audio.done")
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("audio.sheet")
    }
}

/// In-room Channel Dial switcher (`P5B.3`): lets iPhone/iPad users switch directly to
/// another saved channel preset (`CH 1–CH 8`) from inside an active room.
struct RoomDialSheet: View {
    let channels: [(slot: Int, preset: ChannelPreset, target: RoomLink)]
    let tune: (RoomLink) -> Void
    let close: () -> Void

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Metrics.step * 3) {
                    Text("Tuning to another channel leaves this one.")
                        .font(.system(size: Metrics.textS))
                        .foregroundStyle(Palette.mist.text)
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: Metrics.step * 2)], spacing: Metrics.step * 2) {
                        ForEach(channels, id: \.slot) { item in
                            Button {
                                tune(item.target)
                            } label: {
                                HStack(spacing: Metrics.step * 2) {
                                    ArtView(named: ConsoleView.dialGlyph(item.preset.mode))
                                        .frame(width: 16, height: 16)
                                        .accessibilityHidden(true)
                                    VStack(alignment: .leading, spacing: 0) {
                                        Text("CH \(item.slot + 1)")
                                            .font(.system(size: Metrics.textXS, design: .monospaced))
                                            .foregroundStyle(Palette.amber.text)
                                        Text(item.preset.label).lineLimit(1)
                                    }
                                    Spacer(minLength: 0)
                                }
                            }
                            .buttonStyle(SmallKey(wide: true))
                            .accessibilityLabel("CH \(item.slot + 1), \(item.preset.label)")
                            .accessibilityIdentifier("room.dial.preset")
                        }
                    }
                }
                .padding(Metrics.step * 4)
            }
            .background(Palette.chassis.color.ignoresSafeArea())
            .navigationTitle("Channel dial")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done", action: close).accessibilityIdentifier("room.dial.done")
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("room.dial.sheet")
    }
}

/// Native iOS AirPods / Bluetooth / AirPlay output picker (`AVRoutePickerView`, `P5B.3`),
/// leaving all audio session ownership to `VoiceAudioSession`.
struct SystemRoutePicker: UIViewRepresentable {
    func makeUIView(context: Context) -> AVRoutePickerView {
        let picker = AVRoutePickerView()
        picker.activeTintColor = UIColor(Palette.amber.color)
        picker.tintColor = UIColor(Palette.paper.color)
        picker.prioritizesVideoDevices = false
        return picker
    }

    func updateUIView(_ uiView: AVRoutePickerView, context: Context) {}
}

/// A key in the kit's colours: a face, an edge and a label, 44 points tall at least.
struct KitButton: ButtonStyle {
    let colours: ButtonColours

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: Metrics.textM, weight: .semibold))
            .foregroundStyle(colours.label.color)
            .frame(maxWidth: .infinity, minHeight: max(44, ButtonPalette.height))
            .background(
                (configuration.isPressed ? colours.down : colours.face).color,
                in: RoundedRectangle(cornerRadius: Metrics.radiusS)
            )
            .overlay(RoundedRectangle(cornerRadius: Metrics.radiusS).stroke(colours.edge.color, lineWidth: 1))
    }
}
