import XCTest

/// The app's first screen (P4.1, P4.3a): it launches to the console, which makes the guest
/// on the server, shows the mark and the four keys in the site's words, reads them to
/// VoiceOver as buttons, and holds them on an iPhone in either orientation; the callsign
/// is randomized and burned, and the room options say what they choose.
@MainActor
final class ConsoleUITests: XCTestCase {
    override func setUp() {
        continueAfterFailure = false
    }

    func testTheConsoleShowsItsKeys() {
        let app = XCUIApplication()
        app.launchToConsole()
        for (id, label) in [
            ("walkie_talkie", "New Walkie-Talkie"), ("line", "Drop a Line"), ("call", "Start Group Call"),
            ("meeting", "Start Group Meeting"),
        ] {
            let key = app.buttons["console.\(id)"]
            XCTAssertTrue(key.waitForExistence(timeout: UIWait.sheet), "no \(id) key")
            XCTAssertTrue(key.label.contains(label), "\(id) reads \(key.label)")
            XCTAssertGreaterThanOrEqual(key.frame.height, 44, "\(id) is too small to tap")
        }
        XCTAssertTrue(app.staticTexts["HollerKey"].exists)
        XCTAssertTrue(app.descendants(matching: .any)["console.status"].waitForExistence(timeout: UIWait.sheet))
    }

    func testTheCallsignIsRandomizedAndBurned() {
        let app = XCUIApplication()
        app.launchToConsole()
        let status = app.descendants(matching: .any)["console.status"]
        let onAir = NSPredicate(format: "label == %@", "On the air")
        wait(for: [expectation(for: onAir, evaluatedWith: status)], timeout: UIWait.screen)
        let callsign = app.staticTexts["console.callsign"]
        let first = callsign.label
        XCTAssertNotEqual(first, "· · ·")
        app.buttons["console.randomize"].tap()
        let changed = NSPredicate(format: "label != %@", first)
        wait(for: [expectation(for: changed, evaluatedWith: callsign)], timeout: UIWait.sheet)
        let second = callsign.label
        app.buttons["console.burn"].tap()
        app.buttons["console.burn.confirm"].tap()
        wait(for: [expectation(for: NSPredicate(format: "label != %@", second), evaluatedWith: callsign)], timeout: UIWait.sheet)
        wait(for: [expectation(for: onAir, evaluatedWith: status)], timeout: UIWait.sheet)
    }

    func testTheRoomOptionsSayWhatTheyChoose() {
        let app = XCUIApplication()
        app.launchToConsole()
        app.buttons["console.options"].tap()
        let persistent = app.buttons["option.persistent"]
        XCTAssertTrue(persistent.waitForExistence(timeout: UIWait.sheet))
        XCTAssertTrue(app.buttons["option.ephemeral"].isSelected)
        XCTAssertTrue(app.staticTexts["An ephemeral room is never written down, and is gone the moment it empties."].exists)
        persistent.tap()
        XCTAssertTrue(persistent.isSelected)
        XCTAssertTrue(
            app.staticTexts[
                "A Persistent Channel is kept, with a link that keeps working, until nobody joins it for 30 days."
            ].waitForExistence(timeout: UIWait.sheet))
        app.buttons["option.open"].tap()
        XCTAssertTrue(app.staticTexts["Anyone keys up at any time."].waitForExistence(timeout: UIWait.sheet))
    }

    func testTheKeysStayOnScreenInLandscape() {
        let app = XCUIApplication()
        app.launchToConsole()
        XCUIDevice.shared.orientation = .landscapeLeft
        defer { XCUIDevice.shared.orientation = .portrait }
        let key = app.buttons["console.walkie_talkie"]
        XCTAssertTrue(key.waitForExistence(timeout: UIWait.sheet))
        XCTAssertTrue(app.windows.firstMatch.frame.contains(key.frame), "the first key is off the screen")
    }
}
