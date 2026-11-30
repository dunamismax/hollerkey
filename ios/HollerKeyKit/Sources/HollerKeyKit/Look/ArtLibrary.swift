// Written by `pnpm art` (web/scripts/art/swift.js) from the site’s own sources.
// Never edit it by hand: change the source, run `pnpm art`, and commit both.

// The art: every sprite of web/scripts/art/ui.js, read back from the SVG it draws
// into the shapes `ArtView` draws.

public enum ArtLibrary {
    /// Each piece by the name of its file without `glyph-`: `mic`, `mic-off`, `radio`,
    /// `shield`, `mark` and so on.
    public static let pieces: [String: Art] = [
        "radio": Art(width: 24, height: 24, shapes: [
            ArtShape(.path("M15 3.5v4"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
            ArtShape(.path("M8.5 7.5h7a2 2 0 0 1 2 2v10.5a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2v-10.5a2 2 0 0 1 2-2z"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
            ArtShape(.path("M9.5 10.5h5v3h-5z"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
            ArtShape(.path("M9.5 16.5h5"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
            ArtShape(.path("M9.5 19h5"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
        ]),
        "call": Art(width: 24, height: 24, shapes: [
            ArtShape(.path("M6 3.5h3l1.5 4.5-2 1.5a10 10 0 0 0 6 6l1.5-2 4.5 1.5v3a1.5 1.5 0 0 1-1.5 1.5A15.5 15.5 0 0 1 4.5 5 1.5 1.5 0 0 1 6 3.5z"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
        ]),
        "meeting": Art(width: 24, height: 24, shapes: [
            ArtShape(.path("M12 5.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5z"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
            ArtShape(.path("M7.5 18.5a4.5 4.5 0 0 1 9 0"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
            ArtShape(.path("M5.5 9a2 2 0 1 1 0 4 2 2 0 0 1 0-4z"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
            ArtShape(.path("M18.5 9a2 2 0 1 1 0 4 2 2 0 0 1 0-4z"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
            ArtShape(.path("M2.5 18a3.5 3.5 0 0 1 4-3.4"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
            ArtShape(.path("M21.5 18a3.5 3.5 0 0 0-4-3.4"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
        ]),
        "line": Art(width: 24, height: 24, shapes: [
            ArtShape(.path("M6 3.5h3l1.5 4.5-2 1.5a10 10 0 0 0 6 6l1.5-2 4.5 1.5v3a1.5 1.5 0 0 1-1.5 1.5A15.5 15.5 0 0 1 4.5 5 1.5 1.5 0 0 1 6 3.5z"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
            ArtShape(.path("M15 3.5a5.5 5.5 0 0 1 5.5 5.5"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
            ArtShape(.path("M15 7a2 2 0 0 1 2 2"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
        ]),
        "mic": Art(width: 24, height: 24, shapes: [
            ArtShape(.path("M9 6a3 3 0 0 1 6 0v5a3 3 0 0 1-6 0z"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
            ArtShape(.path("M6 11a6 6 0 0 0 12 0"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
            ArtShape(.path("M12 17v4"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
            ArtShape(.path("M8.5 21h7"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
        ]),
        "mic-off": Art(width: 24, height: 24, shapes: [
            ArtShape(.path("M9 6a3 3 0 0 1 6 0v5a3 3 0 0 1-6 0z"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
            ArtShape(.path("M6 11a6 6 0 0 0 12 0"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
            ArtShape(.path("M12 17v4"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
            ArtShape(.path("M8.5 21h7"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
            ArtShape(.path("M4 4L20 20"), fill: Paint(RGB(0x000000)), stroke: Pen(Paint(Palette.chassis), width: 4, cap: .round, join: .miter)),
            ArtShape(.path("M4 4L20 20"), fill: Paint(RGB(0x000000)), stroke: Pen(Paint(Palette.transmit), width: 1.75, cap: .round, join: .miter)),
        ]),
        "listen": Art(width: 24, height: 24, shapes: [
            ArtShape(.path("M4.5 15v-3a7.5 7.5 0 0 1 15 0v3"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
            ArtShape(.path("M4.5 14.5h2.5v6h-1a1.5 1.5 0 0 1-1.5-1.5z"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
            ArtShape(.path("M19.5 14.5h-2.5v6h1a1.5 1.5 0 0 0 1.5-1.5z"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
        ]),
        "deafen": Art(width: 24, height: 24, shapes: [
            ArtShape(.path("M4.5 15v-3a7.5 7.5 0 0 1 15 0v3"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
            ArtShape(.path("M4.5 14.5h2.5v6h-1a1.5 1.5 0 0 1-1.5-1.5z"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
            ArtShape(.path("M19.5 14.5h-2.5v6h1a1.5 1.5 0 0 0 1.5-1.5z"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
            ArtShape(.path("M4 4L20 20"), fill: Paint(RGB(0x000000)), stroke: Pen(Paint(Palette.chassis), width: 4, cap: .round, join: .miter)),
            ArtShape(.path("M4 4L20 20"), fill: Paint(RGB(0x000000)), stroke: Pen(Paint(Palette.transmit), width: 1.75, cap: .round, join: .miter)),
        ]),
        "speaker": Art(width: 24, height: 24, shapes: [
            ArtShape(.path("M4 9.5h3.5l4.5-4v13l-4.5-4H4z"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
            ArtShape(.path("M15.5 9a4 4 0 0 1 0 6"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
            ArtShape(.path("M18 6.5a7.5 7.5 0 0 1 0 11"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
        ]),
        "hand": Art(width: 24, height: 24, shapes: [
            ArtShape(.path("M8.5 12.5V6.5a1.25 1.25 0 0 1 2.5 0v5"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
            ArtShape(.path("M11 11.5V4.75a1.25 1.25 0 0 1 2.5 0v6.75"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
            ArtShape(.path("M13.5 11.5V5.75a1.25 1.25 0 0 1 2.5 0v6.75"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
            ArtShape(.path("M16 12.5V8.25a1.25 1.25 0 0 1 2.5 0v6.25a6.5 6.5 0 0 1-6.5 6.5h-0.5a5.5 5.5 0 0 1-4.6-2.5l-2.6-4a1.4 1.4 0 0 1 2.2-1.7l1-.5"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
        ]),
        "link": Art(width: 24, height: 24, shapes: [
            ArtShape(.path("M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
            ArtShape(.path("M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
        ]),
        "qr": Art(width: 24, height: 24, shapes: [
            ArtShape(.path("M4 4h6v6h-6z"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
            ArtShape(.path("M14 4h6v6h-6z"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
            ArtShape(.path("M4 14h6v6h-6z"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
            ArtShape(.rect(6.25, 6.25, 1.5, 1.5, 0), fill: Paint(Palette.paper)),
            ArtShape(.rect(16.25, 6.25, 1.5, 1.5, 0), fill: Paint(Palette.paper)),
            ArtShape(.rect(6.25, 16.25, 1.5, 1.5, 0), fill: Paint(Palette.paper)),
            ArtShape(.rect(14, 14, 2.5, 2.5, 0), fill: Paint(Palette.paper)),
            ArtShape(.rect(17.5, 17.5, 2.5, 2.5, 0), fill: Paint(Palette.paper)),
            ArtShape(.rect(17.5, 14, 2.5, 2.5, 0), fill: Paint(Palette.paper)),
            ArtShape(.rect(14, 17.5, 2.5, 2.5, 0), fill: Paint(Palette.paper)),
        ]),
        "lock": Art(width: 24, height: 24, shapes: [
            ArtShape(.path("M6.5 10.5h11a1.5 1.5 0 0 1 1.5 1.5v7a1.5 1.5 0 0 1-1.5 1.5h-11a1.5 1.5 0 0 1-1.5-1.5v-7a1.5 1.5 0 0 1 1.5-1.5z"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
            ArtShape(.path("M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
            ArtShape(.circle(12, 15.5, 1.4), fill: Paint(Palette.paper)),
        ]),
        "shield": Art(width: 24, height: 24, shapes: [
            ArtShape(.path("M12 3l7 3v5.5c0 4.4-3 8-7 9.5-4-1.5-7-5.1-7-9.5V6z"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
            ArtShape(.path("M8.75 12l2.25 2.25 4.25-4.5"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
        ]),
        "signal": Art(width: 24, height: 24, shapes: [
            ArtShape(.rect(4, 16, 3, 4, 1), fill: Paint(Palette.paper)),
            ArtShape(.rect(8.75, 12.5, 3, 7.5, 1), fill: Paint(Palette.paper)),
            ArtShape(.rect(13.5, 8.5, 3, 11.5, 1), fill: Paint(Palette.paper)),
            ArtShape(.rect(18.25, 4, 3, 16, 1), fill: Paint(Palette.paper)),
        ]),
        "settings": Art(width: 24, height: 24, shapes: [
            ArtShape(.path("M4 7h16"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
            ArtShape(.path("M4 12h16"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
            ArtShape(.path("M4 17h16"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
            ArtShape(.circle(9, 7, 2), fill: Paint(Palette.chassis), stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .butt, join: .miter)),
            ArtShape(.circle(15.5, 12, 2), fill: Paint(Palette.chassis), stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .butt, join: .miter)),
            ArtShape(.circle(7.5, 17, 2), fill: Paint(Palette.chassis), stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .butt, join: .miter)),
        ]),
        "burn": Art(width: 24, height: 24, shapes: [
            ArtShape(.path("M12 3c.8 3.4 5.5 5.6 5.5 10.5a5.5 5.5 0 0 1-11 0c0-2.4 1.1-4 2.4-5.3.2 1.8 1.1 2.8 2.4 3.3-.8-2.6-.5-5.6.7-8.5z"), fill: nil, stroke: Pen(Paint(Palette.paper), width: 1.75, cap: .round, join: .round)),
        ]),
        "mark": Art(width: 32, height: 32, shapes: [
            ArtShape(.path("M20 3.5L20 9.5"), fill: Paint(RGB(0x000000)), stroke: Pen(Paint(Palette.amber), width: 2.2, cap: .round, join: .miter)),
            ArtShape(.rect(7.2, 13, 2.8, 6.5, 1.2), fill: Paint(Palette.amber)),
            ArtShape(.rect(9.5, 8.5, 13, 20, 3), fill: Paint(Palette.amber)),
            ArtShape(.rect(12, 11.5, 8, 5, 1.2), fill: Paint(Palette.chassis)),
            ArtShape(.circle(14.5, 14, 1.1), fill: Paint(Palette.signal)),
            ArtShape(.path("M12.8 20.5L19.2 20.5"), fill: Paint(RGB(0x000000)), stroke: Pen(Paint(Palette.chassis), width: 1.4, cap: .round, join: .miter)),
            ArtShape(.path("M12.8 23L19.2 23"), fill: Paint(RGB(0x000000)), stroke: Pen(Paint(Palette.chassis), width: 1.4, cap: .round, join: .miter)),
            ArtShape(.path("M12.8 25.5L19.2 25.5"), fill: Paint(RGB(0x000000)), stroke: Pen(Paint(Palette.chassis), width: 1.4, cap: .round, join: .miter)),
        ]),
    ]
}
