import Testing
@testable import HollerKeyKit

/// The app's colours, measured as the site's theme.spec.ts measures its own (P4.1), from
/// the pairs contrast.ts lists (generated into `ContrastPairs`): WCAG 2.2 AA's 4.5:1 for
/// text on every surface and on colours of its own, 3:1 for controls, and 7:1 for the
/// colours Increase Contrast raises secondary text to.
struct ContrastTests {
    static func colour(_ name: String) -> RGB {
        Palette.all.first { $0.name == name }!.rgb
    }

    /// The system's own grounds the app's lists and sheets put text on, in the dark
    /// appearance the app always takes (Q-10): a grouped list's row, and a row in a sheet.
    static let systemRows = [RGB(0x1c1c1e), RGB(0x2c2c2e)]

    @Test func everyTextColourReadsOnEverySurface() {
        for text in ContrastPairs.text {
            for ground in ContrastPairs.surfaces.map(Self.colour) + Self.systemRows {
                let ratio = Self.colour(text).contrast(with: ground)
                #expect(ratio >= 4.5, "\(text) on \(ground) is \(ratio):1")
            }
        }
    }

    @Test func labelsAndControlsRead() {
        for (text, ground) in ContrastPairs.labels {
            #expect(Self.colour(text).contrast(with: Self.colour(ground)) >= 4.5, "\(text) on \(ground)")
        }
        for (control, ground) in ContrastPairs.controls {
            #expect(Self.colour(control).contrast(with: Self.colour(ground)) >= 3, "\(control) on \(ground)")
        }
    }

    @Test func increaseContrastRaisesSecondaryText() {
        for colour in [Palette.haze, Palette.mist, Palette.paperDim] {
            let raised = colour.raised
            #expect(raised != colour)
            #expect(raised.luminance > colour.luminance)
            for ground in [Palette.well, Palette.chassis, Palette.panel, Palette.raised] + Self.systemRows {
                #expect(raised.contrast(with: ground) >= 7, "\(raised) on \(ground)")
            }
        }
        #expect(Palette.amber.raised == Palette.amber)
    }
}
