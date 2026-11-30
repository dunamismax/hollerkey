// Written by `pnpm art` (web/scripts/art/swift.js) from the site’s own sources.
// Never edit it by hand: change the source, run `pnpm art`, and commit both.

// The tokens: web/src/styles/theme.css and kit.css.

import Foundation

/// The palette (theme.css), by the site’s names.
public enum Palette {
    public static let well = RGB(0x07080b)
    public static let chassis = RGB(0x0e1014)
    public static let panel = RGB(0x171a21)
    public static let raised = RGB(0x232832)
    public static let bezel = RGB(0x687286)
    public static let white = RGB(0xffffff)
    public static let paper = RGB(0xeceff4)
    public static let paperDim = RGB(0xc9cfda)
    public static let mist = RGB(0xaeb6c5)
    public static let haze = RGB(0x9ea7b8)
    public static let amberDeep = RGB(0x3d2709)
    public static let amberDark = RGB(0xb8741f)
    public static let amber = RGB(0xf0a43c)
    public static let amberLight = RGB(0xffc978)
    public static let signalDeep = RGB(0x0e2a1a)
    public static let signalDark = RGB(0x1f7a48)
    public static let signal = RGB(0x5fd38d)
    public static let transmitDeep = RGB(0x3a0e0b)
    public static let transmitDark = RGB(0xc8352a)
    public static let transmit = RGB(0xff6b5e)
    public static let blueLight = RGB(0x8fbcff)
    public static let violetLight = RGB(0xb9a8ff)

    /// Every colour, by the site’s name, in theme.css’s order.
    public static let all: [(name: String, rgb: RGB)] = [
        ("well", well),
        ("chassis", chassis),
        ("panel", panel),
        ("raised", raised),
        ("bezel", bezel),
        ("white", white),
        ("paper", paper),
        ("paper-dim", paperDim),
        ("mist", mist),
        ("haze", haze),
        ("amber-deep", amberDeep),
        ("amber-dark", amberDark),
        ("amber", amber),
        ("amber-light", amberLight),
        ("signal-deep", signalDeep),
        ("signal-dark", signalDark),
        ("signal", signal),
        ("transmit-deep", transmitDeep),
        ("transmit-dark", transmitDark),
        ("transmit", transmit),
        ("blue-light", blueLight),
        ("violet-light", violetLight),
    ]
}

/// The pairs theme.spec.ts measures (src/styles/contrast.ts): text on the surfaces the
/// pages use and on colours of its own (4.5:1), and controls on what they sit on (3:1).
public enum ContrastPairs {
    public static let surfaces = ["well", "chassis", "panel", "raised"]
    public static let text = ["paper", "paper-dim", "mist", "haze", "amber", "amber-light", "signal", "transmit", "blue-light", "violet-light"]
    public static let labels: [(String, String)] = [
        ("paper", "raised"),
        ("well", "amber"),
        ("well", "amber-light"),
        ("well", "signal"),
        ("white", "transmit-dark"),
        ("white", "signal-dark"),
        ("well", "paper"),
        ("amber-light", "amber-deep"),
        ("signal", "signal-deep"),
        ("transmit", "transmit-deep"),
    ]
    public static let controls: [(String, String)] = [
        ("bezel", "well"),
        ("bezel", "chassis"),
        ("bezel", "panel"),
        ("bezel", "raised"),
        ("amber", "chassis"),
        ("amber", "panel"),
        ("amber", "raised"),
        ("amber", "well"),
        ("signal", "well"),
        ("signal", "chassis"),
        ("transmit", "well"),
        ("transmit", "chassis"),
        ("transmit-dark", "chassis"),
        ("transmit-dark", "panel"),
        ("signal-dark", "chassis"),
        ("signal-dark", "panel"),
    ]
}

/// Sizes in points, which are the site’s CSS pixels.
public enum Metrics {
    /// The spacing step: the kit’s sizes count in it.
    public static let step: Double = 4
    public static let textXS: Double = 12
    public static let textS: Double = 14
    public static let textM: Double = 16
    public static let textL: Double = 20
    public static let textXL: Double = 32
    public static let textXXL: Double = 48
    public static let radiusS: Double = 6
    public static let radiusM: Double = 12
    public static let radiusL: Double = 20
}

