import XCTest

/// Voice between the app in the Simulator and people in Chromium, Firefox and WebKit
/// (P5.6a), run by `ios/voice-crossplay.sh`, which makes the
/// room in the browsers (`web/e2e/app-voice.crossplay.ts`), puts them in its voice through
/// a voice service with a listener at the SFU that holds no key, and hands this test the
/// room's link. The app joins on a tone (`HOLLERKEY_VOICE_TONE`: the Simulator's microphone
/// is silent on a Mac) and prints what it saw, a line each (`VOICE-…`), for the script to
/// hold against what the browsers saw.
///
/// The app's side of each mode:
///
/// - `call`: a Group Call. The app talks without a key, records each safety code it shows
///   while WebKit leaves voice, and hears the people in the browsers.
/// - `ptt`: a Walkie-Talkie channel. The app latches its key and is heard, then hears
///   Chromium on the air while its own key is refused (busy).
/// - `psk`: a channel locked with a Room Secret in the link's `#k=`: the app's code is the
///   browsers', which it can only be if both bound the same secret into the group.
/// - `unreachable`: the voice service announces an address nothing answers at. The app
///   says why in words, and the channel works on without voice: its key takes the floor.
/// - `interruption`: on the air, the app is handed the system's interruption (the debug
///   build's audio hook, `audioEvent("began")`): the key lets go and nothing is sent,
///   and the app stays in the room and its voice; after `resume` (ended, may resume) it keys up
///   again and is heard. Then the app goes to the background and stays in voice with the
///   same safety code (`P5.4`), and keys up again on return.
/// - `controls`: a Group Call (`P5.6`). Verifies mute, listen-only, deafen (paused consumers
///   stop receiving frames and resume on undeafen), and per-speaker volume/mute-here sheet
///   between the Simulator app and browsers.
@MainActor
final class VoiceCrossPlayUITests: XCTestCase {
    struct Run {
        let mode: String
        let server: String
        let link: URL
        /// The browsers' people's callsigns: Chromium, Firefox, WebKit.
        let names: [String]
    }

    /// What `ios/voice-crossplay.sh` passed, or a skip when it did not run this test.
    func run(_ mode: String) throws -> Run {
        let environment = ProcessInfo.processInfo.environment
        guard environment["HOLLERKEY_CROSSPLAY"] == mode, let server = environment["HOLLERKEY_SERVER"],
              let code = environment["HOLLERKEY_CROSSPLAY_CODE"]
        else { throw XCTSkip("run by ios/voice-crossplay.sh \(mode)") }
        var components = URLComponents()
        components.scheme = "hollerkey-test"
        components.host = "open"
        components.queryItems = [URLQueryItem(name: "invite", value: code), URLQueryItem(name: "server", value: server)]
        if let fragment = environment["HOLLERKEY_CROSSPLAY_FRAGMENT"], !fragment.isEmpty {
            components.percentEncodedFragment = fragment
        }
        let names = (environment["HOLLERKEY_CROSSPLAY_NAMES"] ?? "").split(separator: "|").map(String.init)
        continueAfterFailure = false
        return Run(mode: mode, server: server, link: components.url!, names: names)
    }

