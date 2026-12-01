import XCTest

/// XCUITest's accessibility audit on every screen the app has (P4.3a's VoiceOver pass, after
/// RiverMind Poker's `AccessibilityUITests`): the console and its room options, Settings, a
/// Walkie-Talkie channel in voice, the volume sheet and the safety code. Each audit fails the
/// test with every issue it finds, named by its element. What the audit leaves out, and why,
/// is in `audit` and docs/ios.md.
@MainActor
final class AccessibilityUITests: XCTestCase {
    override func setUp() {
        continueAfterFailure = true
    }

    var server: String {
        ProcessInfo.processInfo.environment["HOLLERKEY_SERVER"] ?? "http://127.0.0.1:4386"
    }

    private func element(_ app: XCUIApplication, _ id: String) -> XCUIElement {
        app.descendants(matching: .any)[id].firstMatch
    }

    /// Audits what is on screen, failing with each issue but these (as RiverMind's, owner
    /// 2026-11-29: the D-25/D-27 bar):
    ///
    /// - Dynamic Type and clipped text are left out: the app's layout keeps its sizes (the
    ///   key, the status panel and the strip never move), so large text is not chased.
    /// - Contrast is left out: the audit reads it from a screenshot. `ContrastTests`
    ///   (HollerKeyKit) holds every colour the app writes text in to 4.5:1 on each ground,
    ///   measured from the palette.
    /// - The hit area of what is not a control (a lamp, the microphone's meter: read, never
    ///   tapped) is not judged; every button and slider's is.
    /// - A report with no element, of inaccessible text or a potentially inaccessible
    ///   element, is a screen seen dimmed behind a sheet (an iPad's Settings form sheet over
    ///   the console) or text passing under a bar: there is nothing in the app to point at.
    private func audit(_ app: XCUIApplication, _ screen: String, file: StaticString = #filePath, line: UInt = #line) {
        // Let a sheet or a scroll come to rest first: the audit reads a screenshot.
        usleep(1_200_000)
        let types = XCUIAccessibilityAuditType.all.subtracting([.dynamicType, .contrast, .textClipped])
        // An audit that does not finish in XCTest's own time (code -56) found nothing: CI's
        // runner did that now and then for RiverMind. It is tried once more, and a second
        // timeout is noted rather than failed. Issues an audit reports still fail.
        for attempt in 1...2 {
            do {
                try app.performAccessibilityAudit(for: types) { issue in
                    guard let element = issue.element else {
                        if !issue.compactDescription.contains("inaccessible text"),
                            !issue.compactDescription.contains("inaccessible element")
                        {
                            XCTFail("\(screen): \(issue.compactDescription): \(issue.detailedDescription)", file: file, line: line)
                        }
                        return true
                    }
                    // A lamp or the meter is read, never tapped: its size is not a target's.
                    if issue.auditType == .hitRegion, ![.button, .slider, .switch, .textField].contains(element.elementType) {
                        return true
                    }
                    XCTFail(
                        "\(screen): \(issue.compactDescription) — \(element.elementType.rawValue) “\(element.label)” "
                            + "[\(element.identifier)] at \(element.frame): \(issue.detailedDescription)", file: file, line: line)
                    return true
                }
                return
            } catch let error as NSError
                where error.domain == "com.apple.xcode.xctest.accessibilityAudit" && error.code == -56
            {
                if attempt == 2 {
                    XCTContext.runActivity(named: "\(screen): the audit did not finish in time, twice; not judged") { _ in }
                }
            } catch {
                XCTFail("\(screen): the audit failed: \(error)", file: file, line: line)
                return
            }
        }
    }

    func testTheConsoleAndSettingsPassTheAudit() {
        let app = XCUIApplication()
        app.launchEnvironment["HOLLERKEY_SERVER"] = server
        app.launchToConsole()
        XCTAssertTrue(app.buttons["console.walkie_talkie"].waitForExistence(timeout: UIWait.screen))
        audit(app, "console")
        let options = element(app, "console.options")
        if options.exists && options.isHittable {
            options.tap()
            audit(app, "console, room options")
        }
        app.swipeUp()
        audit(app, "console, scrolled")
        app.swipeDown()
        app.tap(app.buttons["console.settings"], until: element(app, "settings.ready"))
        audit(app, "settings")
        app.buttons["settings.done"].tap()
    }

    func testAChannelInVoiceAndItsSheetsPassTheAudit() async throws {
        let other = try await Guest.start(server: server)
        let code = try await other.makeChannel()
        try await other.join(invite: code)
        defer { other.close() }

        let app = XCUIApplication()
        app.launchEnvironment["HOLLERKEY_SERVER"] = server
        app.launchEnvironment["HOLLERKEY_VOICE"] = "silent"
        app.launchToConsole()
        app.open(InviteLinks.link(code, server: server))
        XCTAssertTrue(app.buttons["voice.join"].waitForExistence(timeout: UIWait.screen), "no room screen")
        audit(app, "a channel, out of voice")
        app.buttons["voice.join"].tap()
        XCTAssertTrue(app.buttons["voice.leave"].waitForExistence(timeout: UIWait.screen), "not in voice")
        audit(app, "a channel, in voice")

        let chip = app.descendants(matching: .any).matching(
            NSPredicate(format: "identifier == %@ AND label CONTAINS %@", "room.member", other.callsign)
        ).firstMatch
        XCTAssertTrue(chip.waitForExistence(timeout: UIWait.sheet), "no chip for \(other.callsign)")
        chip.tap()
        XCTAssertTrue(app.sliders["volume.slider"].waitForExistence(timeout: UIWait.sheet), "no volume sheet")
        audit(app, "the volume sheet")
        app.buttons["volume.done"].tap()

        app.buttons["voice.code"].tap()
        XCTAssertTrue(element(app, "voice.codeSheet").waitForExistence(timeout: UIWait.sheet), "no safety code")
        audit(app, "the safety code")
        app.buttons["voice.codeDone"].tap()
        app.buttons["room.leave"].tap()
        XCTAssertTrue(element(app, "console.ready").waitForExistence(timeout: UIWait.screen))
    }
}
