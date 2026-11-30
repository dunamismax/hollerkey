import HollerKeyKit
import SwiftUI

/// A room the app is in, plainly (P4.2): its name and kind, who is in it, the connection's
/// state in words, and Leave. It shows that an invite link reached the room through the
/// app's own connection; P4.3a puts the Walkie-Talkie screen and the call screen here.
struct RoomView: View {
    let link: RoomLink
    let connection: RoomConnection
    let leave: () -> Void
    let done: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Metrics.step * 4) {
            if let end = connection.ended {
                endedView(end)
            } else if let room = connection.room {
                header(room)
                members(room)
            } else {
                Text(connection.status == .closed ? "Connection lost. Trying again…" : "Joining…")
                    .foregroundStyle(Palette.mist.text)
                    .accessibilityIdentifier("room.joining")
            }
            Spacer(minLength: 0)
            if let notice = connection.notice {
                Text(notice.text)
                    .font(.system(size: Metrics.textS))
                    .foregroundStyle(Palette.amberLight.text)
                    .accessibilityIdentifier("room.notice")
            }
            if connection.ended == nil {
                Button("Leave", role: .destructive, action: leave)
                    .buttonStyle(KitButton(colours: ButtonPalette.slate))
                    .accessibilityIdentifier("room.leave")
            }
        }
        .padding(Metrics.step * 4)
        .frame(maxWidth: 560, maxHeight: .infinity, alignment: .topLeading)
        .frame(maxWidth: .infinity)
        .background(Palette.chassis.color.ignoresSafeArea())
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("room.ready")
    }

    private func header(_ room: RoomState) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(room.name)
                .font(.system(size: Metrics.textL, weight: .bold))
                .foregroundStyle(Palette.paper.text)
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("room.name")
            Text("\(RoomWords.roomKind(room)) on \(link.server.name)")
                .font(.system(size: Metrics.textS))
                .foregroundStyle(Palette.haze.text)
                .accessibilityIdentifier("room.kind")
            if connection.status == .closed {
                Text("Connection lost. Trying again…")
                    .font(.system(size: Metrics.textS))
                    .foregroundStyle(Palette.amberLight.text)
            }
        }
    }

    private func members(_ room: RoomState) -> some View {
        VStack(alignment: .leading, spacing: Metrics.step * 2) {
            Text(room.members.count == 1 ? "1 person here" : "\(room.members.count) people here")
                .font(.system(size: Metrics.textS, weight: .semibold))
                .foregroundStyle(Palette.mist.text)
                .accessibilityIdentifier("room.count")
            ForEach(room.members) { member in
                HStack {
                    Text(member.callsign)
                        .foregroundStyle(Palette.paper.text)
                    if member.ref == connection.guest?.ref {
                        Text("You").font(.system(size: Metrics.textXS)).foregroundStyle(Palette.haze.text)
                    }
                }
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("room.member")
            }
        }
    }

    @ViewBuilder private func endedView(_ end: RoomEnd) -> some View {
        Text(Self.words(end))
            .foregroundStyle(Palette.paper.text)
            .accessibilityIdentifier("room.ended")
        Button("Back to the console", action: done)
            .buttonStyle(KitButton(colours: ButtonPalette.amber))
            .accessibilityIdentifier("room.done")
    }

    static func words(_ end: RoomEnd) -> String {
        switch end {
        case .left: "You left the room."
        case .closed: "The room has closed."
        case let .notFound(text), let .full(text), let .unauthorized(text): text
        }
    }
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
