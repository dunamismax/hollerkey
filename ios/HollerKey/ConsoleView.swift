import HollerKeyKit
import SwiftUI

/// The console (the site's `/`, P3.1) as the app has it (P4.3a): the mark and the server it
/// talks to, the guest's callsign (edit, randomize, burn), the four keys that each make a
/// room in one tap, the next room's options, and (P4.2b) a channel code or link typed,
/// pasted or scanned from a QR code to join. Its words come from `RoomWords` and the
/// console's own lines, as the page says them; its glyphs from `ArtLibrary`.
struct ConsoleView: View {
    @Bindable var console: Console
    /// The servers the person agreed to, the live site first.
    let servers: [Server]
    let open: (RoomLink) -> Void
    let addServer: () -> Void
    let settings: () -> Void
    /// The channel dial (P4.3c): up to eight saved rooms, on this device alone.
    let dial: ChannelDial

    @State private var editing = false
    @State private var editingDial = false
    @State private var renamingSlot: Int?
    @State private var renameDraft = ""
    @State private var draft = ""
    @State private var confirmBurn = false
    @State private var showOptions = false
    @State private var typedCode = ""
    @State private var scanning = false
    /// The invite the scanner read, opened once its sheet has gone.
    @State private var scanned: RoomLink?
    @FocusState private var fieldFocused: Bool
    @FocusState private var codeFocused: Bool
    @FocusState private var renameFocused: Bool
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    #if DEBUG
        /// `HOLLERKEY_JOIN` acts once a launch, not each time the console comes back.
        private static var joinedAtLaunch = false
    #endif

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Metrics.step * 4) {
                header
                callsign
                keys
                join
                if !dial.isEmpty { channelDial }
                options
                Text(codeRefused ? " " : console.failure ?? " ")
                    .font(.system(size: Metrics.textS))
                    .foregroundStyle(Palette.transmit.text)
                    .accessibilityIdentifier("console.failure")
                    .accessibilityHidden(console.failure == nil || codeRefused)
                Text("No sign-up, no text chat, no tracking, and no server that can hear you.")
                    .font(.system(size: Metrics.textS))
                    .foregroundStyle(Palette.haze.text)
            }
            .padding(Metrics.step * 4)
            .frame(maxWidth: 720)
            .frame(maxWidth: .infinity)
        }
        .background(Palette.chassis.color.ignoresSafeArea())
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("console.ready")
        .task(id: console.server) { if console.guest == nil { await console.start() } }
        #if DEBUG
            // `HOLLERKEY_JOIN=<text>` types the text in the code field and presses Join at
            // launch, and `HOLLERKEY_JOIN=scan` opens the scanner (which reads `HOLLERKEY_SCAN`),
            // for a check by hand in the Simulator, which only an attended session can tap.
            .task {
                guard !Self.joinedAtLaunch, let text = ProcessInfo.processInfo.environment["HOLLERKEY_JOIN"] else {
                    return
                }
                Self.joinedAtLaunch = true
                // As a person would: once the console has made its guest (or said it cannot).
                for _ in 0..<100 where console.guest == nil && console.failure == nil {
                    try? await Task.sleep(for: .milliseconds(100))
                }
                if text == "scan" {
                    scanning = true
                } else {
                    typedCode = text
                    joinByCode()
                }
            }
        #endif
        .sheet(isPresented: $scanning, onDismiss: openScanned) {
            QRScannerSheet { text in
                guard let link = console.scanned(text) else { return false }
                scanned = link
                scanning = false
                return true
            } close: {
                scanning = false
            }
        }
    }

    /// Opens what the scanner read once its sheet is gone, so a prompt about its server
    /// (`Q-7`) is not asked over a sheet still leaving.
    private func openScanned() {
        guard let link = scanned else { return }
        scanned = nil
        open(link)
    }

    // MARK: - The parts

    /// The server name shown under the wordmark: `console.server.name`, or in a debug
    /// screenshot capture (`HOLLERKEY_DISPLAY_ORIGIN`) the public host (`hollerkey.com`).
    private var shownServerName: String {
        #if DEBUG
            if let text = ProcessInfo.processInfo.environment["HOLLERKEY_DISPLAY_ORIGIN"],
               let display = Server(origin: text)
            {
                return display.name
            }
        #endif
        return console.server.name
    }

    private var header: some View {
        HStack(spacing: Metrics.step * 3) {
            ArtView(named: "mark")
                .frame(width: 40, height: 40)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text("HollerKey")
                    .font(.system(size: Metrics.textL, weight: .bold))
                    .foregroundStyle(Palette.paper.text)
                    .accessibilityAddTraits(.isHeader)
                Menu {
                    ForEach(servers, id: \.self) { server in
                        Button(server.name) { Task { await console.use(server) } }
                    }
                    Divider()
                    Button("Add a server…", action: addServer)
                } label: {
                    HStack(spacing: Metrics.step) {
                        Text(shownServerName)
                            .font(.system(size: Metrics.textS, design: .monospaced))
                        Image(systemName: "chevron.down").font(.system(size: Metrics.textXS))
                    }
                    .foregroundStyle(Palette.haze.text)
                    .frame(minHeight: 44)
                }
                .accessibilityLabel("Server: \(shownServerName)")
                .accessibilityIdentifier("console.server")
            }
            Spacer(minLength: 0)
            HStack(spacing: Metrics.step * 2) {
                Lamp(lit: console.guest != nil, colour: Palette.signal)
                Text(console.status.uppercased())
                    .font(.system(size: Metrics.textS, design: .monospaced))
                    .tracking(2)
                    .foregroundStyle(Palette.amber.text)
            }
            .accessibilityElement(children: .combine)
            .accessibilityLabel(console.status)
            .accessibilityIdentifier("console.status")
            Button(action: settings) {
                Image(systemName: "gearshape")
                    .font(.system(size: Metrics.textL))
                    .foregroundStyle(Palette.haze.text)
                    .frame(minWidth: 44, minHeight: 44)
            }
            .accessibilityLabel("Settings")
            .accessibilityIdentifier("console.settings")
        }
    }

    private var callsign: some View {
        VStack(alignment: .leading, spacing: Metrics.step * 2.5) {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: Metrics.step * 2) {
                    callsignReadout
                    Spacer(minLength: 0)
                    callsignActions
                }
                VStack(alignment: .leading, spacing: Metrics.step * 2) {
                    callsignReadout
                    callsignActions
                }
            }
            if editing {
                HStack(spacing: Metrics.step * 2) {
                    TextField("New callsign", text: $draft)
                        .textInputAutocapitalization(.words)
                        .autocorrectionDisabled()
                        .focused($fieldFocused)
                        .submitLabel(.done)
                        .onSubmit(save)
                        .padding(Metrics.step * 2)
                        .frame(minHeight: 44)
                        .background(Palette.well.color, in: RoundedRectangle(cornerRadius: Metrics.radiusS))
                        .overlay(
                            RoundedRectangle(cornerRadius: Metrics.radiusS)
                                .stroke(Palette.bezel.color.opacity(0.65), lineWidth: 1)
                        )
                        .foregroundStyle(Palette.paper.text)
                        .accessibilityIdentifier("console.callsign.field")
                    Button("Save", action: save)
                        .buttonStyle(SmallKey(colours: ButtonPalette.amber))
                        .accessibilityIdentifier("console.callsign.save")
                    Button("Cancel") { editing = false }
                        .buttonStyle(SmallKey())
                }
            }
            if confirmBurn {
                VStack(alignment: .leading, spacing: Metrics.step * 3) {
                    Text(
                        "Burning your identity takes you out of every room and erases everything this server keeps about you. You get a new callsign."
                    )
                    .font(.system(size: Metrics.textS))
                    .foregroundStyle(Palette.paper.text)
                    .fixedSize(horizontal: false, vertical: true)
                    HStack(spacing: Metrics.step * 2) {
                        Button("Burn it") {
                            confirmBurn = false
                            Task { await console.burn() }
                        }
                        .buttonStyle(SmallKey(colours: ButtonPalette.transmit))
                        .accessibilityIdentifier("console.burn.confirm")
                        Button("Keep it") { confirmBurn = false }
                            .buttonStyle(SmallKey())
                            .accessibilityIdentifier("console.burn.keep")
                    }
                }
                .padding(Metrics.step * 3)
                .background(Palette.transmitDeep.color, in: RoundedRectangle(cornerRadius: Metrics.radiusM))
                .overlay(RoundedRectangle(cornerRadius: Metrics.radiusM).stroke(Palette.transmit.color, lineWidth: 2))
                .accessibilityElement(children: .contain)
                .accessibilityLabel("Burn identity")
            }
        }
        .padding(Metrics.step * 3)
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
    }

    private var callsignReadout: some View {
        HStack(spacing: Metrics.step * 2) {
            Text("CALLSIGN")
                .font(.system(size: Metrics.textXS))
                .tracking(1.5)
                .foregroundStyle(Palette.mist.text)
            Text(console.guest?.callsign ?? "· · ·")
                .font(.system(size: Metrics.textM, weight: .semibold, design: .monospaced))
                .foregroundStyle(Palette.amber.text)
                .lineLimit(1)
                .padding(.horizontal, Metrics.step * 2.5)
                .padding(.vertical, Metrics.step * 1.5)
                .background(Palette.well.color, in: RoundedRectangle(cornerRadius: Metrics.radiusS))
                .overlay(
                    RoundedRectangle(cornerRadius: Metrics.radiusS)
                        .stroke(.white.opacity(0.08), lineWidth: 1)
                )
                .accessibilityIdentifier("console.callsign")
        }
    }

    private var callsignActions: some View {
        HStack(spacing: Metrics.step * 2) {
            Button("Edit") {
                draft = console.guest?.callsign ?? ""
                editing = true
                confirmBurn = false
                fieldFocused = true
            }
            .accessibilityIdentifier("console.edit")
            Button("Randomize") { Task { await console.rename(nil) } }
                .accessibilityIdentifier("console.randomize")
            Button {
                confirmBurn = true
                editing = false
            } label: {
                Label { Text("Burn identity") } icon: { ArtView(named: "burn").frame(width: 16, height: 16) }
            }
            .accessibilityIdentifier("console.burn")
        }
        .buttonStyle(SmallKey())
        .disabled(console.guest == nil)
    }

    private var keys: some View {
        let columns: [GridItem] =
            horizontalSizeClass == .regular
            ? [
                GridItem(.flexible(), spacing: Metrics.step * 3),
                GridItem(.flexible(), spacing: Metrics.step * 3),
            ]
            : [GridItem(.adaptive(minimum: 260), spacing: Metrics.step * 3)]
        return LazyVGrid(columns: columns, spacing: Metrics.step * 3) {
            ForEach(RoomWords.consoleActions) { action in
                Button {
                    Task { if let link = await console.make(action.id) { open(link) } }
                } label: {
                    ConsoleKey(action: action, making: console.making == action.id)
                }
                .buttonStyle(.plain)
                .disabled(console.guest == nil || console.making != nil)
                .opacity(console.guest == nil ? 0.6 : 1)
                .accessibilityIdentifier("console.\(action.id)")
            }
        }
    }

    /// Join with a channel code (`K7QM-4TZX`), a link's code or a pasted link, as the page's
    /// form does, or with the camera on an Invite Sheet's QR code.
    private var join: some View {
        VStack(alignment: .leading, spacing: Metrics.step * 2) {
            Text("CHANNEL CODE OR LINK")
                .font(.system(size: Metrics.textXS))
                .tracking(1.5)
                .foregroundStyle(Palette.mist.text)
                .accessibilityHidden(true)
            HStack(spacing: Metrics.step * 2) {
                TextField("K7QM-4TZX or link", text: $typedCode)
                    .font(.system(size: Metrics.textM, design: .monospaced))
                    .textInputAutocapitalization(.characters)
                    .autocorrectionDisabled()
                    .keyboardType(.asciiCapable)
                    .focused($codeFocused)
                    .submitLabel(.join)
                    .onSubmit(joinByCode)
                    .onChange(of: typedCode) { _, next in
                        guard !next.contains("/"), !next.contains(":"), !next.contains("#") else { return }
                        if let spoken = EnteredCode.spoken(next), spoken != next { typedCode = spoken }
                    }
                    .padding(Metrics.step * 2)
                    .frame(minHeight: 44)
                    .background(Palette.well.color, in: RoundedRectangle(cornerRadius: Metrics.radiusS))
                    .overlay(
                        RoundedRectangle(cornerRadius: Metrics.radiusS)
                            .stroke(Palette.bezel.color.opacity(0.65), lineWidth: 1)
                    )
                    .foregroundStyle(Palette.paper.text)
                    .accessibilityLabel("Channel code or link")
                    .accessibilityIdentifier("console.code")
                Button("Join", action: joinByCode)
                    .buttonStyle(SmallKey())
                    .disabled(typedCode.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    .accessibilityIdentifier("console.join")
                Button {
                    codeFocused = false
                    scanning = true
                } label: {
                    Image(systemName: "qrcode.viewfinder").font(.system(size: Metrics.textL))
                }
                .buttonStyle(SmallKey())
                .accessibilityLabel("Scan a QR code")
                .accessibilityIdentifier("console.scan")
            }
            if codeRefused {
                // Said beside the field, where the eyes are, not at the console's foot.
                Text(EnteredCode.notACode)
                    .font(.system(size: Metrics.textS))
                    .foregroundStyle(Palette.transmit.text)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("console.code.failure")
            }
        }
        .padding(Metrics.step * 3)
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
        .accessibilityLabel("Join with a code")
    }

    /// The last code typed was none: the page's words go under the field.
    private var codeRefused: Bool { console.failure == EnteredCode.notACode }

    private func joinByCode() {
        guard let link = console.join(typedCode) else { return }
        codeFocused = false
        typedCode = ""
        open(link)
    }

    /// The channel dial, as the page's (P2.5b): CH 1 to CH 8, a saved room's glyph, number
    /// and label on its key, and Edit to forget one.
    private var channelDial: some View {
        VStack(alignment: .leading, spacing: Metrics.step * 2) {
            HStack {
                Text("CHANNEL DIAL")
                    .font(.system(size: Metrics.textXS))
                    .tracking(1.5)
                    .foregroundStyle(Palette.mist.text)
                    .accessibilityAddTraits(.isHeader)
                Spacer()
                Button(editingDial ? "Done" : "Edit") {
                    editingDial.toggle()
                    if !editingDial { renamingSlot = nil }
                }
                    .buttonStyle(SmallKey(on: editingDial))
                    .accessibilityIdentifier("dial.edit")
            }
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: Metrics.step * 2)], spacing: Metrics.step * 2) {
                ForEach(Array(dial.presets.enumerated()), id: \.offset) { slot, preset in
                    if let preset, let link = preset.link {
                        VStack(spacing: Metrics.step) {
                            Button {
                                open(link)
                            } label: {
                                HStack(spacing: Metrics.step * 2) {
                                    ArtView(named: Self.dialGlyph(preset.mode))
                                        .frame(width: 16, height: 16)
                                        .accessibilityHidden(true)
                                    VStack(alignment: .leading, spacing: 0) {
                                        Text("CH \(slot + 1)")
                                            .font(.system(size: Metrics.textXS, design: .monospaced))
                                            .foregroundStyle(Palette.amber.text)
                                        Text(preset.label).lineLimit(1)
                                    }
                                    Spacer(minLength: 0)
                                }
                            }
                            .buttonStyle(SmallKey(wide: true))
                            .accessibilityLabel("CH \(slot + 1), \(preset.label)")
                            .accessibilityIdentifier("dial.preset")
                            if editingDial {
                                if renamingSlot == slot {
                                    VStack(spacing: Metrics.step) {
                                        TextField("Channel nickname", text: $renameDraft)
                                            .autocorrectionDisabled()
                                            .focused($renameFocused)
                                            .submitLabel(.done)
                                            .onSubmit { saveDialRename(slot) }
                                            .padding(Metrics.step * 2)
                                            .frame(minHeight: 44)
                                            .background(Palette.well.color, in: RoundedRectangle(cornerRadius: Metrics.radiusS))
                                            .overlay(
                                                RoundedRectangle(cornerRadius: Metrics.radiusS)
                                                    .stroke(Palette.bezel.color.opacity(0.65), lineWidth: 1)
                                            )
                                            .foregroundStyle(Palette.paper.text)
                                            .accessibilityLabel("Local nickname for CH \(slot + 1)")
                                            .accessibilityIdentifier("dial.rename.field")
                                        HStack(spacing: Metrics.step) {
                                            Button("Save") { saveDialRename(slot) }
                                                .buttonStyle(SmallKey(colours: ButtonPalette.amber, wide: true))
                                                .accessibilityIdentifier("dial.rename.save")
                                            Button("Cancel") { renamingSlot = nil }
                                                .buttonStyle(SmallKey(wide: true))
                                        }
                                    }
                                } else {
                                    HStack(spacing: Metrics.step) {
                                        Button("Rename") {
                                            renameDraft = preset.label
                                            renamingSlot = slot
                                            renameFocused = true
                                        }
                                        .buttonStyle(SmallKey(wide: true))
                                        .accessibilityLabel("Rename CH \(slot + 1), \(preset.label)")
                                        .accessibilityIdentifier("dial.rename")
                                        Button("Forget") {
                                            if renamingSlot == slot { renamingSlot = nil }
                                            dial.forget(slot)
                                        }
                                        .buttonStyle(SmallKey(wide: true))
                                        .accessibilityLabel("Forget CH \(slot + 1), \(preset.label)")
                                        .accessibilityIdentifier("dial.forget")
                                    }
                                }
                            }
                        }
                    } else {
                        Text("CH \(slot + 1) · empty")
                            .font(.system(size: Metrics.textXS, design: .monospaced))
                            .foregroundStyle(Palette.haze.text)
                            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                            .padding(.horizontal, Metrics.step * 3)
                            .background(Palette.raised.color, in: RoundedRectangle(cornerRadius: Metrics.radiusS))
                    }
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Channel dial")
        .accessibilityIdentifier("console.dial")
    }

    static func dialGlyph(_ mode: RoomMode) -> String {
        switch mode {
        case .call: "call"
        case .meeting: "meeting"
        default: "radio"
        }
    }

    private var options: some View {
        VStack(alignment: .leading, spacing: Metrics.step * 3) {
            Button {
                showOptions.toggle()
            } label: {
                Label { Text("Room options") } icon: { ArtView(named: "settings").frame(width: 16, height: 16) }
            }
            .buttonStyle(SmallKey())
            .accessibilityValue(showOptions ? "Shown" : "Hidden")
            .accessibilityIdentifier("console.options")
            if showOptions {
                VStack(alignment: .leading, spacing: Metrics.step * 4) {
                    choice(
                        "How long the room lasts",
                        [
                            (RoomWords.keepName(persistent: false), !console.persistent, "option.ephemeral", { console.persistent = false }),
                            (RoomWords.keepName(persistent: true), console.persistent, "option.persistent", { console.persistent = true }),
                        ], hint: RoomWords.keepHint(persistent: console.persistent))
                    choice(
                        "Walkie-Talkie channels",
                        [
                            (RoomWords.controlName(.single), console.control == .single, "option.single", { console.control = .single }),
                            (RoomWords.controlName(.open), console.control == .open, "option.open", { console.control = .open }),
                        ], hint: RoomWords.controlHint(console.control))
                    choice(
                        "Room Secret",
                        [("Lock with a secret", console.locked, "option.lock", { console.locked.toggle() })],
                        hint:
                            "The secret is made on this device and travels only in the link, after the #. The server never sees it, so only people with the full link can hear the room."
                    )
                }
                .padding(Metrics.step * 4)
                .background(Palette.raised.color, in: RoundedRectangle(cornerRadius: Metrics.radiusM))
            }
        }
    }

    private func choice(
        _ title: String, _ options: [(String, Bool, String, () -> Void)], hint: String
    ) -> some View {
        VStack(alignment: .leading, spacing: Metrics.step * 2) {
            Text(title).font(.system(size: Metrics.textS)).foregroundStyle(Palette.mist.text)
            HStack(spacing: Metrics.step * 2) {
                ForEach(options, id: \.2) { option in
                    Button(option.0, action: option.3)
                        .buttonStyle(SmallKey(colours: option.1 ? ButtonPalette.chosen : ButtonPalette.slate, on: option.1))
                        .accessibilityAddTraits(option.1 ? .isSelected : [])
                        .accessibilityIdentifier(option.2)
                }
            }
            Text(hint)
                .font(.system(size: Metrics.textXS))
                .foregroundStyle(Palette.mist.text)
                .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .contain)
    }

    private func save() {
        let callsign = draft.trimmingCharacters(in: .whitespaces)
        guard callsign.count >= 2 else { return }
        Task { if await console.rename(callsign) { editing = false } }
    }

    private func saveDialRename(_ slot: Int) {
        dial.rename(slot, to: renameDraft)
        renamingSlot = nil
    }
}

