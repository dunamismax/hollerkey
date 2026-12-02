import HollerKeyKit
import SwiftUI
import UIKit

/// The room's Invite Sheet (P4.3c, the page's InviteSheet.svelte): the room's link as a QR
/// code drawn on this device and as text, with or without its `#k=` Room Secret; Copy, and
/// the system's Share Sheet (AirDrop, Messages, …); Save to dial; a spoken channel code
/// that works for an hour; a link that works once, for a while or for so many people; and
/// the host's new link that retires the old ones. The Room Secret leaves the device only
/// as the person copies or shares the link.
struct InviteSheet: View {
    let room: RoomState
    @Bindable var invites: RoomInvites
    let host: Bool
    let close: () -> Void

    @State private var copied = false

    /// The link displayed as text and QR code: `invites.shown`, or in a debug screenshot
    /// capture (`HOLLERKEY_DISPLAY_ORIGIN`) rewritten to that origin so local captures show
    /// `https://hollerkey.com/r/…`.
    private var displayedLink: URL {
        let shown = invites.shown
        #if DEBUG
            if let text = ProcessInfo.processInfo.environment["HOLLERKEY_DISPLAY_ORIGIN"],
               let display = Server(origin: text),
               var parts = URLComponents(url: shown, resolvingAgainstBaseURL: false),
               let target = URLComponents(url: display.origin, resolvingAgainstBaseURL: false)
            {
                parts.scheme = target.scheme
                parts.host = target.host
                parts.port = target.port
                if let rewritten = parts.url { return rewritten }
            }
        #endif
        return shown
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Metrics.step * 4) {
                    qr
                    Text(displayedLink.absoluteString)
                        .font(.system(size: Metrics.textXS, design: .monospaced))
                        .foregroundStyle(Palette.paperDim.text)
                        .textSelection(.enabled)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("invite.link")
                    if let made = invites.made {
                        HStack(alignment: .firstTextBaseline, spacing: Metrics.step * 2) {
                            Text(RoomInvites.words(made))
                                .font(.system(size: Metrics.textS))
                                .foregroundStyle(Palette.amber.text)
                                .accessibilityIdentifier("invite.made")
                            Button("Show the room’s link") { invites.made = nil }
                                .font(.system(size: Metrics.textS))
                                .accessibilityIdentifier("invite.roomLink")
                        }
                    }
                    if invites.hasSecret {
                        Toggle("Include the Room Secret (#k=)", isOn: $invites.withSecret)
                            .font(.system(size: Metrics.textS))
                            .foregroundStyle(Palette.paper.text)
                            .frame(minHeight: 44)
                            .accessibilityIdentifier("invite.withSecret")
                    }
                    Text(invites.hint)
                        .font(.system(size: Metrics.textS))
                        .foregroundStyle(Palette.mist.text)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("invite.hint")
                    keys
                    if let said = invites.said {
                        Text(said)
                            .font(.system(size: Metrics.textS))
                            .foregroundStyle(Palette.mist.text)
                            .accessibilityIdentifier("invite.said")
                    }
                    if invites.savedSlot != nil, !room.direct {
                        VStack(alignment: .leading, spacing: Metrics.step) {
                            Text("Nickname on this device (optional)")
                                .font(.system(size: Metrics.textXS))
                                .foregroundStyle(Palette.mist.text)
                            HStack(spacing: Metrics.step * 2) {
                                TextField("e.g. Family, Trail Crew", text: $invites.dialLabel)
                                    .autocorrectionDisabled()
                                    .submitLabel(.done)
                                    .onSubmit { invites.renameSavedDial() }
                                    .padding(Metrics.step * 2)
                                    .frame(minHeight: 44)
                                    .background(Palette.well.color, in: RoundedRectangle(cornerRadius: Metrics.radiusS))
                                    .overlay(
                                        RoundedRectangle(cornerRadius: Metrics.radiusS)
                                            .stroke(Palette.bezel.color.opacity(0.6), lineWidth: 1)
                                    )
                                    .foregroundStyle(Palette.paper.text)
                                    .accessibilityIdentifier("invite.dialNickname")
                                Button("Rename") { invites.renameSavedDial() }
                                    .buttonStyle(SmallKey(colours: ButtonPalette.amber))
                                    .accessibilityIdentifier("invite.dialNickname.save")
                            }
                        }
                    }
                    if let spoken = invites.spoken?.spoken {
                        Text(spoken)
                            .font(.system(size: Metrics.textL, weight: .bold, design: .monospaced))
                            .foregroundStyle(Palette.amber.text)
                            .padding(.horizontal, Metrics.step * 3)
                            .padding(.vertical, Metrics.step * 2)
                            .background(Palette.well.color, in: RoundedRectangle(cornerRadius: Metrics.radiusS))
                            .accessibilityLabel("Channel code \(spoken)")
                            .accessibilityIdentifier("invite.spoken")
                        Text(invites.spokenHint)
                            .font(.system(size: Metrics.textS))
                            .foregroundStyle(Palette.mist.text)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    if !room.direct { maker }
                    if let failure = invites.failure {
                        Text(failure)
                            .font(.system(size: Metrics.textS))
                            .foregroundStyle(Palette.transmit.text)
                            .accessibilityIdentifier("invite.failure")
                    }
                }
                .padding(Metrics.step * 4)
            }
            .background(Palette.chassis.color.ignoresSafeArea())
            .navigationTitle("Invite")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done", action: close).accessibilityIdentifier("invite.done")
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("invite.sheet")
    }

    /// The QR code, drawn here from the link the sheet shows.
    private var qr: some View {
        Group {
            if let image = QRCode.image(displayedLink.absoluteString, scale: 6) {
                Image(image, scale: 1, label: Text("QR code of this room’s link"))
                    .interpolation(.none)
                    .resizable()
                    .aspectRatio(1, contentMode: .fit)
                    .frame(width: 220, height: 220)
                    .accessibilityIdentifier("invite.qr")
            }
        }
        .frame(maxWidth: .infinity)
    }

    private var keys: some View {
        FlowRow {
            Button {
                UIPasteboard.general.url = invites.shown
                copied = true
                Task {
                    try? await Task.sleep(for: .seconds(2))
                    copied = false
                }
            } label: {
                Label { Text(copied ? "Copied" : "Copy link") } icon: {
                    ArtView(named: "link").frame(width: 16, height: 16).accessibilityHidden(true)
                }
            }
            .buttonStyle(SmallKey())
            .accessibilityIdentifier("invite.copy")
            ShareLink(item: invites.shown) { Text("Share…") }
                .buttonStyle(SmallKey())
                .accessibilityIdentifier("invite.share")
            if !room.direct {
                Button("Save to dial") { invites.saveToDial(room: room) }
                    .buttonStyle(SmallKey())
                    .accessibilityIdentifier("invite.save")
                Button(invites.spoken == nil ? "Channel code" : "Another channel code") {
                    Task { await invites.makeSpokenCode(room: room.id) }
                }
                .buttonStyle(SmallKey())
                .disabled(invites.busy)
                .accessibilityIdentifier("invite.makeSpoken")
                if host {
                    Button("New link") { Task { await invites.rotate(room: room.id) } }
                        .buttonStyle(SmallKey())
                        .disabled(invites.busy)
                        .accessibilityIdentifier("invite.rotate")
                }
            }
        }
    }

    /// Make a link: how long it works, and how many it lets in.
    private var maker: some View {
        VStack(alignment: .leading, spacing: Metrics.step * 2) {
            Text("MAKE A LINK")
                .font(.system(size: Metrics.textXS))
                .tracking(1.5)
                .foregroundStyle(Palette.mist.text)
                .accessibilityHidden(true)
            Picker("Works for", selection: $invites.lifetime) {
                ForEach(RoomInvites.lifetimes, id: \.label) { one in Text(one.label).tag(one.value) }
            }
            .accessibilityIdentifier("invite.lifetime")
            Picker("Lets in", selection: $invites.maxUses) {
                ForEach(RoomInvites.uses, id: \.label) { one in Text(one.label).tag(one.value) }
            }
            .accessibilityIdentifier("invite.uses")
            Button("Make this link") { Task { await invites.makeLink(room: room.id) } }
                .buttonStyle(SmallKey(colours: ButtonPalette.amber))
                .disabled(invites.busy)
                .accessibilityIdentifier("invite.make")
        }
        .font(.system(size: Metrics.textS))
        .padding(Metrics.step * 3)
        .background(Palette.raised.color, in: RoundedRectangle(cornerRadius: Metrics.radiusM))
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Make a link")
    }
}

/// Keys in rows that wrap, as the page's `flex-wrap`.
struct FlowRow: Layout {
    var spacing = Metrics.step * 2

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let rows = arrange(width: proposal.width ?? .infinity, subviews)
        return CGSize(width: proposal.width ?? rows.width, height: rows.height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        for (index, origin) in arrange(width: bounds.width, subviews).origins.enumerated() {
            subviews[index].place(at: CGPoint(x: bounds.minX + origin.x, y: bounds.minY + origin.y), proposal: .unspecified)
        }
    }

    private func arrange(width: CGFloat, _ subviews: Subviews) -> (origins: [CGPoint], width: CGFloat, height: CGFloat) {
        var origins: [CGPoint] = []
        var x: CGFloat = 0, y: CGFloat = 0, row: CGFloat = 0, widest: CGFloat = 0
        for subview in subviews {
            let size = subview.sizeThatFits(.unspecified)
            if x > 0 && x + size.width > width {
                x = 0
                y += row + spacing
                row = 0
            }
            origins.append(CGPoint(x: x, y: y))
            x += size.width + spacing
            widest = max(widest, x - spacing)
            row = max(row, size.height)
        }
        return (origins, widest, y + row)
    }
}
