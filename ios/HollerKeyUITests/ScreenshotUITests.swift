import XCTest

/// Captures App Store master screenshots (`P7.1`, `D-20`) against a fresh local site and
/// standalone voice SFU, run exclusively by `ios/screenshots.sh` (skips during normal
/// `ios/test.sh app` runs unless `HOLLERKEY_SCREENSHOTS_IPC` is set).
///
/// Each scene signals `ios/screenshots.sh` over `HOLLERKEY_SCREENSHOTS_IPC` so the host
/// captures exact unrotated pixels with `xcrun simctl io <udid> screenshot` (including the
/// overridden `9:41` status bar and iPad landscape wide layout).
///
/// Captures:
/// - `01-console.png`: Home Console with compact callsign bar and saved Channel Dial nicknames
/// - `02-walkie-talkie.png`: `#k=`-locked Walkie-Talkie PTT latched on the air with live VU meter
/// - `03-group-call.png`: Group Call live Speaker Stage with 4 participants & active speaker glow
/// - `04-safety-code.png`: Unified Encrypted · Signal sheet (4-word BIP-39 code + live telemetry)
/// - `05-invite-qr.png`: Invite & QR sheet (`https://hollerkey.com/r/…#k=…` + spoken code)
/// - `06-ipad-split.png` (iPad only): wide side-by-side two-column iPad room layout
@MainActor
final class ScreenshotUITests: XCTestCase {
    override func setUp() async throws {
        continueAfterFailure = false
    }

    override func tearDown() async throws {
        XCUIDevice.shared.orientation = .portrait
    }

    private var ipcDir: String? {
        ProcessInfo.processInfo.environment["HOLLERKEY_SCREENSHOTS_IPC"]
    }

    private var server: String {
        ProcessInfo.processInfo.environment["HOLLERKEY_SERVER"] ?? "http://127.0.0.1:4388"
    }