/// One of the console's tall keys: its glyph left of a label and a line of hint, amber for
/// the walkie-talkie and slate for the rest, as kit.css's `.console-key` draws them.
struct ConsoleKey: View {
    let action: RoomWords.ConsoleAction
    var making = false

    private var colours: ButtonColours {
        action.id == "walkie_talkie" ? ButtonPalette.amber : ButtonPalette.slate
    }

    var body: some View {
        HStack(spacing: Metrics.step * 3) {
            ArtView(named: action.glyph)
                .frame(width: 24, height: 24)
                .colorMultiply(action.id == "walkie_talkie" ? Palette.well.color : .white)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(making ? "Tuning…" : action.label)
                    .font(.system(size: Metrics.textM, weight: .semibold))
                Text(action.hint)
                    .font(.system(size: Metrics.textS))
            }
            .foregroundStyle(colours.label.color)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, Metrics.step * 4)
        .frame(maxWidth: .infinity, minHeight: ButtonPalette.consoleHeight, alignment: .leading)
        .background {
            ZStack {
                colours.face.color
                LinearGradient(
                    colors: [.white.opacity(action.id == "walkie_talkie" ? 0.14 : 0.07), .black.opacity(0.1)],
                    startPoint: .top,
                    endPoint: .bottom
                )
            }
            .clipShape(RoundedRectangle(cornerRadius: Metrics.radiusS))
        }
        .overlay(
            RoundedRectangle(cornerRadius: Metrics.radiusS)
                .stroke(colours.edge.color, lineWidth: 1)
        )
        .shadow(color: .black.opacity(0.35), radius: 3, y: 1)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

/// A small key of the kit: 44 points tall at least, for a finger.
///
/// `on` is the kit's `aria-pressed`: a key held down by its state draws its `down` face, as
/// a choice that is chosen draws amber (kit.css's `.ui-btn.choice[aria-pressed='true']`).
struct SmallKey: ButtonStyle {
    var colours = ButtonPalette.slate
    var on = false
    var wide = false
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        let colours = enabled ? colours : ButtonPalette.disabled
        let down = configuration.isPressed || on
        configuration.label
            .frame(maxWidth: wide ? .infinity : nil)
            .font(.system(size: Metrics.textS, weight: .semibold))
            .foregroundStyle(colours.label.color)
            .padding(.horizontal, Metrics.step * 3)
            .frame(minWidth: 44, minHeight: 44)
            .background {
                ZStack {
                    (down ? colours.down : colours.face).color
                    if !down {
                        LinearGradient(
                            colors: [.white.opacity(0.07), .black.opacity(0.08)],
                            startPoint: .top,
                            endPoint: .bottom
                        )
                    }
                }
                .clipShape(RoundedRectangle(cornerRadius: Metrics.radiusS))
            }
            .overlay(RoundedRectangle(cornerRadius: Metrics.radiusS).stroke(colours.edge.color, lineWidth: 1))
    }
}

/// A lamp of the kit: lit in its colour, or dark, with a crisp lens specular highlight.
struct Lamp: View {
    let lit: Bool
    let colour: RGB

    var body: some View {
        Circle()
            .fill(lit ? colour.color : Palette.raised.color)
            .overlay(
                RadialGradient(
                    colors: [.white.opacity(lit ? 0.65 : 0.25), .clear],
                    center: UnitPoint(x: 0.32, y: 0.28),
                    startRadius: 0,
                    endRadius: 5
                )
                .clipShape(Circle())
            )
            .frame(width: 10, height: 10)
            .shadow(color: lit ? colour.color.opacity(0.85) : .clear, radius: 4)
            .overlay(Circle().stroke(Palette.well.color, lineWidth: 1))
            .accessibilityHidden(true)
    }
}
