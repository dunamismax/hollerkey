import HollerKeyKit
import SwiftUI

/// An invite opened while the app is in a room (P4.2, after RiverMind Poker's card over its
/// table): over the room, which stays as it is underneath, it names where the invite goes
/// and offers "Leave and join" or "Stay here". Nothing leaves the room until the person
/// chooses.
struct InviteCard: View {
    let link: RoomLink
    let join: () -> Void
    let stay: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Metrics.step * 2) {
            Text("You are invited to another room")
                .font(.system(size: Metrics.textM, weight: .bold))
                .foregroundStyle(Palette.amber.text)
                .accessibilityAddTraits(.isHeader)
            Text(link.server == .live ? "On hollerkey.com." : "On \(link.server.name).")
                .foregroundStyle(Palette.mist.text)
                .accessibilityIdentifier("invite.server")
            Text("Joining it leaves the room you are in.")
                .font(.system(size: Metrics.textS))
                .foregroundStyle(Palette.haze.text)
            HStack(spacing: Metrics.step * 2) {
                Button("Stay here", action: stay)
                    .buttonStyle(KitButton(colours: ButtonPalette.slate))
                    .accessibilityIdentifier("invite.stay")
                Button("Leave and join", action: join)
                    .buttonStyle(KitButton(colours: ButtonPalette.amber))
                    .accessibilityIdentifier("invite.join")
            }
        }
        .padding(Metrics.step * 4)
        .frame(maxWidth: 480, alignment: .leading)
        .background(Palette.raised.color, in: RoundedRectangle(cornerRadius: Metrics.radiusM))
        .overlay(RoundedRectangle(cornerRadius: Metrics.radiusM).stroke(Palette.bezel.color, lineWidth: 1))
        .padding(Metrics.step * 3)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("invite.card")
    }
}

/// Asked before the app talks to a server it has not used (`Q-7`): the server's domain, and
/// that HollerKey connects to it, or makes an identity there, only if the person agrees.
struct ServerPrompt: View {
    let link: RoomLink
    let connect: () -> Void
    let cancel: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Metrics.step * 3) {
            Text("Join a room on \(link.server.name)?")
                .font(.system(size: Metrics.textL, weight: .bold))
                .foregroundStyle(Palette.paper.text)
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("server.name")
            Text(
                "This invite is for a HollerKey server run by someone else, not hollerkey.com. The app connects to it and makes an identity there only if you agree. Its rooms are end-to-end encrypted as everywhere, but its operator sees who connects, as hollerkey.com's does."
            )
            .foregroundStyle(Palette.mist.text)
            .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
            HStack(spacing: Metrics.step * 2) {
                Button("Cancel", action: cancel)
                    .buttonStyle(KitButton(colours: ButtonPalette.slate))
                    .accessibilityIdentifier("server.cancel")
                Button("Connect", action: connect)
                    .buttonStyle(KitButton(colours: ButtonPalette.amber))
                    .accessibilityIdentifier("server.connect")
            }
        }
        .padding(Metrics.step * 5)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(Palette.panel.color.ignoresSafeArea())
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("server.prompt")
    }
}
