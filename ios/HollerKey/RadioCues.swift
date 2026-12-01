import HollerKeyKit

/// Where the room screen sends its radio cues (P4.3a). The cues themselves, synthesized
/// off the main thread from earcons.ts's recipes (`RadioSounds`), play through the app's one
/// owner of the audio session, which comes with the native engine (`P5.3`); until both are
/// in, the cues are counted here and nothing is played, so no second owner of the session
/// is ever made (AGENTS.md section 8).
@MainActor
final class RadioCues {
    static let shared = RadioCues()

    /// The cues asked for, newest last (a debug build's checks read it).
    private(set) var asked: [Cue] = []

    func play(_ cue: Cue) {
        asked.append(cue)
        if asked.count > 64 { asked.removeFirst(asked.count - 64) }
    }
}
