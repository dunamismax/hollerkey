import HollerKeyKit
import SwiftUI

/// The iPhone and iPad app (docs/ios.md). Everything that is not a screen lives in
/// HollerKeyKit; this target holds the screens and the platform's wiring. P4.1 gives it
/// its first screen, the console as the site draws it; P4.2 connects it to a server and
/// P4.3a makes its keys work.
@main
struct HollerKeyApp: App {
    var body: some Scene {
        WindowGroup {
            ConsoleView()
                .preferredColorScheme(.dark)
                .tint(Palette.amber.color)
        }
    }
}
