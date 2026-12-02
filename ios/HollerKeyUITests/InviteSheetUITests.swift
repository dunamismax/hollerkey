import XCTest

/// The room's Invite Sheet and the console's channel dial (P4.3c): a channel locked with a
/// Room Secret shows its link with the secret and a QR code, leaves the secret out when
/// asked, makes a channel code through the server and saves itself to the dial; back on
/// the console the dial holds it as CH 1, and forgets it.
@MainActor
final class InviteSheetUITests: XCTestCase {
    override func setUp() {
        continueAfterFailure = false
    }

    func testTheInviteSheetSharesCodesAndSavesToTheDial() async throws {
        let server = ProcessInfo.processInfo.environment["HOLLERKEY_SERVER"] ?? "http://127.0.0.1:4386"
        let code = try await newChannel(on: server)
        var components = URLComponents()
        components.scheme = "hollerkey-test"
        components.host = "open"
        components.queryItems = [URLQueryItem(name: "invite", value: code), URLQueryItem(name: "server", value: server)]
        components.fragment = "k=AQIDBAUGBwgJCgsMDQ4PEA"
        let app = XCUIApplication()
        app.launchArguments += ["-resetDial"]
        app.launchEnvironment["HOLLERKEY_VOICE"] = "silent"
        app.launchToConsole()
        XCTAssertFalse(app.descendants(matching: .any)["console.dial"].exists, "an empty dial is shown")

        app.open(components.url!)
        XCTAssertTrue(app.staticTexts["room.name"].waitForExistence(timeout: UIWait.screen), "no room")
        let invite = app.buttons["room.invite"]
        app.tap(invite, until: app.descendants(matching: .any)["invite.sheet"])
        let link = app.staticTexts["invite.link"]
        XCTAssertTrue(link.label.hasSuffix("/r/\(code)#k=AQIDBAUGBwgJCgsMDQ4PEA"), "the link is \(link.label)")
        XCTAssertTrue(app.images["invite.qr"].exists, "no QR code")

        // The secret left out, and back.
        app.switches["invite.withSecret"].switches.firstMatch.tap()
        XCTAssertTrue(app.staticTexts["invite.link"].label.hasSuffix("/r/\(code)"), "the secret stayed")
        app.switches["invite.withSecret"].switches.firstMatch.tap()

        app.buttons["invite.makeSpoken"].tap()
        let spoken = app.staticTexts["invite.spoken"]
        XCTAssertTrue(spoken.waitForExistence(timeout: UIWait.sheet), "no channel code")
        XCTAssertNotNil(spoken.label.range(of: #"[0-9A-Z]{4}-[0-9A-Z]{4}"#, options: .regularExpression))

        app.buttons["invite.save"].tap()
        let said = app.staticTexts["invite.said"]
        XCTAssertTrue(said.waitForExistence(timeout: UIWait.sheet))
        XCTAssertEqual(said.label, "Saved as CH 1.")
        app.buttons["invite.done"].tap()

        // Back on the console the dial holds it (below the console keys on phones, inside a LazyVGrid).
        app.buttons["room.leave"].tap()
        XCTAssertTrue(
            app.descendants(matching: .any)["console.ready"].firstMatch.waitForExistence(timeout: UIWait.screen),
            "console did not reappear after leaving room")
        let preset = app.buttons["dial.preset"]
        for _ in 0..<5 where !preset.exists { app.swipeUp() }
        XCTAssertTrue(preset.waitForExistence(timeout: UIWait.sheet), "the dial does not hold it")
        XCTAssertTrue(preset.label.hasPrefix("CH 1, Channel "), "the preset says \(preset.label)")
        // Forgotten, and the dial is gone with its last channel.
        let edit = app.buttons["dial.edit"]
        for _ in 0..<3 where !edit.isHittable { app.swipeUp() }
        edit.tap()
        let forget = app.buttons["dial.forget"]
        for _ in 0..<3 where !forget.exists || !forget.isHittable { app.swipeUp() }
        forget.tap()
        XCTAssertTrue(preset.waitForNonExistence(timeout: UIWait.sheet), "the preset stayed")
        XCTAssertFalse(app.descendants(matching: .any)["console.dial"].exists, "an empty dial is shown")
    }

    /// A Walkie-Talkie channel made by a guest of the test's own, and its invite code.
    func newChannel(on server: String) async throws -> String {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = 60
        let session = URLSession(configuration: configuration)
        var start = URLRequest(url: URL(string: server + "/api/session")!)
        start.httpMethod = "POST"
        let (_, made) = try await session.data(for: start)
        let cookie = try XCTUnwrap((made as? HTTPURLResponse)?.value(forHTTPHeaderField: "Set-Cookie"))
            .components(separatedBy: ";")[0]
        var room = URLRequest(url: URL(string: server + "/api/rooms")!)
        room.httpMethod = "POST"
        room.setValue("application/json", forHTTPHeaderField: "Content-Type")
        room.setValue(cookie, forHTTPHeaderField: "Cookie")
        room.httpBody = Data(#"{"mode":"walkie_talkie","persistent":false}"#.utf8)
        let (body, _) = try await session.data(for: room)
        let answer = try XCTUnwrap(try JSONSerialization.jsonObject(with: body) as? [String: Any])
        return try XCTUnwrap((answer["invite"] as? [String: Any])?["code"] as? String)
    }

    func testSettingsHoldTheTalkKeyBeepsAndServers() {
        let app = XCUIApplication()
        app.launchToConsole()
        app.tap(app.buttons["console.settings"], until: app.descendants(matching: .any)["settings.ready"])
        XCTAssertTrue(app.descendants(matching: .any)["settings.talkMode"].exists)
        XCTAssertTrue(app.switches["settings.earcons"].exists)
        let servers = app.descendants(matching: .any).matching(identifier: "settings.server")
        XCTAssertGreaterThanOrEqual(servers.count, 2, "hollerkey.com and the local server")
        XCTAssertTrue(app.staticTexts["The console is on it"].exists)
    }
}
