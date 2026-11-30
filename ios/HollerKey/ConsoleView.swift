import HollerKeyKit
import SwiftUI

/// The console (the site's `/`, P3.1) as the app will have it: the mark, the four keys
/// that each make a room in one tap, and the server it talks to. Its words come from
/// `RoomWords` and its glyphs from `ArtLibrary`, both held to the site's by HollerKeyKit's
/// tests. Until the app talks to a server (P4.2) and makes rooms (P4.3a), the keys wait.
struct ConsoleView: View {
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Metrics.step * 4) {
                header
                ForEach(RoomWords.consoleActions) { action in
                    ConsoleKey(action: action)
                }
                Text("Rooms open from the app in a coming build. Until then, open hollerkey.com.")
                    .font(.system(size: Metrics.textS))
                    .foregroundStyle(Palette.mist.text)
                    .accessibilityIdentifier("console.note")
            }
            .padding(Metrics.step * 4)
            .frame(maxWidth: 560)
            .frame(maxWidth: .infinity)
        }
        .background(Palette.chassis.color.ignoresSafeArea())
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("console.ready")
    }

    private var header: some View {
        HStack(spacing: Metrics.step * 3) {
            ArtView(named: "mark")
                .frame(width: 40, height: 40)
            VStack(alignment: .leading, spacing: 2) {
                Text("HollerKey")
                    .font(.system(size: Metrics.textL, weight: .bold))
                    .foregroundStyle(Palette.paper.text)
                    .accessibilityAddTraits(.isHeader)
                Text("hollerkey.com")
                    .font(.system(size: Metrics.textS, design: .monospaced))
                    .foregroundStyle(Palette.haze.text)
            }
        }
        .padding(.bottom, Metrics.step * 2)
    }
}

/// One of the console's tall keys: its glyph left of a label and a line of hint, amber for
/// the walkie-talkie and slate for the rest, as kit.css's `.console-key` draws them.
struct ConsoleKey: View {
    let action: RoomWords.ConsoleAction

    private var colours: ButtonColours {
        action.id == "walkie_talkie" ? ButtonPalette.amber : ButtonPalette.slate
    }

    var body: some View {
        HStack(spacing: Metrics.step * 3) {
            ArtView(named: action.glyph)
                .frame(width: 24, height: 24)
                .colorMultiply(action.id == "walkie_talkie" ? Palette.well.color : .white)
            VStack(alignment: .leading, spacing: 2) {
                Text(action.label)
                    .font(.system(size: Metrics.textM, weight: .semibold))
                Text(action.hint)
                    .font(.system(size: Metrics.textS))
            }
            .foregroundStyle(colours.label.color)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, Metrics.step * 4)
        .frame(maxWidth: .infinity, minHeight: ButtonPalette.consoleHeight, alignment: .leading)
        .background(colours.face.color, in: RoundedRectangle(cornerRadius: Metrics.radiusS))
        .overlay(RoundedRectangle(cornerRadius: Metrics.radiusS).stroke(colours.edge.color, lineWidth: 1))
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityHint("Coming in a later build")
        .accessibilityIdentifier("console.\(action.id)")
    }
}
