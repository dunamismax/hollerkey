import Foundation

/// This build of the app, as the server sees it (P4.1).
///
/// `number` is the app's `CFBundleVersion` (`CURRENT_PROJECT_VERSION` in the Xcode
/// project; `ios/test.sh` checks the two agree). The app names it in a
/// `HollerKey-Client: ios/<number>` header on every request and on the `/ws` handshake,
/// so the server's aggregate counts can tell the app from the site; every copy of a build
/// sends the same value, so it identifies nobody (D-3).
///
/// The server names the oldest build it still serves in `GET /api/config`
/// (`oldest_app_build`). An older build asks to be updated instead of joining. Each build
/// that changes what it sends gets a new number and a new recording in
/// `web/src/lib/server/api/app-sessions/` (AGENTS.md section 8, from P4.3a).
public enum AppBuild {
    public static let number = 2

    /// The header the server reads the kind of client from.
    public static let clientHeaderName = "HollerKey-Client"
    public static var clientHeader: String { "ios/\(number)" }

    /// Whether the server still serves `build`.
    public static func isSupported(by config: ConfigResponse, build: Int = number) -> Bool {
        build >= config.oldestAppBuild
    }
}