/// The soft shadows: under panels and keys, and under light text on a lit surface.
public enum Shadows {
    public static let elevation1 = Shadow(y: 1, blur: 2, paint: Paint(RGB(0x000000), opacity: 0.4))
    public static let elevation2 = Shadow(y: 4, blur: 14, paint: Paint(RGB(0x000000), opacity: 0.4))
    public static let elevation3 = Shadow(y: 14, blur: 36, paint: Paint(RGB(0x000000), opacity: 0.5))
    public static let textInk = Shadow(y: 1, blur: 2, paint: Paint(RGB(0x000000), opacity: 0.5))
    /// A faint edge round a frame.
    public static let edge = Paint(Palette.white, opacity: 0.07)
}

/// Motion: each of the site’s animations, its length and its curve.
public enum Motion {
    public static let easeOut = Curve(0.2, 0.7, 0.2, 1)
    public static let easeInOut = Curve(0.45, 0, 0.55, 1)
    /// `--animate-blink` (keyframes `blink`).
    public static let blink = KitAnimation(duration: 1.2, curve: easeInOut, repeats: true)
    /// `--animate-glow` (keyframes `glow`).
    public static let glow = KitAnimation(duration: 1.4, curve: easeInOut, repeats: true)
    /// `--animate-speak` (keyframes `speak`).
    public static let speak = KitAnimation(duration: 1, curve: easeInOut, repeats: true)
    /// `--animate-fade` (keyframes `fade`).
    public static let fade = KitAnimation(duration: 0.2, curve: easeOut, repeats: false)
    /// `--animate-rise` (keyframes `rise`).
    public static let rise = KitAnimation(duration: 0.24, curve: easeOut, repeats: false)
}

/// The kit’s keys (kit.css `.ui-btn`): face, face when pressed, label and edge.
public enum ButtonPalette {
    public static let slate = ButtonColours(face: Paint(Palette.raised), down: Paint(RGB(0x1a1e26)), label: Paint(Palette.paper), edge: Paint(Palette.bezel))
    public static let amber = ButtonColours(face: Paint(Palette.amber), down: Paint(Palette.amberDark), label: Paint(Palette.well), edge: Paint(Palette.white, opacity: 0.2))
    public static let signal = ButtonColours(face: Paint(Palette.signalDark), down: Paint(RGB(0x18603a)), label: Paint(Palette.white), edge: Paint(Palette.white, opacity: 0.16))
    public static let transmit = ButtonColours(face: Paint(Palette.transmitDark), down: Paint(RGB(0xa32a21)), label: Paint(Palette.white), edge: Paint(Palette.white, opacity: 0.16))
    public static let disabled = ButtonColours(face: Paint(Palette.panel), down: Paint(Palette.panel), label: Paint(Palette.haze), edge: Paint(Palette.white, opacity: 0.12))
    /// A choice that is the one chosen.
    public static let chosen = ButtonColours(face: Paint(Palette.raised), down: Paint(Palette.amber), label: Paint(Palette.well), edge: Paint(Palette.amberLight))
    public static let height: Double = 48
    public static let smallHeight: Double = 36
    public static let consoleHeight: Double = 84
}

/// The kit’s frames (kit.css `.ui-panel` and its kin): surface, rings and shadows.
public enum FramePalette {
    public static let panel = FrameColours(surface: Paint(Palette.panel), rings: [Ring(width: 1, paint: Paint(Palette.white, opacity: 0.07))], shadow: Shadows.elevation2, inner: nil)
    public static let raised = FrameColours(surface: Paint(Palette.raised), rings: [Ring(width: 1, paint: Paint(Palette.white, opacity: 0.09))], shadow: Shadows.elevation1, inner: nil)
    public static let well = FrameColours(surface: Paint(Palette.well), rings: [Ring(width: 1, paint: Paint(Palette.white, opacity: 0.07))], shadow: nil, inner: Shadow(y: 1, blur: 3, paint: Paint(RGB(0x000000), opacity: 0.6)))
    public static let amber = FrameColours(surface: Paint(Palette.panel), rings: [Ring(width: 2, paint: Paint(Palette.amber))], shadow: Shadows.elevation2, inner: nil)
    public static let alert = FrameColours(surface: Paint(Palette.transmitDeep), rings: [Ring(width: 2, paint: Paint(Palette.transmit))], shadow: Shadows.elevation2, inner: nil)
}
