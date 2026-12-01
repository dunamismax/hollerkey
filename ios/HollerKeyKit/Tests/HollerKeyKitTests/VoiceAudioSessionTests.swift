import Foundation
import Testing

@testable import HollerKeyKit

/// The app's one owner of the audio session (P5.3) as a state machine, with a fake in the
/// system's place: what it asks of the session, and what it tells the voice engine when
/// the system interrupts, resets or moves the audio. That a real iPhone behaves so is the
/// owner's two-iPhone check (`P5.6a`).
@MainActor
struct VoiceAudioSessionTests {
    final class FakeSession: AudioSessionControl {
        var calls: [String] = []
        var refuseActive = false

        func set(_ mode: AudioMode) throws { calls.append("set \(mode)") }
        func setActive(_ active: Bool) throws {
            if active && refuseActive { throw CocoaError(.featureUnsupported) }
            calls.append("active \(active)")
        }
    }

    final class Told {
        var paused = 0
        var resumed = 0
        var rebuilt = 0
        var gaveUp: [String] = []
        var routes = 0
    }

    func owner(hold: Duration = .seconds(30)) -> (VoiceAudioSession, FakeSession, Told) {
        let fake = FakeSession()
        let told = Told()
        let owner = VoiceAudioSession(control: fake, hold: hold)
        owner.onPause = { told.paused += 1 }
        owner.onResume = { told.resumed += 1 }
        owner.onRebuild = { told.rebuilt += 1 }
        owner.onGiveUp = { told.gaveUp.append($0) }
        owner.onRouteLost = { told.routes += 1 }
        return (owner, fake, told)
    }

    @Test func setsAmbientOutOfVoiceAndVoiceChatInIt() throws {
        let (owner, fake, _) = owner()
        owner.start()
        try owner.enterVoice(microphone: true)
        #expect(owner.mode == .voice)
        owner.leaveVoice()
        try owner.enterVoice(microphone: false)
        #expect(owner.mode == .listening)
        owner.leaveVoice()
        #expect(owner.mode == .ambient)
        #expect(
            fake.calls == [
                "set ambient", "set voice", "active true", "active false", "set ambient", "set listening",
                "active true", "active false", "set ambient",
            ])
    }

    final class QuietAudio: VoiceAudio, @unchecked Sendable {
        func startCapture(_ frame: @escaping @Sendable ([Float]) -> Void) throws {}
        func stopCapture() {}
        func play(_ samples: [Float], stream: String) {}
        func endStream(_ stream: String) {}
    }

    /// The engine that joins hears the owner, not the last one made: SwiftUI makes a room
    /// view's engine again on each rebuild and keeps the first, and ios/voice-crossplay.sh's
    /// `interruption` found a phone call never let go of the key.
    @Test func theEngineThatJoinsHearsTheOwnerNotTheLastOneMade() async throws {
        let owner = VoiceAudioSession(control: FakeSession())
        let api = APIClient(server: Server(origin: "https://example.org")!) { _ in
            throw URLError(.notConnectedToInternet)
        }
        let joined = NativeVoice(api: api, audio: QuietAudio(), owner: owner)
        let made = NativeVoice(api: api, audio: QuietAudio(), owner: owner)
        let told = Told()
        joined.onInterrupted = { told.paused += 1 }
        made.onInterrupted = { told.gaveUp.append("made") }
        owner.onPause?()
        #expect(told.paused == 0)
        // The join fails here (no server), but the engine has claimed the owner by then.
        await joined.join(room: "r_one", microphone: false)
        owner.onPause?()
        #expect(told.paused == 1)
        #expect(told.gaveUp.isEmpty)
    }

    @Test func anInterruptionPausesAndResumesWithoutLeaving() throws {
        let (owner, fake, told) = owner()
        try owner.enterVoice(microphone: true)
        fake.calls = []
        owner.handle(.interruptionBegan)
        #expect(owner.interrupted)
        #expect(told.paused == 1)
        // A second "began" changes nothing.
        owner.handle(.interruptionBegan)
        #expect(told.paused == 1)
        // Ended without shouldResume: still paused, still in voice.
        owner.handle(.interruptionEnded(shouldResume: false))
        #expect(owner.interrupted)
        #expect(owner.mode == .voice)
        owner.handle(.interruptionEnded(shouldResume: true))
        #expect(!owner.interrupted)
        #expect(told.resumed == 1)
        #expect(told.gaveUp.isEmpty)
        #expect(fake.calls == ["active true"])
    }

    @Test func anInterruptionThatOutlastsTheHoldLeavesVoiceSayingWhy() async throws {
        let (owner, _, told) = owner(hold: .milliseconds(50))
        try owner.enterVoice(microphone: true)
        owner.handle(.interruptionBegan)
        try await Task.sleep(for: .milliseconds(300))
        #expect(told.gaveUp == [VoiceAudioSession.interruptedTooLong])
    }

    @Test func aSessionTheSystemWillNotGiveBackStaysPaused() throws {
        let (owner, fake, told) = owner()
        try owner.enterVoice(microphone: true)
        owner.handle(.interruptionBegan)
        fake.refuseActive = true
        owner.handle(.interruptionEnded(shouldResume: true))
        #expect(owner.interrupted)
        #expect(told.resumed == 0)
    }

    @Test func nothingHappensOutOfVoice() {
        let (owner, _, told) = owner()
        owner.handle(.interruptionBegan)
        owner.handle(.interruptionEnded(shouldResume: true))
        #expect(told.paused == 0 && told.resumed == 0)
        #expect(!owner.interrupted)
    }

    @Test func aMediaResetSetsTheSessionAgainAndRebuildsTheEngine() throws {
        let (owner, fake, told) = owner()
        try owner.enterVoice(microphone: false)
        fake.calls = []
        owner.handle(.mediaServicesReset)
        #expect(fake.calls == ["set listening", "active true"])
        #expect(told.rebuilt == 1)
        // A lost route moves the audio by itself: nothing leaves.
        owner.handle(.routeLost)
        #expect(told.routes == 1)
        #expect(owner.mode == .listening)
    }

    @Test func cuesOutOfVoiceAskTheOwnerToActivateAmbient() throws {
        let (owner, fake, _) = owner()
        owner.start()
        fake.calls = []
        #expect(owner.readyForCues())
        #expect(fake.calls == ["active true"])
        // In voice the cues play through the voice: the session is left as it is.
        try owner.enterVoice(microphone: true)
        fake.calls = []
        #expect(!owner.readyForCues())
        #expect(fake.calls.isEmpty)
    }

    @Test func aJitterBufferFillsPlaysAndNeverGrowsPastItsMost() {
        let buffer = JitterBuffer(start: 4, most: 8)
        var out = [Float](repeating: 9, count: 3)
        buffer.append([1, 2])
        out.withUnsafeMutableBufferPointer { buffer.read(into: $0) }
        // Still filling: silence.
        #expect(out == [0, 0, 0])
        buffer.append([3, 4])
        out.withUnsafeMutableBufferPointer { buffer.read(into: $0) }
        #expect(out == [1, 2, 3])
        // Runs dry: what is left, then silence, and it fills again.
        out.withUnsafeMutableBufferPointer { buffer.read(into: $0) }
        #expect(out == [4, 0, 0])
        buffer.append([5, 6])
        out.withUnsafeMutableBufferPointer { buffer.read(into: $0) }
        #expect(out == [0, 0, 0])
        // Past its most, the oldest go.
        buffer.append(Array(repeating: 7, count: 10))
        #expect(buffer.count == 8)
    }
}
