import XCTest

/// The Walkie-Talkie screen (P4.3a) against the local server, on the debug build's silent
/// voice (`HOLLERKEY_VOICE=silent`, which joins and sends nothing until the native engine):
/// a channel made from the console, the key latched on a floor the server grants, then a
/// second guest of the test's own on the air, the app hearing them and refused the floor.
@MainActor
final class WalkieTalkieUITests: XCTestCase {
    override func setUp() {
        continueAfterFailure = false
    }

    var server: String {
        ProcessInfo.processInfo.environment["HOLLERKEY_SERVER"] ?? "http://127.0.0.1:4386"
    }

    func launch() -> XCUIApplication {
        let app = XCUIApplication()
        app.launchEnvironment["HOLLERKEY_SERVER"] = server
        app.launchEnvironment["HOLLERKEY_VOICE"] = "silent"
        return app
    }

    func lamp(_ app: XCUIApplication, _ id: String) -> XCUIElement {
        app.descendants(matching: .any)[id]
    }

    func expect(_ element: XCUIElement, _ format: String, _ value: String, timeout: TimeInterval = UIWait.sheet) {
        let predicate = NSPredicate(format: format, value)
        let met = expectation(for: predicate, evaluatedWith: element)
        wait(for: [met], timeout: timeout)
    }

    func testAChannelFromTheConsoleKeysUpOnAGrantedFloor() {
        let app = launch()
        app.launchToConsole()
        let key = app.buttons["console.walkie_talkie"]
        XCTAssertTrue(key.waitForExistence(timeout: UIWait.screen))
        expect(key, "isEnabled == true", "", timeout: UIWait.screen)
        key.tap()
        let callout = app.staticTexts["room.callout"]
        XCTAssertTrue(callout.waitForExistence(timeout: UIWait.screen), "no room screen")
        XCTAssertEqual(callout.label, "Channel clear.")
        XCTAssertEqual(app.staticTexts["room.count"].label, "1 of 50 here")
        let talk = app.descendants(matching: .any)["talk.key"]
        XCTAssertTrue(talk.label.hasPrefix("Talk key: Join"))

        app.buttons["voice.join"].tap()
        expect(talk, "label == %@", "Talk key: Key, Hold to talk", timeout: UIWait.screen)
        XCTAssertEqual(lamp(app, "lamp.standby").value as? String, "On")
        // A slide up the key latches it: the server grants the floor and the key keys up.
        let above = talk.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
            .withOffset(CGVector(dx: 0, dy: -120))
        talk.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
            .press(forDuration: 0.4, thenDragTo: above)
        expect(talk, "label == %@", "Talk key: TX, Latched · tap")
        XCTAssertEqual(callout.label, "You are on the air.")
        XCTAssertEqual(lamp(app, "lamp.tx").value as? String, "On")
        XCTAssertTrue(app.staticTexts["talk.timer"].label.hasSuffix("seconds left"))
        // A tap lets go.
        talk.tap()
        expect(talk, "label == %@", "Talk key: Key, Hold to talk")
        XCTAssertEqual(lamp(app, "lamp.tx").value as? String, "Off")
        app.buttons["room.leave"].tap()
        XCTAssertTrue(app.descendants(matching: .any)["console.ready"].waitForExistence(timeout: UIWait.screen))
    }

    func testSomeoneElseOnTheAirLightsRXAndTheKeyIsBusy() async throws {
        let other = try await Guest.start(server: server)
        let code = try await other.makeChannel()
        try await other.join(invite: code)

        let app = launch()
        app.launchToConsole()
        app.open(InviteLinks.link(code, server: server))
        let callout = app.staticTexts["room.callout"]
        XCTAssertTrue(callout.waitForExistence(timeout: UIWait.screen), "no room screen")
        expect(app.staticTexts["room.count"], "label == %@", "2 of 50 here")
        app.buttons["voice.join"].tap()
        let talk = app.descendants(matching: .any)["talk.key"]
        expect(talk, "label == %@", "Talk key: Key, Hold to talk", timeout: UIWait.screen)

        try await other.claim()
        expect(lamp(app, "lamp.rx"), "value == %@", "On")
        XCTAssertEqual(callout.label, "\(other.callsign) is on the air.")
        XCTAssertTrue(app.staticTexts["talk.timer"].label.hasSuffix("seconds left"))
        // The app's latch asks for the floor and is refused: busy, until it lets go.
        let above = talk.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
            .withOffset(CGVector(dx: 0, dy: -120))
        talk.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
            .press(forDuration: 0.4, thenDragTo: above)
        expect(talk, "label == %@", "Talk key: Busy, In use")
        XCTAssertEqual(callout.label, "Busy: \(other.callsign) has the floor.")
        XCTAssertEqual(lamp(app, "lamp.busy").value as? String, "On")
        talk.tap()

        try await other.release()
        expect(lamp(app, "lamp.rx"), "value == %@", "Off")
        XCTAssertEqual(callout.label, "Channel clear.")
        other.close()
        app.buttons["room.leave"].tap()
    }
}

/// A guest of the test's own on the local server: a session, a channel, and a room socket
/// that claims and releases the floor.
///
/// The socket always has a read pending, as the app's own `RoomConnection` does, and what it
/// reads waits in an inbox for `waitFor`. A guest that read only inside `waitFor` left the
/// room about 37 s after joining on CI's runner (run 46562410446's recording: the app was
/// promoted host and the chip a test was about to tap had gone).
final class Guest: @unchecked Sendable {
    let server: String
    let session: URLSession
    let cookie: String
    let callsign: String
    private var socket: URLSessionWebSocketTask?
    private var room: String?
    private let lock = NSLock()
    private var inbox: [String] = []
    private var reader: Task<Void, Never>?

