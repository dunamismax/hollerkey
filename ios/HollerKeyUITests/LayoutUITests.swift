import XCTest

/// The Walkie-Talkie screen on every screen (P4.3a, after RiverMind Poker's `210c120`):
/// upright and held sideways, on an iPhone and an iPad, and on an iPad in the windows Split
/// View and Stage Manager give it. In a channel of two on the debug build's silent voice,
/// the talk key, every control, the lamps, the status line and the member strip are on the
/// screen, no control overlaps another or the key, every control is at least 44 points
/// square, and the key and the controls stay where they are when someone joins and when
/// someone keys up (AGENTS.md section 8: thumb-safe). `ios/test.sh app` runs it on its
/// iPhone; `HOLLERKEY_SIMULATOR="HollerKey iPad"` with an iPad's `HOLLERKEY_DEVICE_TYPE`
/// runs it on an iPad (docs/ios.md). Each run keeps a screenshot of every layout.
@MainActor
final class LayoutUITests: XCTestCase {
    override func setUp() async throws {
        continueAfterFailure = true
    }

    override func tearDown() async throws {
        XCUIDevice.shared.orientation = .portrait
    }

    var server: String {
        ProcessInfo.processInfo.environment["HOLLERKEY_SERVER"] ?? "http://127.0.0.1:4386"
    }

    private func element(_ app: XCUIApplication, _ id: String) -> XCUIElement {
        app.descendants(matching: .any)[id].firstMatch
    }

    func testAChannelFitsUpright() async throws {
        try await check(.portrait, name: "upright")
    }

    func testAChannelFitsSideways() async throws {
        try await check(.landscapeLeft, name: "sideways")
    }

    /// Split View and Stage Manager give the app a window of its own size: half and a third
    /// of a 13-inch iPad held sideways, and Stage Manager windows from large to the smallest.
    /// A debug build takes the window's size from `HOLLERKEY_WINDOW`. On an iPad only.
    func testAChannelFitsInWindows() async throws {
        guard UIDevice.current.userInterfaceIdiom == .pad else { throw XCTSkip("windows are an iPad's") }
        let windows = [(683, 1000), (440, 1000), (1000, 720), (760, 560), (600, 480)]
        for (width, height) in windows {
            try await check(
                .landscapeLeft, name: "window-\(width)x\(height)", window: CGSize(width: width, height: height))
        }
    }

    private func check(_ orientation: UIDeviceOrientation, name: String, window: CGSize? = nil) async throws {
        let other = try await Guest.start(server: server)
        let code = try await other.makeChannel()
        try await other.join(invite: code)
        defer { other.close() }

        XCUIDevice.shared.orientation = orientation
        let app = XCUIApplication()
        app.launchEnvironment["HOLLERKEY_SERVER"] = server
        app.launchEnvironment["HOLLERKEY_VOICE"] = "silent"
        if let window { app.launchEnvironment["HOLLERKEY_WINDOW"] = "\(Int(window.width))x\(Int(window.height))" }
        app.launchToConsole()
        keep(app, "console-\(name)")
        app.open(InviteLinks.link(code, server: server))
        let count = app.staticTexts["room.count"]
        XCTAssertTrue(count.waitForExistence(timeout: UIWait.screen), "\(name): no room screen")
        await expect(count, "label == %@", "2 of 50 here")
        app.buttons["voice.join"].tap()
        let talk = element(app, "talk.key")
        await expect(talk, "label == %@", "Talk key: Key, Hold to talk", timeout: UIWait.screen)
        XCUIDevice.shared.orientation = orientation
        settle(talk)

        let screen = window == nil ? app.windows.firstMatch.frame : element(app, "debug.window").frame
        print("LAYOUT \(name) screen \(screen) key \(talk.frame)")
        let controls = [
            "voice.deafen", "voice.listening", "voice.earcons", "room.hand", "room.invite", "voice.talkMode", "voice.code",
            "room.copy", "voice.leave", "room.leave",
        ]
        var placed: [(String, CGRect)] = []
        for id in controls {
            let control = element(app, id)
            XCTAssertTrue(control.exists, "\(name): \(id) is missing")
            placed.append((id, control.frame))
            print("LAYOUT \(name) \(id) \(control.frame)")
        }
        let key = talk.frame
        var shown = placed + [("talk.key", key)]
        for id in ["room.name", "room.callout", "room.count", "lamp.tx", "lamp.rx", "lamp.standby", "lamp.busy", "talk.timer"] {
            let part = element(app, id)
            XCTAssertTrue(part.exists, "\(name): \(id) is missing")
            shown.append((id, part.frame))
        }
        // The strip scrolls sideways: it and its first chip are on the screen, the rest may
        // be past its edge.
        let chips = app.descendants(matching: .any).matching(identifier: "room.member")
        XCTAssertEqual(chips.count, 2, "\(name): the strip does not hold both")
        shown.append(("the strip", element(app, "room.members").frame))
        shown.append(("chip 0", chips.element(boundBy: 0).frame))

        for (id, frame) in shown {
            XCTAssertTrue(screen.contains(frame), "\(name): \(id) at \(frame) is off the screen \(screen)")
        }
        for (index, (id, frame)) in placed.enumerated() {
            XCTAssertGreaterThanOrEqual(frame.width, 44, "\(name): \(id) is \(frame.width) wide")
            XCTAssertGreaterThanOrEqual(frame.height, 44, "\(name): \(id) is \(frame.height) high")
            XCTAssertFalse(frame.intersects(key), "\(name): \(id) at \(frame) is over the key at \(key)")
            for (other, rect) in placed[(index + 1)...] {
                XCTAssertFalse(frame.intersects(rect), "\(name): \(id) at \(frame) overlaps \(other) at \(rect)")
            }
        }
        if let hold = ProcessInfo.processInfo.environment["HOLLERKEY_LAYOUT_HOLD"].flatMap(UInt32.init) {
            // `TEST_RUNNER_HOLLERKEY_LAYOUT_HOLD=n` holds the screen n seconds for a look
            // from outside (`xcrun simctl io <device> screenshot`): XCTest's own capture of
            // a sideways iPad can come back cropped.
            print("LAYOUT \(name) holding")
            sleep(hold)
        }
        keep(app, "channel-\(name)")

        // Someone joins, then keys up: the key and every control stay where they were.
        let third = try await Guest.start(server: server)
        try await third.join(invite: code)
        defer { third.close() }
        await expect(count, "label == %@", "3 of 50 here")
        try await other.claim()
        await expect(element(app, "lamp.rx"), "value == %@", "On")
        settle(talk)
        XCTAssertEqual(talk.frame, key, "\(name): the key moved when someone joined and keyed up")
        for (id, frame) in placed {
            XCTAssertEqual(element(app, id).frame, frame, "\(name): \(id) moved when someone joined and keyed up")
        }
        keep(app, "channel-busy-\(name)")
        try await other.release()
        app.buttons["room.leave"].tap()
        XCTAssertTrue(element(app, "console.ready").waitForExistence(timeout: UIWait.screen))
    }

    /// Waits while `element` still moves (a rotation, a sheet going), at most three seconds.
    private func settle(_ element: XCUIElement) {
        var last = CGRect.null
        for _ in 0..<20 where element.frame != last {
            last = element.frame
            usleep(150_000)
        }
    }

    private func expect(_ element: XCUIElement, _ format: String, _ value: String, timeout: TimeInterval = UIWait.sheet) async {
        let met = expectation(for: NSPredicate(format: format, value), evaluatedWith: element)
        await fulfillment(of: [met], timeout: timeout)
    }

    private func keep(_ app: XCUIApplication, _ name: String) {
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }
}