    func testCaptureAppStoreScreenshots() async throws {
        guard let ipc = ipcDir, !ipc.isEmpty else {
            throw XCTSkip("run by ios/screenshots.sh")
        }

        XCUIDevice.shared.orientation = .portrait

        // Prepare realistic peers on the local server.
        let amber = try await Guest.start(server: server)
        try await amber.rename("Amber Ridge 14")
        let cobalt = try await Guest.start(server: server)
        try await cobalt.rename("Cobalt Hawk 88")
        let echo = try await Guest.start(server: server)
        try await echo.rename("Echo Birch 21")
        defer {
            amber.close()
            cobalt.close()
            echo.close()
        }

        // Create a #k=-locked Walkie-Talkie channel and a Group Call.
        let walkieCode = try await amber.makeChannel(mode: "walkie_talkie")
        try await amber.join(invite: walkieCode)
        try await cobalt.join(invite: walkieCode)

        let callCode = try await echo.makeChannel(mode: "call")
        try await echo.join(invite: callCode)

        // Two extra peers for the Group Call Speaker Stage (4 total including the app).
        let callPeerA = try await Guest.start(server: server)
        try await callPeerA.rename("Amber Ridge 14")
        try await callPeerA.join(invite: callCode)
        let callPeerB = try await Guest.start(server: server)
        try await callPeerB.rename("Cobalt Hawk 88")
        try await callPeerB.join(invite: callCode)
        defer {
            callPeerA.close()
            callPeerB.close()
        }

        // Canonical 32-byte base64url Room Secret for the #k= Walkie-Talkie showcase (local test only).
        let secret = "k7Qm4tZx9pLw2vNr8cYh5bJf3dKs6gMn1xPq0rTv2wA"
        let walkieURL = makeLink(code: walkieCode, secret: secret)
        let callURL = makeLink(code: callCode, secret: nil)

        // Launch 1: wipe any leftover Simulator Keychain dial, set a clean callsign, save two
        // Channel Dial presets with friendly local nicknames, then return to Console for 01-console.png.
        let app = makeApp()
        app.launchArguments = ["-resetDial", "-resetServers"]
        app.launchToConsole()
        // Keep the freshly saved dial presets across subsequent `app.open(...)` launches.
        app.launchArguments = []

        renameSelf(app, to: "Sierra Pine 42")

        // Save Walkie-Talkie channel to CH 1 as "Trail Crew".
        app.open(walkieURL)
        waitForRoom(app, expectedCount: "3 of 50 here")
        saveRoomToDial(app, nickname: "Trail Crew")
        leaveRoom(app)

        // Save Group Call to CH 2 as "Family Check-In".
        app.open(callURL)
        waitForRoom(app, expectedCount: "4 of 50 here")
        saveRoomToDial(app, nickname: "Family Check-In")
        leaveRoom(app)

        // Wait for Channel Dial to render on Console, then capture `01-console.png`.
        XCTAssertTrue(element(app, "console.dial").waitForExistence(timeout: UIWait.screen), "dial did not appear")
        settle(element(app, "console.walkie_talkie"))
        capture("01-console.png", ipc: ipc)

        // Scene 2: Walkie-Talkie PTT latched on the air with real E2EE voice, VU meter, and timer.
        app.open(walkieURL)
        waitForRoom(app, expectedCount: "3 of 50 here")
        joinVoice(app)

        let talk = element(app, "talk.key")
        let above = talk.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
            .withOffset(CGVector(dx: 0, dy: -120))
        talk.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
            .press(forDuration: 0.4, thenDragTo: above)
        await expect(talk, "label == %@", "Talk key: TX, Latched · tap")
        // Give the 523 Hz pulsed tone a moment to light the VU level meter.
        try await Task.sleep(for: .milliseconds(500))
        capture("02-walkie-talkie.png", ipc: ipc)

        // Scene 6 (iPad only): wide side-by-side two-column iPad room layout in landscape.
        if UIDevice.current.userInterfaceIdiom == .pad {
            XCUIDevice.shared.orientation = .landscapeLeft
            let end = Date().addingTimeInterval(UIWait.sheet)
            while Date() < end {
                let frame = app.windows.firstMatch.frame
                if frame.width > frame.height { break }
                usleep(200_000)
            }
            settle(talk)
            try await Task.sleep(for: .milliseconds(600))
            capture("06-ipad-split.png", ipc: ipc)
            XCUIDevice.shared.orientation = .portrait
            let backEnd = Date().addingTimeInterval(UIWait.sheet)
            while Date() < backEnd {
                let frame = app.windows.firstMatch.frame
                if frame.height > frame.width { break }
                usleep(200_000)
            }
            settle(talk)
            try await Task.sleep(for: .milliseconds(400))
        }

        // Scene 4: Unified Encrypted · Signal sheet (4-word BIP-39 code + live telemetry).
        let codePill = app.buttons["voice.code"]
        XCTAssertTrue(codePill.waitForExistence(timeout: UIWait.screen))
        codePill.tap()
        let codeWords = element(app, "voice.codeWords")
        XCTAssertTrue(codeWords.waitForExistence(timeout: UIWait.sheet), "safety code words missing")
        XCTAssertTrue(element(app, "telemetry").waitForExistence(timeout: UIWait.sheet), "telemetry missing")
        settle(codeWords)
        try await Task.sleep(for: .milliseconds(300))
        capture("04-safety-code.png", ipc: ipc)

        app.buttons["voice.codeDone"].tap()
        XCTAssertTrue(talk.waitForExistence(timeout: UIWait.sheet))
        // Unlatch before opening Invite sheet.
        talk.tap()
        await expect(talk, "label == %@", "Talk key: Key, Hold to talk")

        // Scene 5: Invite & QR sheet with #k= Room Secret and spoken channel code.
        app.buttons["room.invite"].tap()
        let inviteSheet = element(app, "invite.sheet")
        XCTAssertTrue(inviteSheet.waitForExistence(timeout: UIWait.sheet), "invite sheet missing")
        let makeSpoken = app.buttons["invite.makeSpoken"]
        XCTAssertTrue(makeSpoken.waitForExistence(timeout: UIWait.sheet))
        makeSpoken.tap()
        let spoken = element(app, "invite.spoken")
        XCTAssertTrue(spoken.waitForExistence(timeout: UIWait.sheet), "spoken code did not appear")
        settle(spoken)
        try await Task.sleep(for: .milliseconds(300))
        capture("05-invite-qr.png", ipc: ipc)

        app.buttons["invite.done"].tap()
        leaveRoom(app)

        // Scene 3: Group Call live Speaker Stage with 4 participants and active speaking glow.
        app.open(callURL)
        waitForRoom(app, expectedCount: "4 of 50 here")
        joinVoice(app)
        let stage = element(app, "room.stage")
        XCTAssertTrue(stage.waitForExistence(timeout: UIWait.screen), "speaker stage missing")
        // Wait for the 523 Hz pulsed tone to light our active speaker ring and VU meter.
        try await Task.sleep(for: .milliseconds(800))
        capture("03-group-call.png", ipc: ipc)

        leaveRoom(app)
    }

    // MARK: - Helpers

    private func makeApp() -> XCUIApplication {
        let app = XCUIApplication()
        app.launchEnvironment["HOLLERKEY_SERVER"] = server
        app.launchEnvironment["HOLLERKEY_DISPLAY_ORIGIN"] = "https://hollerkey.com"
        app.launchEnvironment["HOLLERKEY_VOICE_TONE"] = "523"
        return app
    }

    private func makeLink(code: String, secret: String?) -> URL {
        var components = URLComponents()
        components.scheme = "hollerkey-test"
        components.host = "open"
        components.queryItems = [
            URLQueryItem(name: "invite", value: code),
            URLQueryItem(name: "server", value: server),
        ]
        if let secret {
            components.percentEncodedFragment = "k=\(secret)"
        }
        return components.url!
    }

    private func element(_ app: XCUIApplication, _ id: String) -> XCUIElement {
        app.descendants(matching: .any)[id].firstMatch
    }

