import XCTest

/// How long the UI tests wait (P4.1, sized as RiverMind Poker's were after its CI). CI's
/// macOS runner is sometimes many times slower than this Mac: RiverMind's once took 23 s
/// to set up a launch's automation session, and 50 s for one accessibility snapshot.
/// A wait returns as soon as its element comes, so a long one costs only a failing test.
enum UIWait {
    /// A screen: the console after a launch, a room after a tap, a label a server changes.
    static let screen: TimeInterval = 60
    /// A sheet or card a tap opens on a screen already there.
    static let sheet: TimeInterval = 30
}

extension XCUIApplication {
    /// Launches the app and waits for the console: the first screen of every launch.
    ///
    /// The console makes a guest as it opens, so the app always talks to the local server
    /// `ios/test.sh` started, never the live site.
    func launchToConsole(file: StaticString = #filePath, line: UInt = #line) {
        if launchEnvironment["HOLLERKEY_SERVER"] == nil {
            launchEnvironment["HOLLERKEY_SERVER"] =
                ProcessInfo.processInfo.environment["HOLLERKEY_SERVER"] ?? "http://127.0.0.1:4386"
        }
        launch()
        let console = descendants(matching: .any)["console.ready"].firstMatch
        XCTAssertTrue(
            console.waitForExistence(timeout: UIWait.screen), "the console did not come", file: file, line: line)
    }

    /// Taps `button` until `target` is there, three times at most. A tap can land on a
    /// banner from the system over the app's bar (RiverMind's CI simulator showed “Ready for
    /// Apple Intelligence” there, and a tap opened Settings), so the app is brought
    /// back to the front before each try, and a banner is waited out.
    @discardableResult
    func tap(
        _ button: XCUIElement, until target: XCUIElement, file: StaticString = #filePath, line: UInt = #line
    ) -> Bool {
        for _ in 0..<3 {
            if target.exists { return true }
            if state != .runningForeground {
                activate()
                _ = wait(for: .runningForeground, timeout: UIWait.sheet)
            }
            waitOutBanners()
            if button.waitForExistence(timeout: UIWait.sheet) && button.isHittable { button.tap() }
            if target.waitForExistence(timeout: UIWait.sheet) { return true }
        }
        XCTFail("\(target) did not come after tapping \(button)", file: file, line: line)
        return false
    }

    /// Hands the running app a link, as the system does when one is tapped in another app,
    /// and accepts the system's “Open in HollerKey?” if it asks. `open(_:)` is not that: it
    /// ends the app and launches it again with the link (CI run 46539935217's log: the
    /// simulator host terminated the app), so whatever the app was doing is gone.
    func hand(_ url: URL, file: StaticString = #filePath, line: UInt = #line) {
        XCUIDevice.shared.system.open(url)
        let allow = XCUIApplication(bundleIdentifier: "com.apple.springboard").buttons["Open"]
        if allow.waitForExistence(timeout: 10) { allow.tap() }
        XCTAssertTrue(
            wait(for: .runningForeground, timeout: UIWait.screen), "the app is not in front", file: file, line: line)
    }

    /// Hands the running app what the system would say of its audio session (`began`,
    /// `ended`, `resume`, `reset`, `gone`), through the debug build's Darwin notification
    /// hook: no “Open in HollerKey?” dialog to wait on, which never came while the app
    /// was in voice (ios/voice-crossplay.sh's `interruption`).
    func audioEvent(_ event: String) {
        CFNotificationCenterPostNotification(
            CFNotificationCenterGetDarwinNotifyCenter(),
            CFNotificationName("com.hollerkey.test.audio.\(event)" as CFString), nil, nil, true)
    }

    /// Answers the system's microphone question with Allow, if it asks: a fresh install
    /// (ios/voice-crossplay.sh uninstalls the app each run) asks on its first Join voice,
    /// and the join waits on the answer, so the screen would never show the Code key.
    func allowMicrophone() {
        // The alert's button and its label both match "Allow" on iOS 26: take the first.
        let allow = XCUIApplication(bundleIdentifier: "com.apple.springboard").alerts.buttons["Allow"].firstMatch
        if allow.waitForExistence(timeout: 5) { allow.tap() }
    }

    /// Waits, at most 15 s, while the system shows a notification banner.
    func waitOutBanners() {
        let banner = XCUIApplication(bundleIdentifier: "com.apple.springboard")
            .otherElements["NotificationShortLookView"]
        for _ in 0..<30 where banner.exists { usleep(500_000) }
    }
}
