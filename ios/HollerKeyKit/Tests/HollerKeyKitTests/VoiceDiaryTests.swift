import Foundation
import Testing

@testable import HollerKeyKit

/// The device's voice diagnostics log and the voice choices kept on it (P5.3): what is
/// noted, that it names no one, that it is kept between launches and capped, and the
/// preset and volumes as the page's settings.ts has them.
@MainActor
struct VoiceDiaryTests {
    final class MemoryStore: DiaryStore {
        var saved: [VoiceDiary.Entry] = []
        func load() -> [VoiceDiary.Entry] { saved }
        func save(_ entries: [VoiceDiary.Entry]) { saved = entries }
    }

    final class FakeSession: AudioSessionControl {
        func set(_ mode: AudioMode) throws {}
        func setActive(_ active: Bool) throws {}
    }

    func clock() -> () -> Date {
        var tick = 0.0
        return {
            tick += 1.5
            return Date(timeIntervalSince1970: 1_796_000_000 + tick)
        }
    }

    @Test func theOwnerNotesEveryModeAndEvent() throws {
        let diary = VoiceDiary(now: clock())
        let owner = VoiceAudioSession(control: FakeSession())
        owner.diary = diary
        try owner.enterVoice(microphone: true)
        owner.handle(.routeChanged(reason: "new device", output: "BluetoothHFP"))
        owner.handle(.interruptionBegan)
        owner.handle(.interruptionEnded(shouldResume: true))
        owner.handle(.mediaServicesReset)
        owner.handle(.routeLost)
        owner.leaveVoice()
        #expect(
            diary.entries.map(\.note) == [
                .session("voice (play and record)"), .route(reason: "new device", output: "BluetoothHFP"),
                .interruptionBegan, .interruptionEnded(shouldResume: true), .mediaServicesReset, .routeLost,
                .session("ambient"),
            ])
        // An interruption's end out of one is not noted.
        owner.handle(.interruptionEnded(shouldResume: false))
        #expect(diary.entries.count == 7)
    }

    @Test func theTextIsALineANoteWithItsTime() {
        let diary = VoiceDiary(now: clock())
        diary.note(.joining(microphone: true))
        diary.note(.closed(1006))
        diary.note(.rejoining(1))
        #expect(
            diary.text == """
                2026-11-30T00:53:21.500Z joining with the microphone
                2026-11-30T00:53:23.000Z voice service closed: 1006
                2026-11-30T00:53:24.500Z joining again (try 1)
                """)
    }

    @Test func itIsKeptBetweenLaunchesAndCapped() {
        let store = MemoryStore()
        let first = VoiceDiary(store: store, now: clock())
        for n in 0..<(VoiceDiary.most + 5) { first.note(.rejoining(n)) }
        #expect(first.entries.count == VoiceDiary.most)
        #expect(first.entries.first?.note == .rejoining(5))
        let again = VoiceDiary(store: store)
        #expect(again.entries == first.entries)
        again.clear()
        #expect(VoiceDiary(store: store).entries.isEmpty)
    }

    @Test func itIsKeptInDefaultsAsCodedNotes() throws {
        let defaults = try #require(UserDefaults(suiteName: "VoiceDiaryTests"))
        defaults.removePersistentDomain(forName: "VoiceDiaryTests")
        let diary = VoiceDiary(store: DefaultsDiaryStore(defaults: defaults), now: clock())
        diary.note(.route(reason: "device gone", output: "Speaker"))
        diary.note(.backgrounded)
        diary.note(.callKitActivated)
        diary.note(.failure(NativeVoice.noMicrophone))
        let read = VoiceDiary(store: DefaultsDiaryStore(defaults: defaults))
        #expect(read.entries == diary.entries)
        defaults.removePersistentDomain(forName: "VoiceDiaryTests")
    }

    @Test func presetsAskTheBitratesThePageDoes() {
        // settings.spec.ts: low 24k, standard 64k (48k on a walkie-talkie), studio 96k.
        #expect(VoicePreset.low.bitrate(walkie: false) == 24_000)
        #expect(VoicePreset.standard.bitrate(walkie: false) == 64_000)
        #expect(VoicePreset.standard.bitrate(walkie: true) == 48_000)
        #expect(VoicePreset.studio.bitrate(walkie: true) == 96_000)
        #expect(VoicePreset.allCases.map(\.rawValue) == ["low", "standard", "studio"])
    }

    @Test func volumesAreClampedKeptAndCapped() throws {
        #expect(VoicePreferences.clamp(2.5) == 2)
        #expect(VoicePreferences.clamp(-1) == 0)
        #expect(VoicePreferences.clamp(.nan) == 1)
        #expect(VoicePreferences.clamp(0.333) == 0.33)
        let defaults = try #require(UserDefaults(suiteName: "VoicePreferencesTests"))
        defaults.removePersistentDomain(forName: "VoicePreferencesTests")
        let preferences = VoicePreferences(defaults: defaults)
        #expect(preferences.preset == .standard)
        #expect(preferences.volume(for: "ref-a") == 1)
        preferences.preset = .studio
        preferences.setVolume(1.75, for: "ref-a")
        preferences.setVolume(0, for: "ref-b")
        preferences.setVolume(9, for: String(repeating: "x", count: 65))
        let again = VoicePreferences(defaults: defaults)
        #expect(again.preset == .studio)
        #expect(again.volume(for: "ref-a") == 1.75)
        #expect(again.volume(for: "ref-b") == 0)
        for n in 0..<VoicePreferences.most { again.setVolume(0.5, for: "ref-\(n)") }
        // ref-a and ref-b were set first, so they went.
        let capped = VoicePreferences(defaults: defaults)
        #expect(capped.volume(for: "ref-a") == 1)
        #expect(capped.volume(for: "ref-0") == 0.5)
        defaults.removePersistentDomain(forName: "VoicePreferencesTests")
    }

    @Test func aStreamPlaysAtTheVolumeGivenIt() {
        let buffer = JitterBuffer(start: 2, most: 8)
        buffer.gain = 2
        buffer.append([0.25, 0.75])
        var out = [Float](repeating: 0, count: 2)
        out.withUnsafeMutableBufferPointer { buffer.read(into: $0) }
        // Doubled: the mixer limits what reaches the speaker.
        #expect(out == [0.5, 1.5])
        buffer.gain = 9
        #expect(buffer.gain == 2)
        buffer.gain = 0
        buffer.append([0.5, 0.5])
        out.withUnsafeMutableBufferPointer { buffer.read(into: $0) }
        #expect(out == [0, 0])
    }
}
