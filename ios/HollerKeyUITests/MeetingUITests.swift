import XCTest

/// The app's meeting (P4.3b): raised hands in the member strip, the person sheet's mute,
/// block and report, and the host's controls (the lock, the waiting lobby with someone let
/// in, the mode switched live), each against a local server with a raw guest beside the app.
@MainActor
final class MeetingUITests: XCTestCase {
    override func setUp() {
        continueAfterFailure = false
    }

    var server: String {
        ProcessInfo.processInfo.environment["HOLLERKEY_SERVER"] ?? "http://127.0.0.1:4386"
    }

    /// The app in the guest's room, through its invite, with two people there.
    func enter(_ code: String) async -> XCUIApplication {
        let app = XCUIApplication()
        app.launchEnvironment["HOLLERKEY_SERVER"] = server
        app.launchEnvironment["HOLLERKEY_VOICE"] = "silent"
        app.launchToConsole()
        app.open(InviteLinks.link(code, server: server))
        let count = app.staticTexts["room.count"]
        XCTAssertTrue(count.waitForExistence(timeout: UIWait.screen), "no room screen")
        let two = expectation(for: NSPredicate(format: "label == %@", "2 of 50 here"), evaluatedWith: count)
        await fulfillment(of: [two], timeout: UIWait.sheet)
        return app
    }

    func chip(_ app: XCUIApplication, _ callsign: String) -> XCUIElement {
        app.descendants(matching: .any).matching(
            NSPredicate(format: "identifier == %@ AND label CONTAINS %@", "room.member", callsign)
        ).firstMatch
    }

    func expect(_ element: XCUIElement, _ format: String, _ value: String) async {
        let met = expectation(for: NSPredicate(format: format, value), evaluatedWith: element)
        await fulfillment(of: [met], timeout: UIWait.sheet)
    }

    func testHandsAndThePersonSheet() async throws {
        let host = try await Guest.start(server: server)
        let code = try await host.makeChannel(mode: "meeting")
        try await host.join(invite: code)
        try await host.raiseHand()
        let app = await enter(code)
        let theirs = chip(app, host.callsign)
        XCTAssertTrue(theirs.waitForExistence(timeout: UIWait.sheet), "no chip for \(host.callsign)")
        await expect(theirs, "label CONTAINS %@", "Hand 1")
        // The app's own hand goes up second in line.
        app.buttons["room.hand"].tap()
        await expect(app.buttons["room.hand"], "label == %@", "Lower your hand")
        await expect(chip(app, "You"), "label CONTAINS %@", "Hand 2")
        // Not the host here: their sheet has no host controls.
        XCTAssertFalse(app.buttons["room.host"].exists)
        theirs.tap()
        XCTAssertTrue(app.staticTexts["person.hand"].waitForExistence(timeout: UIWait.sheet), "no person sheet")
        XCTAssertEqual(app.staticTexts["person.hand"].label, "Hand raised, first in line.")
        XCTAssertFalse(app.buttons["person.kick"].exists)
        app.buttons["person.mute"].tap()
        await expect(app.buttons["person.mute"], "label == %@", "Unmute here")
        app.buttons["person.block"].tap()
        await expect(app.staticTexts["person.said"], "label == %@", "Blocked: neither of you hears the other.")
        app.buttons["person.block"].tap()
        await expect(app.staticTexts["person.said"], "label == %@", "Unblocked.")
        app.buttons["person.report"].tap()
        app.buttons["person.reportConfirm"].tap()
        await expect(app.staticTexts["person.said"], "label == %@", "Reported. Thank you.")
        app.buttons["person.mute"].tap()
        app.buttons["volume.done"].tap()
        app.buttons["room.hand"].tap()
        await expect(app.buttons["room.hand"], "label == %@", "Raise your hand")
        host.close()
        app.buttons["room.leave"].tap()
    }

    func testTheHostLocksLetsAKnockInAndSwitchesTheMode() async throws {
        let maker = try await Guest.start(server: server)
        let code = try await maker.makeChannel(mode: "meeting")
        try await maker.join(invite: code)
        let app = await enter(code)
        // The maker leaves: the app, in longest, is the host now.
        try await maker.leave()
        let hostKey = app.buttons["room.host"]
        XCTAssertTrue(hostKey.waitForExistence(timeout: UIWait.sheet), "the app was not made host")
        app.tap(hostKey, until: app.descendants(matching: .any)["host.ready"].firstMatch)
        XCTAssertEqual(
            app.staticTexts["host.nobodyWaiting"].label, "The waiting lobby is off: links let people straight in.")
        app.buttons["host.lock"].tap()
        await expect(app.buttons["host.lock"], "label == %@", "Locked")
        app.buttons["host.lock"].tap()
        await expect(app.buttons["host.lock"], "label == %@", "Lock")
        app.buttons["host.lobby"].tap()
        await expect(app.buttons["host.lobby"], "label == %@", "Lobby on")
        // Someone knocks: the host sees their callsign and lets them in.
        let knocker = try await Guest.start(server: server)
        try await knocker.knock(invite: code)
        let waiting = app.descendants(matching: .any).matching(identifier: "host.waiting").firstMatch
        XCTAssertTrue(waiting.waitForExistence(timeout: UIWait.sheet), "nobody shown waiting")
        XCTAssertTrue(waiting.label.contains(knocker.callsign) || app.staticTexts[knocker.callsign].exists)
        app.buttons["host.admit"].tap()
        try await knocker.admitted()
        // Switched live to a Walkie-Talkie channel: the room's kind says so.
        app.buttons["host.mode.walkie_talkie"].tap()
        app.buttons["host.close"].tap()
        await expect(app.staticTexts["room.kind"], "label BEGINSWITH %@", "Walkie-Talkie")
        await expect(app.staticTexts["room.count"], "label == %@", "2 of 50 here")
        knocker.close()
        app.buttons["room.leave"].tap()
    }
}
