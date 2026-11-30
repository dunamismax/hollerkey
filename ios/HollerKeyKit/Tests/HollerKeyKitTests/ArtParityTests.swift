import Foundation
import SwiftUI
import Testing
@testable import HollerKeyKit

extension LookRendering {
    /// The site's art in the app (P4.1): every sprite `ArtView` draws from the generated
    /// `ArtLibrary` must match what Chromium draws from the site's own SVG, at 2 and 3
    /// pixels a point. `pnpm ios:fixtures` draws the reference sheets
    /// (web/src/lib/art/ios-art.spec.ts), and Vitest fails while they are stale.
    ///
    /// The two renderers smooth edges differently (Skia and Core Graphics), so a pixel on an
    /// edge may differ; a wrong colour, a missing shape or a shape out of place moves the
    /// mean and the share of pixels far apart well past the limits below.
    @MainActor
    struct ArtParityTests {
        struct Index: Decodable {
            struct Spot: Decodable {
                let name: String
                let x: Double
                let y: Double
                let width: Double
                let height: Double
            }
            let scales: [Int]
            let pieces: [Spot]
        }

        static func index() throws -> Index {
            try JSONDecoder().decode(Index.self, from: Data(contentsOf: fixtures.appending(path: "art.json")))
        }

        /// The limits: a mean channel difference and a share of pixels far apart. A glyph is
        /// small and mostly edge, where the renderers differ.
        static let limits = (mean: 4.0, far: 0.03)

        static func within(_ difference: Bitmap.Difference) -> Bool {
            difference.mean <= limits.mean && difference.farShare <= limits.far
        }

        static func drawn(_ spot: Index.Spot, from sheet: CGImage, scale: Int) -> Bitmap {
            let s = Double(scale)
            return Bitmap(
                sheet, crop: CGRect(x: spot.x * s, y: spot.y * s, width: spot.width * s, height: spot.height * s))
        }

        @Test("every piece of the library is in the reference, and nothing else")
        func namesMatch() throws {
            let names = try Self.index().pieces.map(\.name)
            #expect(Set(names) == Set(ArtLibrary.pieces.keys))
            #expect(names.count == ArtLibrary.pieces.count)
            #expect(names.contains("mark") && names.contains("mic-off"))
        }

        @Test("ArtView draws each piece as Chromium draws the site's SVG", arguments: [2, 3])
        func matchesTheSite(scale: Int) async throws {
            let index = try Self.index()
            #expect(index.scales.contains(scale))
            let url = fixtures.appending(path: "art@\(scale)x.png")
            let sheet = try #require(Bitmap.read(url), "no reference sheet at \(url.path)")
            for spot in index.pieces {
                await Task.yield()
                let art = try #require(ArtLibrary.pieces[spot.name])
                #expect(art.width == spot.width && art.height == spot.height, "\(spot.name)'s size")
                let theirs = Self.drawn(spot, from: sheet, scale: scale)
                let ours = try #require(render(ArtView(art), width: art.width, height: art.height, scale: Double(scale)))
                #expect(!ours.isBlank, "\(spot.name) draws nothing")
                let difference = ours.difference(from: theirs)
                #expect(Self.within(difference), "\(spot.name) at @\(scale)x: \(difference)")
                if ProcessInfo.processInfo.environment["HOLLERKEY_ART_DIFF"] != nil {
                    let out = URL(filePath: NSTemporaryDirectory()).appending(path: "hollerkey-art")
                    try FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
                    try ours.write(out.appending(path: "\(spot.name)@\(scale)x-app.png"))
                    try theirs.write(out.appending(path: "\(spot.name)@\(scale)x-site.png"))
                }
            }
        }

        /// The limits catch a drawing that is wrong: each glyph against the next, and a glyph
        /// against its crossed-out self.
        @Test("the limits fail a wrong glyph")
        func limitsCatchMistakes() async throws {
            let index = try Self.index()
            let sheet = try #require(Bitmap.read(fixtures.appending(path: "art@2x.png")))
            let glyphs = index.pieces.filter { $0.name != "mark" }
            for (at, spot) in glyphs.enumerated() {
                await Task.yield()
                let other = glyphs[(at + 1) % glyphs.count]
                let art = try #require(ArtLibrary.pieces[other.name])
                let ours = try #require(render(ArtView(art), width: art.width, height: art.height, scale: 2))
                let difference = ours.difference(from: Self.drawn(spot, from: sheet, scale: 2))
                #expect(!Self.within(difference), "\(other.name) passes for \(spot.name): \(difference)")
            }
        }
    }
}
