import AVFoundation
import HollerKeyKit
import SwiftUI
import UIKit
import VisionKit

/// The console's QR scanner (P4.2b, `D-5`): the camera reads an Invite Sheet's code, and the
/// first invite link it finds is handed back to open as a tapped link would, its `#k=` Room
/// Secret kept on the device and a server the person has not used asked about first (`Q-7`).
/// A QR code that holds no invite says so and the camera keeps looking. Nothing the camera
/// sees is kept or sent. Where the device cannot scan (the Simulator, a Mac) or the camera is
/// not allowed, the sheet says how to type the channel code instead.
///
/// A debug build given `HOLLERKEY_SCAN=<text>` reads that text as the camera would, for the
/// UI tests and checks by hand in the Simulator, which has no camera.
struct QRScannerSheet: View {
    /// The text of a QR code the camera read; true when it was an invite and the sheet is done.
    let read: (String) -> Bool
    let close: () -> Void

    @State private var notice: String?
    @State private var allowed = AVCaptureDevice.authorizationStatus(for: .video)

    var body: some View {
        NavigationStack {
            VStack(spacing: Metrics.step * 4) {
                content
                Text(notice ?? "Point the camera at the QR code on someone's Invite Sheet.")
                    .font(.system(size: Metrics.textS))
                    .foregroundStyle(notice == nil ? Palette.mist.text : Palette.transmit.text)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("scan.notice")
            }
            .padding(Metrics.step * 4)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Palette.chassis.color.ignoresSafeArea())
            .navigationTitle("Scan a QR code")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel", action: close).accessibilityIdentifier("scan.cancel")
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("scan.sheet")
        .task {
            #if DEBUG
                if let text = ProcessInfo.processInfo.environment["HOLLERKEY_SCAN"] {
                    take(text)
                    return
                }
            #endif
            if allowed == .notDetermined, DataScannerViewController.isSupported {
                _ = await AVCaptureDevice.requestAccess(for: .video)
                allowed = AVCaptureDevice.authorizationStatus(for: .video)
            }
        }
    }

    @ViewBuilder private var content: some View {
        if !DataScannerViewController.isSupported {
            unavailable("This device cannot read QR codes. Type the channel code on the console instead.")
        } else if allowed == .denied || allowed == .restricted {
            VStack(spacing: Metrics.step * 3) {
                unavailable(
                    "HollerKey may not use the camera. Allow it in Settings, or type the channel code on the console instead."
                )
                Button("Open Settings") {
                    if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
                }
                .buttonStyle(SmallKey(colours: ButtonPalette.amber))
                .accessibilityIdentifier("scan.settings")
            }
        } else if allowed == .authorized {
            QRCamera(found: take)
                .clipShape(RoundedRectangle(cornerRadius: Metrics.radiusM))
                .overlay(RoundedRectangle(cornerRadius: Metrics.radiusM).stroke(Palette.amber.color, lineWidth: 2))
                .accessibilityLabel("Camera")
                .accessibilityIdentifier("scan.camera")
        } else {
            Spacer()
        }
    }

    private func unavailable(_ words: String) -> some View {
        VStack(spacing: Metrics.step * 3) {
            Image(systemName: "qrcode.viewfinder")
                .font(.system(size: 56))
                .foregroundStyle(Palette.haze.text)
                .accessibilityHidden(true)
            Text(words)
                .font(.system(size: Metrics.textM))
                .foregroundStyle(Palette.paper.text)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("scan.unavailable")
        }
        .frame(maxHeight: .infinity)
    }

    private func take(_ text: String) {
        if !read(text) { notice = RoomLink.notAnInvite }
    }
}

/// VisionKit's data scanner, reading QR codes alone, one at a time.
private struct QRCamera: UIViewControllerRepresentable {
    let found: (String) -> Void

    func makeUIViewController(context: Context) -> DataScannerViewController {
        let scanner = DataScannerViewController(
            recognizedDataTypes: [.barcode(symbologies: [.qr])], qualityLevel: .balanced,
            recognizesMultipleItems: false, isHighFrameRateTrackingEnabled: false, isPinchToZoomEnabled: true,
            isGuidanceEnabled: true, isHighlightingEnabled: true)
        scanner.delegate = context.coordinator
        return scanner
    }

    func updateUIViewController(_ scanner: DataScannerViewController, context: Context) {
        context.coordinator.found = found
        if !scanner.isScanning, DataScannerViewController.isAvailable { try? scanner.startScanning() }
    }

    static func dismantleUIViewController(_ scanner: DataScannerViewController, coordinator: Coordinator) {
        scanner.stopScanning()
    }

    func makeCoordinator() -> Coordinator { Coordinator(found: found) }

    final class Coordinator: NSObject, DataScannerViewControllerDelegate {
        var found: (String) -> Void
        /// The last text handed on, so a code held in view is read once.
        private var last: String?

        init(found: @escaping (String) -> Void) { self.found = found }

        func dataScanner(
            _ dataScanner: DataScannerViewController, didAdd addedItems: [RecognizedItem], allItems: [RecognizedItem]
        ) {
            for item in addedItems {
                guard case let .barcode(code) = item, let text = code.payloadStringValue, text != last else { continue }
                last = text
                found(text)
                return
            }
        }
    }
}
