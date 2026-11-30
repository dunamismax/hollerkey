import SwiftUI

/// Draws one of the site's drawings (`ArtLibrary`) natively, scaled to fill its frame
/// (P4.1). A shape's stroke is drawn in the shape's own space, so a scaled shape's stroke
/// scales with it, as in SVG.
public struct ArtView: View {
    public let art: Art

    public init(_ art: Art) { self.art = art }

    /// A piece of the library by name; an unknown name draws nothing.
    public init(named name: String) {
        art = ArtLibrary.pieces[name] ?? Art(width: 1, height: 1, shapes: [])
    }

    public var body: some View {
        Canvas { context, size in
            context.scaleBy(x: size.width / art.width, y: size.height / art.height)
            for shape in art.shapes {
                var drawn = context
                drawn.concatenate(shape.affine)
                let path = shape.path
                if let fill = shape.fill { drawn.fill(path, with: .color(fill.color)) }
                if let pen = shape.stroke { drawn.stroke(path, with: .color(pen.paint.color), style: pen.style) }
            }
        }
        .aspectRatio(art.width / art.height, contentMode: .fit)
        .accessibilityHidden(true)
    }
}
