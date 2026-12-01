import CoreImage
import CoreImage.CIFilterBuiltins
import Foundation

/// An invite's QR code, drawn on the device (`D-5`, as the page's qr.ts draws it, P2.2):
/// the whole link, its `#k=` Room Secret included, never leaves the device to become a
/// picture. CoreImage lays out the modules at level M (about 15% recovered, enough for a
/// screen's glare), with the standard's four modules of quiet zone around them.
public enum QRCode {
    /// The modules of the code for `text`, one bit per module, the quiet zone included:
    /// `true` for dark. Nil only if CoreImage makes nothing.
    public static func modules(_ text: String) -> [[Bool]]? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(text.utf8)
        filter.correctionLevel = "M"
        // CoreImage puts one module of white around the code: the rest of the quiet zone
        // is added below, so it has the standard's four.
        guard let image = filter.outputImage else { return nil }
        let context = CIContext(options: [.useSoftwareRenderer: true])
        let extent = image.extent.integral
        let width = Int(extent.width), height = Int(extent.height)
        var pixels = [UInt8](repeating: 0, count: width * height)
        context.render(
            image, toBitmap: &pixels, rowBytes: width, bounds: extent, format: .L8,
            colorSpace: CGColorSpaceCreateDeviceGray())
        let border = quietZone - 1
        let side = width + border * 2
        var rows = [[Bool]](repeating: [Bool](repeating: false, count: side), count: side)
        for y in 0..<height {
            for x in 0..<width where pixels[y * width + x] < 128 {
                rows[y + border][x + border] = true
            }
        }
        return rows
    }

    /// The modules around the code that scanners need clear.
    public static let quietZone = 4

    /// The code as a picture: `scale` pixels a module, black on white, edges sharp.
    public static func image(_ text: String, scale: Int = 8) -> CGImage? {
        guard let rows = modules(text), scale > 0 else { return nil }
        let side = rows.count * scale
        var pixels = [UInt8](repeating: 255, count: side * side)
        for (y, row) in rows.enumerated() {
            for (x, dark) in row.enumerated() where dark {
                for dy in 0..<scale {
                    let start = (y * scale + dy) * side + x * scale
                    for dx in 0..<scale { pixels[start + dx] = 0 }
                }
            }
        }
        guard let provider = CGDataProvider(data: Data(pixels) as CFData) else { return nil }
        return CGImage(
            width: side, height: side, bitsPerComponent: 8, bitsPerPixel: 8, bytesPerRow: side,
            space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.none.rawValue),
            provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent)
    }
}