    private func clearAndType(_ field: XCUIElement, _ text: String) {
        field.coordinate(withNormalizedOffset: CGVector(dx: 0.96, dy: 0.5)).tap()
        if let existing = field.value as? String, !existing.isEmpty {
            let deletes = String(repeating: XCUIKeyboardKey.delete.rawValue, count: existing.count + 8)
            field.typeText(deletes)
        }
        field.typeText(text)
    }

    private func renameSelf(_ app: XCUIApplication, to name: String) {
        let edit = app.buttons["console.edit"]
        XCTAssertTrue(edit.waitForExistence(timeout: UIWait.screen))
        edit.tap()
        let field = app.textFields["console.callsign.field"]
        XCTAssertTrue(field.waitForExistence(timeout: UIWait.sheet))
        clearAndType(field, name)
        app.buttons["console.callsign.save"].tap()
        let shown = app.staticTexts["console.callsign"]
        XCTAssertTrue(shown.waitForExistence(timeout: UIWait.sheet))
    }

    private func waitForRoom(_ app: XCUIApplication, expectedCount: String) {
        let count = app.staticTexts["room.count"]
        XCTAssertTrue(count.waitForExistence(timeout: UIWait.screen), "room screen did not appear")
        let met = expectation(for: NSPredicate(format: "label == %@", expectedCount), evaluatedWith: count)
        wait(for: [met], timeout: UIWait.sheet)
    }

    private func joinVoice(_ app: XCUIApplication) {
        let talk = element(app, "talk.key")
        XCTAssertTrue(talk.waitForExistence(timeout: UIWait.screen))
        talk.tap()
        app.allowMicrophone()
        let code = app.buttons["voice.code"]
        let problem = app.staticTexts["room.problem"]
        XCTAssertTrue(
            code.waitForExistence(timeout: UIWait.screen),
            "voice join failed: \(problem.exists ? problem.label : "no problem shown")")
        // Wait for the 4-word BIP-39 safety code to finish computing off the main actor.
        let end = Date().addingTimeInterval(UIWait.sheet)
        while Date() < end {
            if let value = code.value as? String, value.split(separator: " ").count == 4 { break }
            usleep(200_000)
        }
    }

    private func saveRoomToDial(_ app: XCUIApplication, nickname: String) {
        let invite = app.buttons["room.invite"]
        XCTAssertTrue(invite.waitForExistence(timeout: UIWait.screen))
        invite.tap()
        let save = app.buttons["invite.save"]
        XCTAssertTrue(save.waitForExistence(timeout: UIWait.sheet))
        save.tap()
        let field = app.textFields["invite.dialNickname"]
        XCTAssertTrue(field.waitForExistence(timeout: UIWait.sheet))
        clearAndType(field, nickname)
        app.buttons["invite.dialNickname.save"].tap()
        usleep(250_000)
        app.buttons["invite.done"].tap()
    }

    private func leaveRoom(_ app: XCUIApplication) {
        let leave = app.buttons["room.leave"]
        XCTAssertTrue(leave.waitForExistence(timeout: UIWait.sheet))
        leave.tap()
        XCTAssertTrue(element(app, "console.ready").waitForExistence(timeout: UIWait.screen))
    }

    private func expect(_ element: XCUIElement, _ format: String, _ value: String, timeout: TimeInterval = UIWait.sheet) async {
        let met = expectation(for: NSPredicate(format: format, value), evaluatedWith: element)
        await fulfillment(of: [met], timeout: timeout)
    }

    private func settle(_ element: XCUIElement) {
        var last = CGRect.null
        for _ in 0..<20 where element.frame != last {
            last = element.frame
            usleep(150_000)
        }
    }

    /// Signals `ios/screenshots.sh` to capture `name` via `xcrun simctl io <udid> screenshot`
    /// and waits for its acknowledgement so orientation and status-bar overrides are exact.
    private func capture(_ name: String, ipc: String) {
        let req = URL(fileURLWithPath: ipc).appendingPathComponent("capture.req")
        let ack = URL(fileURLWithPath: ipc).appendingPathComponent("capture.ack")
        try? FileManager.default.removeItem(at: ack)
        do {
            try Data(name.utf8).write(to: req, options: .atomic)
        } catch {
            XCTFail("failed to write screenshot request \(name): \(error)")
            return
        }
        let end = Date().addingTimeInterval(30)
        while Date() < end {
            if FileManager.default.fileExists(atPath: ack.path) {
                try? FileManager.default.removeItem(at: ack)
                return
            }
            usleep(100_000)
        }
        XCTFail("timed out waiting for ios/screenshots.sh to capture \(name)")
    }
}

private extension Guest {
    /// Renames this test peer's callsign via `PATCH /api/guest`.
    func rename(_ callsign: String) async throws {
        var request = URLRequest(url: URL(string: server + "/api/guest")!)
        request.httpMethod = "PATCH"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(cookie, forHTTPHeaderField: "Cookie")
        request.httpBody = try JSONSerialization.data(withJSONObject: ["callsign": callsign])
        let (_, response) = try await session.data(for: request)
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200)
    }
}
