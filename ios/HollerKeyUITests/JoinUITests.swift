import XCTest

/// Joining from the console (P4.2b): a channel code typed on the console opens its room on
/// the console's server, text that is no code is refused in the page's words, and the QR
/// scanner hands what it read to the same path as a tapped link. The Simulator has no
/// camera, so the scan comes through the debug build's `HOLLERKEY_SCAN=<text>`, read as the
/// camera would read it; a link to the local server is the debug scheme's, as the Simulator
/// cannot open an `https://` link to this Mac.
@MainActor
final class JoinUITests: XCTestCase {
    override func setUp() {
        continueAfterFailure = false
    }

    var server: String {
        ProcessInfo.processInfo.environment["HOLLERKEY_SERVER"] ?? "http://127.0.0.1:4386"
    }

    /// A Walkie-Talkie channel made on the local server by a guest of the test's own: its code.
    func newChannel() async throws -> String {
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

    func testATypedCodeJoinsAndOtherTextIsRefused() async throws {
        let code = try await newChannel()
        let app = XCUIApplication()
        app.launchToConsole()
        let field = app.textFields["console.code"]
        XCTAssertTrue(field.waitForExistence(timeout: UIWait.sheet))
        XCTAssertFalse(app.buttons["console.join"].isEnabled, "Join with nothing typed")

        field.tap()
        field.typeText("hello there")
        app.buttons["console.join"].tap()
        let refused = app.staticTexts["console.code.failure"]
        XCTAssertTrue(refused.waitForExistence(timeout: UIWait.sheet), "nothing said of the text")
        XCTAssertTrue(refused.label.hasPrefix("That is not a channel code or a link."), "said \(refused.label)")
        XCTAssertTrue(app.descendants(matching: .any)["console.ready"].exists)

        field.tap()
        field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: "hello there".count))
        field.typeText(code + "\n")
        let name = app.staticTexts["room.name"]
        XCTAssertTrue(name.waitForExistence(timeout: UIWait.screen), "the typed code opened no room")
        XCTAssertTrue(name.label.hasPrefix("Channel "), "the room is named \(name.label)")
        XCTAssertEqual(app.staticTexts["room.count"].label, "1 of 50 here")
        app.buttons["room.leave"].tap()
        XCTAssertTrue(app.descendants(matching: .any)["console.ready"].waitForExistence(timeout: UIWait.screen))
    }

    func testAScannedInviteOpensItsRoom() async throws {
        let code = try await newChannel()
        var link = URLComponents()
        link.scheme = "hollerkey-test"
        link.host = "open"
        link.queryItems = [URLQueryItem(name: "invite", value: code), URLQueryItem(name: "server", value: server)]
        let app = XCUIApplication()
        app.launchEnvironment["HOLLERKEY_SCAN"] = link.url!.absoluteString
        app.launchToConsole()
        app.tap(app.buttons["console.scan"], until: app.staticTexts["room.name"])
        XCTAssertTrue(app.staticTexts["room.name"].label.hasPrefix("Channel "))
        app.buttons["room.leave"].tap()
    }

    func testAQRCodeThatIsNoInviteIsSaidSo() {
        let app = XCUIApplication()
        app.launchEnvironment["HOLLERKEY_SCAN"] = "WIFI:S:home;T:WPA;P:secret;;"
        app.launchToConsole()
        app.tap(app.buttons["console.scan"], until: app.descendants(matching: .any)["scan.sheet"])
        let notice = app.staticTexts["scan.notice"]
        XCTAssertTrue(notice.waitForExistence(timeout: UIWait.sheet))
        XCTAssertEqual(notice.label, "That QR code is not a HollerKey invite.")
        app.buttons["scan.cancel"].tap()
        XCTAssertTrue(app.descendants(matching: .any)["scan.sheet"].waitForNonExistence(timeout: UIWait.sheet))
        XCTAssertTrue(app.descendants(matching: .any)["console.ready"].exists)
    }
}
