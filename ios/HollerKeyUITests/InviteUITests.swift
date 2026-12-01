import XCTest

/// Invite links (P4.2): a link opens its room through the app's own connection to the local
/// server; a second link while in a room is offered over it and never followed by itself;
/// a server the app has not used is asked about first. The Simulator cannot resolve a
/// universal link to a server on this Mac, so the links come through the debug build's
/// `hollerkey-test://open?invite=…&server=…`, which goes through the same `onOpenURL`.
/// A link that launches the app is `open(_:)`, which relaunches it; a link handed to the
/// app while it runs is `hand(_:)`, through the system.
@MainActor
final class InviteUITests: XCTestCase {
    override func setUp() {
        continueAfterFailure = false
    }

    /// The local server `ios/test.sh` started (`HOLLERKEY_SERVER`).
    var server: String {
        ProcessInfo.processInfo.environment["HOLLERKEY_SERVER"] ?? "http://127.0.0.1:4386"
    }

    /// A Walkie-Talkie channel made on the local server by a guest of the test's own, and
    /// its invite code.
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

    func link(_ code: String, server: String? = nil) -> URL {
        var components = URLComponents()
        components.scheme = "hollerkey-test"
        components.host = "open"
        components.queryItems = [
            URLQueryItem(name: "invite", value: code), URLQueryItem(name: "server", value: server ?? self.server),
        ]
        return components.url!
    }

    func testALinkOpensItsRoomAndASecondIsOffered() async throws {
        let first = try await newChannel()
        let second = try await newChannel()
        let app = XCUIApplication()
        app.launchEnvironment["HOLLERKEY_SERVER"] = server
        app.launchToConsole()

        app.open(link(first))
        let name = app.staticTexts["room.name"]
        XCTAssertTrue(name.waitForExistence(timeout: UIWait.screen), "the room did not open")
        XCTAssertTrue(name.label.hasPrefix("Channel "), "the room is named \(name.label)")
        XCTAssertTrue(app.staticTexts["room.count"].waitForExistence(timeout: UIWait.sheet))
        // The test's guest made it and is not in it: the app's guest is its one person.
        XCTAssertEqual(app.staticTexts["room.count"].label, "1 person here")

        app.hand(link(second))
        let card = app.descendants(matching: .any)["invite.card"]
        XCTAssertTrue(card.waitForExistence(timeout: UIWait.sheet), "no Invite Card")
        XCTAssertEqual(app.staticTexts["room.name"].label, name.label, "the room changed before a choice")
        app.buttons["invite.stay"].tap()
        XCTAssertTrue(card.waitForNonExistence(timeout: UIWait.sheet))

        app.hand(link(second))
        XCTAssertTrue(card.waitForExistence(timeout: UIWait.sheet))
        let before = name.label
        app.buttons["invite.join"].tap()
        XCTAssertTrue(
            app.staticTexts.matching(NSPredicate(format: "identifier == 'room.name' AND label != %@", before))
                .firstMatch.waitForExistence(timeout: UIWait.screen),
            "the second room did not open")

        app.buttons["room.leave"].tap()
        XCTAssertTrue(app.descendants(matching: .any)["console.ready"].waitForExistence(timeout: UIWait.screen))
    }

    func testAServerNotUsedBeforeIsAskedAboutFirst() async throws {
        let code = try await newChannel()
        let app = XCUIApplication()
        app.launchArguments = ["-resetServers"]
        app.launchToConsole()
        // The same server by another name (localhost for 127.0.0.1) is a server not used before.
        let other = server.replacingOccurrences(of: "127.0.0.1", with: "localhost")
        app.open(link(code, server: other))
        let prompt = app.descendants(matching: .any)["server.prompt"]
        XCTAssertTrue(prompt.waitForExistence(timeout: UIWait.sheet), "no prompt for a new server")
        XCTAssertTrue(app.staticTexts["server.name"].label.contains("localhost"))
        app.buttons["server.cancel"].tap()
        XCTAssertTrue(prompt.waitForNonExistence(timeout: UIWait.sheet))
        XCTAssertTrue(app.descendants(matching: .any)["console.ready"].exists, "it went somewhere without a yes")

        app.hand(link(code, server: other))
        XCTAssertTrue(prompt.waitForExistence(timeout: UIWait.sheet))
        app.buttons["server.connect"].tap()
        XCTAssertTrue(app.staticTexts["room.name"].waitForExistence(timeout: UIWait.screen), "no room after a yes")
        app.buttons["room.leave"].tap()
    }
}
