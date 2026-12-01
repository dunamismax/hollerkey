import AVFoundation
import HollerKeyKit

/// The radio's cues (P4.3a): each rendered once from earcons.ts's recipes (`Earcons`), off
/// the main thread at launch, so a cue sounds at once and entering a room never stalls
/// (RiverMind `dc129b5`). In voice a cue plays through the voice engine's own output, where
/// the voice processing keeps it out of what is sent; out of voice through a small engine of
/// its own, under the ambient session the app's one owner sets and activates
/// (`VoiceAudioSession.readyForCues`): nothing here sets a category or activates the session
/// (AGENTS.md section 8).
@MainActor
final class RadioCues {
    static let shared = RadioCues()

    /// The cues asked for, newest last (a debug build's checks read it).
    private(set) var asked: [Cue] = []
    /// How loud cues play out of voice, as the page's default.
    static let volume: Float = 0.6

    private let sounds = RadioSounds()

    func play(_ cue: Cue, voice: (any VoiceEngine)? = nil) {
        asked.append(cue)
        if asked.count > 64 { asked.removeFirst(asked.count - 64) }
        sounds.play(cue) { samples in
            if let native = voice as? NativeVoice, native.playCue(samples) { return true }
            return false
        }
    }
}

/// The rendered cues and the out-of-voice engine, on a queue of their own.
nonisolated final class RadioSounds: @unchecked Sendable {
    private let queue = DispatchQueue(label: "com.hollerkey.radio-sounds", qos: .userInitiated)
    private var rendered: [Cue: [Float]] = [:]
    private var engine: AVAudioEngine?
    private var player: AVAudioPlayerNode?
    private var pending = 0
    private let format = AVAudioFormat(standardFormatWithSampleRate: Earcons.sampleRate, channels: 1)!

    init() {
        queue.async { [self] in
            for cue in Cue.allCases { rendered[cue] = Earcons.render(cue) }
        }
    }

    /// Plays `cue`: `inVoice` plays it through the voice if it can; otherwise this plays it.
    @MainActor
    func play(_ cue: Cue, inVoice: @escaping @MainActor ([Float]) -> Bool) {
        queue.async { [self] in
            guard let samples = rendered[cue] else { return }
            Task { @MainActor in
                if inVoice(samples) { return }
                guard HollerKeyApp.audioSession.readyForCues() else { return }
                let quiet = samples.map { $0 * RadioCues.volume }
                self.queue.async { self.playAlone(quiet) }
            }
        }
    }

    private func playAlone(_ samples: [Float]) {
        if engine == nil {
            let engine = AVAudioEngine()
            let player = AVAudioPlayerNode()
            engine.attach(player)
            engine.connect(player, to: engine.mainMixerNode, format: format)
            self.engine = engine
            self.player = player
        }
        guard let engine, let player else { return }
        if !engine.isRunning {
            engine.prepare()
            guard (try? engine.start()) != nil else { return }
        }
        guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(samples.count)),
            let channel = buffer.floatChannelData?[0]
        else { return }
        buffer.frameLength = AVAudioFrameCount(samples.count)
        samples.withUnsafeBufferPointer { channel.update(from: $0.baseAddress!, count: samples.count) }
        pending += 1
        // Once the last cue has played the engine stops, so it never runs beside the
        // voice's engine when the person joins voice.
        player.scheduleBuffer(buffer, at: nil, options: .interrupts, completionCallbackType: .dataPlayedBack) {
            [self] _ in
            queue.async {
                self.pending -= 1
                if self.pending == 0 { self.engine?.stop() }
            }
        }
        if !player.isPlaying { player.play() }
    }
}
