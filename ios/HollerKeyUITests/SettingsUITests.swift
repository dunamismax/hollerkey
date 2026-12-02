import XCTest

/// Settings and the per-person volume (P5.3): the voice quality preset, the device's voice
/// diagnostics log with Copy and Clear, what the debug build's audio hook posts noted there,
/// and a volume of 0 to 200% given someone in the room from the member strip.
@MainActor
final class SettingsUITests: XCTestCase {
    override func setUp() {
        continueAfterFailure = false
    }

    var server: String {
        ProcessInfo.processInfo.environment["HOLLERKEY_SERVER"] ?? "http://127.0.0.1:4386"
    }

    func testSettingsShowThePresetAndTheLog() {
        let app = XCUIApplication()
        app.launchToConsole()
        app.tap(app.buttons["console.settings"], until: app.descendants(matching: .any)["settings.ready"].firstMatch)
        let preset = app.buttons["settings.preset"]
        XCTAssertTrue(preset.waitForExistence(timeout: UIWait.sheet), "no preset")
        XCTAssertTrue(preset.label.contains("Standard"), "the preset reads \(preset.label)")
        let copy = app.buttons["settings.copyDiary"]
        let clear = app.buttons["settings.clearDiary"]
        // Settings is a lazy SwiftUI List; scroll down to the Voice diagnostics section so
        // its cells are instantiated on smaller phone screens.
        for _ in 0..<5 where !copy.exists || !clear.exists { app.swipeUp() }
        XCTAssertTrue(copy.waitForExistence(timeout: UIWait.sheet), "no Copy the log button in Settings")
        // Cleared, the log says it is empty and Copy waits for something to copy.
        if clear.exists && clear.isEnabled { clear.tap() }
        XCTAssertTrue(
            app.staticTexts["settings.diaryEmpty"].waitForExistence(timeout: UIWait.sheet),
            "empty diagnostics note did not appear after clearing")
        XCTAssertFalse(copy.isEnabled, "Copy the log stayed enabled on an empty log")
        app.buttons["settings.done"].tap()
        XCTAssertTrue(
            app.buttons["console.walkie_talkie"].waitForExistence(timeout: UIWait.sheet),
            "console did not reappear after closing Settings")
    }

    func testAVolumeIsGivenSomeoneInTheRoom() async throws {
        let other = try await Guest.start(server: server)
        let code = try await other.makeChannel()
        try await other.join(invite: code)

        let app = XCUIApplication()
        app.launchEnvironment["HOLLERKEY_SERVER"] = server
        app.launchEnvironment["HOLLERKEY_VOICE"] = "silent"
        app.launchToConsole()
        app.open(InviteLinks.link(code, server: server))
        let count = app.staticTexts["room.count"]
        XCTAssertTrue(count.waitForExistence(timeout: UIWait.screen), "no room screen")
        let two = expectation(for: NSPredicate(format: "label == %@", "2 of 50 here"), evaluatedWith: count)
        await fulfillment(of: [two], timeout: UIWait.sheet)
        let chip = app.descendants(matching: .any).matching(
            NSPredicate(format: "identifier == %@ AND label CONTAINS %@", "room.member", other.callsign)
        ).firstMatch
        XCTAssertTrue(chip.waitForExistence(timeout: UIWait.sheet), "no chip for \(other.callsign)")
        chip.tap()
        let slider = app.sliders["volume.slider"]
        XCTAssertTrue(slider.waitForExistence(timeout: UIWait.sheet), "no volume sheet")
        XCTAssertEqual(app.staticTexts["volume.value"].label, "Volume 100%")
        // XCUITest moves a slider near the position asked, not onto it, and on CI's slow
        // runner far from it (run 46651752116 asked for 150% and got 105%): what matters
        // is a volume other than 100% reaching the chip, so read what it set, and move it
        // again if it stayed at 100%.
        let value = app.staticTexts["volume.value"]
        var label = value.label
        for position in [0.75, 0.9, 0.3] {
            slider.adjust(toNormalizedSliderPosition: position)
            // The value can still move after `adjust` returns (run 46559777435 read 160%
            // and the chip never said it): read it once it holds still.
            label = value.label
            for _ in 0..<20 {
                usleep(300_000)
                let now = value.label
                if now == label { break }
                label = now
            }
            if label != "Volume 100%" { break }
        }
        let percent = try XCTUnwrap(Int(label.dropFirst("Volume ".count).dropLast()), label)
        XCTAssertTrue((0...200).contains(percent) && percent != 100, "the slider set \(label)")
        app.buttons["volume.done"].tap()
        // The chip says the volume given, as long as it is not 100%: wait for any volume on
        // it, then name both if it is not the one the sheet said.
        let marked = expectation(for: NSPredicate(format: "label MATCHES %@", ".*[0-9]+%.*"), evaluatedWith: chip)
        await fulfillment(of: [marked], timeout: UIWait.sheet)
        XCTAssertTrue(chip.label.contains("\(percent)%"), "the sheet said \(label), the chip says \(chip.label)")
        chip.tap()
        XCTAssertTrue(app.buttons["volume.reset"].waitForExistence(timeout: UIWait.sheet))
        app.buttons["volume.reset"].tap()
        app.buttons["volume.done"].tap()
        other.close()
        app.buttons["room.leave"].tap()
    }

    func testTheAudioHookIsNotedInTheLog() {
        let app = XCUIApplication()
        app.launchToConsole()
        // Out of voice the owner ignores an interruption, but a lost route is noted.
        app.audioEvent("gone")
        app.tap(app.buttons["console.settings"], until: app.descendants(matching: .any)["settings.ready"].firstMatch)
        let noted = app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "route lost")).firstMatch
        for _ in 0..<5 where !noted.exists { app.swipeUp() }
        XCTAssertTrue(noted.waitForExistence(timeout: UIWait.sheet), "the hook's event is not in the log")
        app.buttons["settings.done"].tap()
    }
}