    private init(server: String, session: URLSession, cookie: String, callsign: String) {
        self.server = server
        self.session = session
        self.cookie = cookie
        self.callsign = callsign
    }

    static func start(server: String) async throws -> Guest {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = 60
        configuration.httpShouldSetCookies = false
        let session = URLSession(configuration: configuration)
        var start = URLRequest(url: URL(string: server + "/api/session")!)
        start.httpMethod = "POST"
        let (body, made) = try await session.data(for: start)
        let cookie = try XCTUnwrap((made as? HTTPURLResponse)?.value(forHTTPHeaderField: "Set-Cookie"))
            .components(separatedBy: ";")[0]
        let answer = try XCTUnwrap(try JSONSerialization.jsonObject(with: body) as? [String: Any])
        return Guest(
            server: server, session: session, cookie: cookie, callsign: try XCTUnwrap(answer["callsign"] as? String))
    }

    func makeChannel(mode: String = "walkie_talkie") async throws -> String {
        var request = URLRequest(url: URL(string: server + "/api/rooms")!)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(cookie, forHTTPHeaderField: "Cookie")
        request.httpBody = Data(#"{"mode":"\#(mode)","persistent":false}"#.utf8)
        let (body, _) = try await session.data(for: request)
        let answer = try XCTUnwrap(try JSONSerialization.jsonObject(with: body) as? [String: Any])
        return try XCTUnwrap((answer["invite"] as? [String: Any])?["code"] as? String)
    }

    /// Joins through the invite on a room socket, and waits for the room.
    func join(invite: String) async throws {
        var request = URLRequest(url: URL(string: server.replacingOccurrences(of: "http", with: "ws") + "/ws")!)
        request.setValue(cookie, forHTTPHeaderField: "Cookie")
        let socket = session.webSocketTask(with: request)
        socket.resume()
        self.socket = socket
        reader = Task.detached { [weak self] in
            while !Task.isCancelled {
                guard let message = try? await socket.receive() else { return }
                if case let .string(text) = message { self?.lock.withLock { self?.inbox.append(text) } }
            }
        }
        try await send(["type": "hello", "protocol": 1])
        try await send(["type": "join", "room": NSNull(), "invite": invite])
        room = try await waitFor("room")["room"].flatMap { ($0 as? [String: Any])?["id"] as? String }
        XCTAssertNotNil(room)
    }

    /// Knocks through the invite of a room whose lobby is on, and waits to be told to wait.
    func knock(invite: String) async throws {
        var request = URLRequest(url: URL(string: server.replacingOccurrences(of: "http", with: "ws") + "/ws")!)
        request.setValue(cookie, forHTTPHeaderField: "Cookie")
        let socket = session.webSocketTask(with: request)
        socket.resume()
        self.socket = socket
        reader = Task.detached { [weak self] in
            while !Task.isCancelled {
                guard let message = try? await socket.receive() else { return }
                if case let .string(text) = message { self?.lock.withLock { self?.inbox.append(text) } }
            }
        }
        try await send(["type": "hello", "protocol": 1])
        try await send(["type": "join", "room": NSNull(), "invite": invite])
        _ = try await waitFor("waiting")
    }

    /// Waits until the host lets this knock in: the room arrives.
    func admitted() async throws {
        room = try await waitFor("room")["room"].flatMap { ($0 as? [String: Any])?["id"] as? String }
    }

    func raiseHand() async throws {
        try await send(["type": "hand.raise", "room": try XCTUnwrap(room)])
    }

    /// Leaves the room, as Leave does: the host passes to whoever has been in longest.
    func leave() async throws {
        try await send(["type": "leave", "room": try XCTUnwrap(room)])
        _ = try await waitFor("left")
    }

    func claim() async throws {
        try await send(["type": "floor.claim", "room": try XCTUnwrap(room)])
        _ = try await waitFor("floor.granted")
    }

    func release() async throws {
        try await send(["type": "floor.release", "room": try XCTUnwrap(room)])
    }

    func close() {
        reader?.cancel()
        socket?.cancel(with: .goingAway, reason: nil)
    }

    private func send(_ message: [String: Any]) async throws {
        let text = String(decoding: try JSONSerialization.data(withJSONObject: message), as: UTF8.self)
        try await XCTUnwrap(socket).send(.string(text))
    }

    /// Takes messages from the inbox until one of `type`, for at most 30 s.
    private func waitFor(_ type: String) async throws -> [String: Any] {
        let end = Date().addingTimeInterval(UIWait.sheet)
        while Date() < end {
            let next = lock.withLock { inbox.isEmpty ? nil : inbox.removeFirst() }
            guard let text = next else {
                try await Task.sleep(for: .milliseconds(50))
                continue
            }
            guard let message = try JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any] else { continue }
            if message["type"] as? String == type { return message }
        }
        throw URLError(.timedOut)
    }
}

/// The debug build's invite link for a code on a server.
enum InviteLinks {
    static func link(_ code: String, server: String) -> URL {
        var components = URLComponents()
        components.scheme = "hollerkey-test"
        components.host = "open"
        components.queryItems = [URLQueryItem(name: "invite", value: code), URLQueryItem(name: "server", value: server)]
        return components.url!
    }
}