    /// The app on the run's server and a tone, in the run's room.
    func enter(_ run: Run) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchEnvironment["HOLLERKEY_SERVER"] = run.server
        app.launchEnvironment["HOLLERKEY_VOICE_TONE"] = "523"
        app.launchToConsole()
        app.open(run.link)
        let callout = app.staticTexts["room.callout"]
        XCTAssertTrue(callout.waitForExistence(timeout: UIWait.screen), "no room screen")
        let count = app.staticTexts["room.count"]
        expect(count, "label BEGINSWITH %@", "\(run.names.count + 1) of ")
        return app
    }

    func joinVoice(_ app: XCUIApplication) {
        let join = talk(app)
        XCTAssertTrue(join.waitForExistence(timeout: UIWait.screen))
        join.tap()
        app.allowMicrophone()
        let code = app.buttons["voice.code"]
        XCTAssertTrue(code.waitForExistence(timeout: UIWait.screen), "not in voice: \(problem(app))")
        print("VOICE-JOINED \(now())")
    }

    func problem(_ app: XCUIApplication) -> String {
        let problem = app.staticTexts["room.problem"]
        return problem.exists ? problem.label : "no problem shown"
    }

    /// The safety code the Code key carries, once worked out.
    func code(_ app: XCUIApplication) -> String? {
        let key = app.buttons["voice.code"]
        guard key.exists, let value = key.value as? String, value.split(separator: " ").count == 4 else { return nil }
        return value
    }

    /// Each stream the app hears: member, frames opened, frames refused, and why (`unknown-key=3`).
    func heard(_ app: XCUIApplication) -> [(member: String, frames: Int, refused: Int, why: String)] {
        let heard = app.descendants(matching: .any)["voice.heard"]
        guard heard.exists, heard.label != "none" else { return [] }
        return heard.label.split(separator: " ").compactMap { one in
            let parts = one.split(separator: ":").map(String.init)
            guard parts.count >= 3, let frames = Int(parts[1]), let refused = Int(parts[2]) else { return nil }
            return (parts[0], frames, refused, parts.count > 3 ? parts[3] : "")
        }
    }

    /// Waits, at most `seconds`, for the app to have opened `frames` frames of someone's.
    func hears(_ app: XCUIApplication, frames: Int, within seconds: TimeInterval) -> Bool {
        let end = Date().addingTimeInterval(seconds)
        while Date() < end {
            if heard(app).contains(where: { $0.frames >= frames }) { return true }
            usleep(250_000)
        }
        return false
    }

    /// Records every code the app shows until it has shown `count` and the last has held
    /// for five seconds, or `seconds` pass.
    func codes(_ app: XCUIApplication, count: Int, within seconds: TimeInterval) -> [String] {
        var codes: [String] = []
        var since = Date()
        let end = Date().addingTimeInterval(seconds)
        while Date() < end {
            if let words = code(app), codes.last != words {
                codes.append(words)
                since = Date()
                print("VOICE-CODE \(words) \(now())")
            }
            if codes.count >= count, Date().timeIntervalSince(since) > 5 { break }
            usleep(200_000)
        }
        print("VOICE-CODES " + json(codes))
        return codes
    }

    var talk: (XCUIApplication) -> XCUIElement { { $0.descendants(matching: .any)["talk.key"] } }

    /// A slide up the key latches it, as a person does.
    func latch(_ app: XCUIApplication) {
        let key = talk(app)
        let middle = key.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        middle.press(forDuration: 0.4, thenDragTo: middle.withOffset(CGVector(dx: 0, dy: -120)))
    }

    func expect(_ element: XCUIElement, _ format: String, _ value: String, timeout: TimeInterval = UIWait.screen) {
        let met = expectation(for: NSPredicate(format: format, value), evaluatedWith: element)
        wait(for: [met], timeout: timeout)
    }

    func leave(_ app: XCUIApplication) {
        if app.buttons["voice.leave"].exists { app.buttons["voice.leave"].tap() }
        // Some time out of voice before the room goes too, so the group moves on first.
        sleep(3)
        app.buttons["room.leave"].tap()
        XCTAssertTrue(app.descendants(matching: .any)["console.ready"].waitForExistence(timeout: UIWait.screen))
        print("VOICE-LEFT \(now())")
    }

    func now() -> Int { Int(Date().timeIntervalSince1970 * 1000) }

    func json(_ value: Any) -> String {
        String(decoding: try! JSONSerialization.data(withJSONObject: value), as: UTF8.self)
    }

    // MARK: - The modes

    func testCall() throws {
        let run = try run("call")
        let app = enter(run)
        joinVoice(app)
        // The app talks without a key in a call; the browsers' side has WebKit leave voice
        // once Firefox hears the app, and the group moves to a new code.
        let codes = codes(app, count: 2, within: 180)
        XCTAssertGreaterThanOrEqual(codes.count, 2, "the code never changed: \(codes)")
        XCTAssertTrue(hears(app, frames: 200, within: 30), "the app heard nobody: \(heard(app))")
        let streams = heard(app)
        print("VOICE-HEARD " + json(streams.map { ["member": $0.member, "frames": $0.frames, "refused": $0.refused, "why": $0.why] }))
        XCTAssertTrue(streams.allSatisfy { $0.refused == 0 }, "the app refused frames: \(streams)")
        leave(app)
    }

    func testPushToTalk() throws {
        let run = try run("ptt")
        let app = enter(run)
        joinVoice(app)
        let key = talk(app)
        expect(key, "label == %@", "Talk key: Key, Hold to talk")
        _ = codes(app, count: 1, within: 60)
        // On the air: latched for ten seconds, which Firefox must hear.
        latch(app)
        expect(key, "label == %@", "Talk key: TX, Latched · tap", timeout: UIWait.sheet)
        print("VOICE-TX-START \(now())")
        sleep(10)
        key.tap()
        expect(key, "label == %@", "Talk key: Key, Hold to talk", timeout: UIWait.sheet)
        print("VOICE-TX-END \(now())")

        // Chromium keys up once the channel is clear: the app hears it, says who is on
        // the air, and its own key is refused.
        let chromium = run.names.first ?? ""
        let callout = app.staticTexts["room.callout"]
        expect(callout, "label == %@", "\(chromium) is on the air.", timeout: 90)
        XCTAssertEqual(app.descendants(matching: .any)["lamp.rx"].value as? String, "On")
        let middle = key.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        middle.press(forDuration: 1.5)
        print("VOICE-BUSY \(key.label)")
        XCTAssertTrue(hears(app, frames: 150, within: 30), "the app did not hear Chromium: \(heard(app))")
        let streams = heard(app)
        print("VOICE-HEARD " + json(streams.map { ["member": $0.member, "frames": $0.frames, "refused": $0.refused, "why": $0.why] }))
        XCTAssertTrue(streams.allSatisfy { $0.refused == 0 }, "the app refused frames: \(streams)")
        expect(callout, "label == %@", "Channel clear.", timeout: 60)
        leave(app)
    }

    func testRoomSecret() throws {
        let run = try run("psk")
        let app = enter(run)
        XCTAssertTrue(app.descendants(matching: .any)["room.locked"].exists, "the room screen does not say it is locked")
        joinVoice(app)
        let codes = codes(app, count: 1, within: 60)
        XCTAssertEqual(codes.count, 1)
        let key = talk(app)
        latch(app)
        expect(key, "label == %@", "Talk key: TX, Latched · tap", timeout: UIWait.sheet)
        print("VOICE-TX-START \(now())")
        sleep(10)
        key.tap()
        print("VOICE-TX-END \(now())")
        leave(app)
    }

    func testUnreachable() throws {
        let run = try run("unreachable")
        let app = enter(run)
        talk(app).tap()
        app.allowMicrophone()
        // Two tries whose audio never reaches the media server, then voice ends (4504) and
        // the screen says why, in the room still.
        let problem = app.staticTexts["room.problem"]
        expect(problem, "label CONTAINS %@", "not its audio", timeout: 150)
        print("VOICE-FAILURE \(problem.label)")
        XCTAssertTrue(talk(app).waitForExistence(timeout: UIWait.sheet), "voice is not offered again")
        XCTAssertTrue(app.staticTexts["room.count"].label.hasPrefix("\(run.names.count + 1) of "))
        leave(app)
    }

    func testInterruption() throws {
        let run = try run("interruption")
        let app = enter(run)
        joinVoice(app)
        let key = talk(app)
        expect(key, "label == %@", "Talk key: Key, Hold to talk")
        let before = codes(app, count: 1, within: 60)
        latch(app)
        expect(key, "label == %@", "Talk key: TX, Latched · tap", timeout: UIWait.sheet)
        print("VOICE-STEP talking \(now())")
        sleep(8)

        // A phone call, as the system tells the app: the key lets go, the floor is freed,
        // and the app stays in the room and in voice.
        app.audioEvent("began")
        print("VOICE-STEP interrupted \(now())")
        expect(key, "label == %@", "Talk key: Key, Hold to talk", timeout: UIWait.sheet)
        sleep(8)
        XCTAssertTrue(app.buttons["voice.code"].exists, "the interruption left voice: \(problem(app))")
        // The interruption ends, and the system says the app may resume.
        app.audioEvent("resume")
        print("VOICE-STEP resumed \(now())")
        latch(app)
        expect(key, "label == %@", "Talk key: TX, Latched · tap", timeout: UIWait.sheet)
        print("VOICE-STEP talkingAgain \(now())")
        sleep(8)
        key.tap()
        let after = code(app)
        print("VOICE-CODES " + json(before + [after ?? ""]))
        XCTAssertEqual(after, before.last, "the group changed: the app left voice and came back")

        // Background audio (P5.4): voice and the MLS group stay alive while backgrounded,
        // and the app can key up again immediately on return with the same safety code.
        print("VOICE-STEP background \(now())")
        XCUIDevice.shared.press(.home)
        sleep(5)
        app.activate()
        print("VOICE-STEP back \(now())")
        XCTAssertTrue(app.buttons["voice.code"].waitForExistence(timeout: UIWait.sheet), "background left voice: \(problem(app))")
        XCTAssertEqual(code(app), before.last, "the group changed while backgrounded")
        latch(app)
        expect(key, "label == %@", "Talk key: TX, Latched · tap", timeout: UIWait.sheet)
        print("VOICE-STEP talkingAfterBackground \(now())")
        sleep(6)
        key.tap()
        leave(app)
    }

    func testControls() throws {
        let run = try run("controls")
        let app = enter(run)
        joinVoice(app)
        let before = codes(app, count: 1, within: 60)
        XCTAssertEqual(before.count, 1)
        XCTAssertTrue(hears(app, frames: 100, within: 30), "the app heard nobody: \(heard(app))")
        print("VOICE-STEP talking \(now())")
        sleep(6)

        // Mute via the Group Call dock's Mute key (P5B.2 Speaker Stage).
        let mute = app.buttons["voice.mute"]
        XCTAssertTrue(mute.waitForExistence(timeout: UIWait.sheet), "mute button missing in call")
        mute.tap()
        expect(mute, "label == %@", "Unmute", timeout: UIWait.sheet)
        print("VOICE-STEP muted \(now())")
        sleep(7)

        // Unmute.
        print("VOICE-STEP mutedEnd \(now())")
        mute.tap()
        expect(mute, "label == %@", "Mute", timeout: UIWait.sheet)
        print("VOICE-STEP unmuted \(now())")
        sleep(6)

        // Listen-only: stops sending while continuing to hear the room.
        let listen = app.buttons["voice.listening"]
        listen.tap()
        expect(listen, "label == %@", "Talk", timeout: UIWait.sheet)
        print("VOICE-STEP listening \(now())")
        let framesAtListen = heard(app).reduce(0) { $0 + $1.frames }
        sleep(7)
        let framesAfterListen = heard(app).reduce(0) { $0 + $1.frames }
        XCTAssertGreaterThan(framesAfterListen, framesAtListen + 50, "listen-only stopped receiving audio")

        // Return to talking.
        print("VOICE-STEP listeningEnd \(now())")
        listen.tap()
        expect(listen, "label == %@", "Listen", timeout: UIWait.sheet)
        print("VOICE-STEP talkingAgain \(now())")
        sleep(6)

        // Deafen: pauses remote consumers at the SFU so frames stop arriving, then undeafen resumes.
        let deafen = app.buttons["voice.deafen"]
        deafen.tap()
        expect(deafen, "label == %@", "Hear", timeout: UIWait.sheet)
        print("VOICE-STEP deafened \(now())")
        sleep(3)
        let framesWhileDeafStart = heard(app).reduce(0) { $0 + $1.frames }
        sleep(4)
        let framesWhileDeafEnd = heard(app).reduce(0) { $0 + $1.frames }
        XCTAssertLessThanOrEqual(
            framesWhileDeafEnd - framesWhileDeafStart, 10,
            "deafened app still received \(framesWhileDeafEnd - framesWhileDeafStart) frames")

        deafen.tap()
        expect(deafen, "label == %@", "Deafen", timeout: UIWait.sheet)
        print("VOICE-STEP undeafened \(now())")
        let end = Date().addingTimeInterval(20)
        var resumed = false
        while Date() < end {
            if heard(app).reduce(0, { $0 + $1.frames }) > framesWhileDeafEnd + 40 {
                resumed = true
                break
            }
            usleep(250_000)
        }
        XCTAssertTrue(resumed, "undeafened app did not resume receiving frames")

        // Per-speaker volume and local Mute here via PersonSheet.
        let peerName = run.names.first ?? ""
        let chip = app.descendants(matching: .any).matching(
            NSPredicate(format: "identifier == 'room.member' AND label CONTAINS %@", peerName)
        ).firstMatch
        XCTAssertTrue(chip.waitForExistence(timeout: UIWait.sheet), "peer chip missing for \(peerName)")
        chip.tap()
        let slider = app.sliders["volume.slider"]
        XCTAssertTrue(slider.waitForExistence(timeout: UIWait.sheet), "person sheet never opened")
        slider.adjust(toNormalizedSliderPosition: 0.25)
        let valueLabel = app.staticTexts["volume.value"]
        XCTAssertNotEqual(valueLabel.label, "Volume 100%", "slider did not change volume")
        let muteHere = app.buttons["person.mute"]
        muteHere.tap()
        expect(muteHere, "label == %@", "Unmute here", timeout: UIWait.sheet)
        muteHere.tap()
        expect(muteHere, "label == %@", "Mute here", timeout: UIWait.sheet)
        app.buttons["volume.reset"].tap()
        expect(valueLabel, "label == %@", "Volume 100%", timeout: UIWait.sheet)
        app.buttons["volume.done"].tap()

        let streams = heard(app)
        print("VOICE-HEARD " + json(streams.map { ["member": $0.member, "frames": $0.frames, "refused": $0.refused, "why": $0.why] }))
        XCTAssertTrue(streams.allSatisfy { $0.refused == 0 }, "the app refused frames: \(streams)")
        leave(app)
    }
}
