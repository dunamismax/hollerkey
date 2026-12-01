import HollerKeyKit
import SwiftUI

/// Adds a self-hosted HollerKey server to the console's list (`D-12`, `Q-7`): an `https://`
/// address only (a debug build also takes plain HTTP to this Mac's loopback, as `Server`
/// does). Typing it here is the person's own choice, so it counts as agreed to; the console
/// then talks to it.
struct AddServerSheet: View {
    let add: (Server) -> Void
    let cancel: () -> Void

    @State private var address = "https://"
    @State private var refused = false
    @FocusState private var focused: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: Metrics.step * 3) {
            Text("Add a server")
                .font(.system(size: Metrics.textL, weight: .bold))
                .foregroundStyle(Palette.paper.text)
                .accessibilityAddTraits(.isHeader)
            Text(
                "A HollerKey server run by someone else. Its rooms are end-to-end encrypted as everywhere, but its operator sees who connects."
            )
            .font(.system(size: Metrics.textS))
            .foregroundStyle(Palette.mist.text)
            .fixedSize(horizontal: false, vertical: true)
            TextField("https://radio.example.org", text: $address)
                .keyboardType(.URL)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .focused($focused)
                .submitLabel(.done)
                .onSubmit(submit)
                .padding(Metrics.step * 2)
                .frame(minHeight: 44)
                .background(Palette.well.color, in: RoundedRectangle(cornerRadius: Metrics.radiusS))
                .foregroundStyle(Palette.paper.text)
                .accessibilityIdentifier("server.address")
            if refused {
                Text("That is not an https:// address of a server.")
                    .font(.system(size: Metrics.textS))
                    .foregroundStyle(Palette.transmit.text)
                    .accessibilityIdentifier("server.refused")
            }
            Spacer(minLength: 0)
            HStack(spacing: Metrics.step * 2) {
                Button("Cancel", action: cancel)
                    .buttonStyle(KitButton(colours: ButtonPalette.slate))
                Button("Add", action: submit)
                    .buttonStyle(KitButton(colours: ButtonPalette.amber))
                    .accessibilityIdentifier("server.add")
            }
        }
        .padding(Metrics.step * 5)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(Palette.panel.color.ignoresSafeArea())
        .onAppear { focused = true }
    }

    private func submit() {
        guard let server = Server(origin: address.trimmingCharacters(in: .whitespaces)) else {
            refused = true
            return
        }
        add(server)
    }
}
