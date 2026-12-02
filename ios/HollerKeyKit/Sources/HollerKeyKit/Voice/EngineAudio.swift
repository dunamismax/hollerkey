import AVFoundation
import Synchronization

/// The app's sound for voice (P5.3), on `AVAudioEngine`: the microphone through Apple's
/// hardware voice processing (`VoiceProcessingIO`: echo cancelling, noise suppression and
/// gain, `D-9`; no RNNoise on the device, `D-18`), cut into 20 ms frames of 48 kHz mono for
/// the sender; and each person heard through a small jitter buffer of their own
/// (`AVAudioSourceNode`), mixed to the speaker. The audio session is never touched here:
/// `VoiceAudioSession` sets it before `start` and after `stop` (AGENTS.md section 8).
public final class EngineAudio: VoiceAudio, @unchecked Sendable {
    /// What one person's stream holds before it starts playing, and the most it keeps:
    /// enough to ride out a network's jitter, little enough to keep the delay short.
    static let startSamples = 2_880  // 60 ms
    static let mostSamples = 9_600  // 200 ms

    private struct Player {
        let node: AVAudioSourceNode
        let buffer: JitterBuffer
    }

    private let lock = NSLock()
    private var engine = AVAudioEngine()
    private var players: [String: Player] = [:]
    private var gains: [String: Float] = [:]
    private var cues: AVAudioPlayerNode?
    private var microphone = false
    private var running = false
    private var inputMuted = false
    private var tapInstalled = false
    private var frame: (@Sendable ([Float]) -> Void)?
    private var converter: AVAudioConverter?
    private var pending: [Float] = []
    private let format = AVAudioFormat(standardFormatWithSampleRate: Opus.sampleRate, channels: 1)!
    private let tone: Double?
    private var toneTimer: DispatchSourceTimer?
    private var configObserver: NSObjectProtocol?

    /// `tone`, in a debug build alone, sends a pulsed tone of that frequency in place of
    /// the microphone (`HOLLERKEY_VOICE_TONE`): the Simulator's microphone is silent.
    public init(tone: Double? = nil) {
        #if DEBUG
            self.tone = tone
        #else
            self.tone = nil
        #endif
    }

    deinit {
        if let configObserver { NotificationCenter.default.removeObserver(configObserver) }
    }

    /// Starts the engine for a room's voice, with the microphone or for listening only.
    public func start(microphone: Bool) throws {
        lock.lock()
        defer { lock.unlock() }
        if running {
            if !engine.isRunning {
                engine.prepare()
                try engine.start()
            }
            return
        }
        self.microphone = microphone
        if microphone, tone == nil {
            // Voice processing on the input turns it on for the output too: what the
            // speaker plays is cancelled from what the microphone hears.
            try engine.inputNode.setVoiceProcessingEnabled(true)
            engine.inputNode.isVoiceProcessingInputMuted = inputMuted
        }
        // The radio's cues play through the voice's own output (P4.3a): the voice
        // processing cancels them from what the microphone hears, so none is sent.
        let cues = AVAudioPlayerNode()
        engine.attach(cues)
        engine.connect(cues, to: engine.mainMixerNode, format: format)
        self.cues = cues
        watchConfigurationLocked()
        if let capture = frame, microphone {
            installCaptureLocked(capture)
        }
        engine.prepare()
        try engine.start()
        running = true
    }

    /// Places the microphone input into low-power muted standby (`true`) or live capture (`false`, P5.4).
    public func setInputMuted(_ muted: Bool) {
        lock.lock()
        defer { lock.unlock() }
        inputMuted = muted
        if running, microphone, tone == nil {
            engine.inputNode.isVoiceProcessingInputMuted = muted
        }
    }

    /// Ensures the engine is running after an interruption, CallKit activation, or route change.
    public func ensureRunning() throws {
        lock.lock()
        defer { lock.unlock() }
        guard running, !engine.isRunning else { return }
        engine.prepare()
        try engine.start()
    }

    private func watchConfigurationLocked() {
        if let configObserver { NotificationCenter.default.removeObserver(configObserver) }
        configObserver = NotificationCenter.default.addObserver(
            forName: .AVAudioEngineConfigurationChange, object: engine, queue: nil
        ) { [weak self] _ in
            self?.handleConfigurationChange()
        }
    }

    /// Hardware audio route changed (e.g., speakerphone 48 kHz ↔ AirPods HFP 16 kHz):
    /// reinstall the input tap with the new hardware format and restart the engine (P5.4).
    private func handleConfigurationChange() {
        lock.lock()
        defer { lock.unlock() }
        guard running else { return }
        if let capture = frame, microphone, tone == nil {
            if tapInstalled {
                engine.inputNode.removeTap(onBus: 0)
                tapInstalled = false
            }
            installCaptureLocked(capture)
        }
        if !engine.isRunning {
            engine.prepare()
            try? engine.start()
        }
    }

    public func playCue(_ samples: [Float]) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        guard running, let cues, let buffer = AVAudioPCMBuffer(samples, format: format) else { return false }
        cues.scheduleBuffer(buffer, at: nil, options: .interrupts)
        if !cues.isPlaying { cues.play() }
        return true
    }

    /// Stops the engine and forgets every stream.
    public func stop() {
        lock.lock()
        defer { lock.unlock() }
        if let configObserver {
            NotificationCenter.default.removeObserver(configObserver)
            self.configObserver = nil
        }
        stopTapLocked()
        for player in players.values { engine.detach(player.node) }
        players = [:]
        gains = [:]
        if running { engine.stop() }
        running = false
        inputMuted = false
        cues = nil
        engine = AVAudioEngine()
    }

    /// The media services reset: a new engine, the same streams and the microphone again.
    public func rebuild() throws {
        let (wasRunning, hadMicrophone, capture, kept) = lock.withLock { (running, microphone, frame, gains) }
        stop()
        guard wasRunning else { return }
        lock.withLock { gains = kept }
        try start(microphone: hadMicrophone)
        if let capture { try startCapture(capture) }
    }

    public func startCapture(_ frame: @escaping @Sendable ([Float]) -> Void) throws {
        lock.lock()
        defer { lock.unlock() }
        stopTapLocked()
        self.frame = frame
        guard running, microphone else { return }
        installCaptureLocked(frame)
    }

    private func installCaptureLocked(_ frame: @escaping @Sendable ([Float]) -> Void) {
        if let tone {
            toneTimer = Self.pulse(tone, frame)
            return
        }
        let input = engine.inputNode
        let hardware = input.outputFormat(forBus: 0)
        guard hardware.sampleRate > 0, hardware.channelCount > 0 else { return }
        converter = AVAudioConverter(from: hardware, to: format)
        pending = []
        input.installTap(onBus: 0, bufferSize: 1024, format: hardware) { [weak self] buffer, _ in
            self?.captured(buffer)
        }
        tapInstalled = true
        input.isVoiceProcessingInputMuted = inputMuted
    }

    public func stopCapture() {
        lock.lock()
        defer { lock.unlock() }
        stopTapLocked()
    }

    private func stopTapLocked() {
        toneTimer?.cancel()
        toneTimer = nil
        if tapInstalled {
            engine.inputNode.removeTap(onBus: 0)
            tapInstalled = false
        }
        frame = nil
        converter = nil
        pending = []
    }

    // A debug build's tone: 400 ms on, 200 ms off, in 20 ms frames.
    private static func pulse(_ hz: Double, _ frame: @escaping @Sendable ([Float]) -> Void) -> DispatchSourceTimer {
        let timer = DispatchSource.makeTimerSource(queue: DispatchQueue(label: "com.hollerkey.voice.tone"))
        var phase = 0.0
        var count = 0
        timer.schedule(deadline: .now(), repeating: .milliseconds(20), leeway: .milliseconds(1))
        timer.setEventHandler {
            let on = count % 30 < 20
            count += 1
            var samples = [Float](repeating: 0, count: Opus.frameSamples)
            for n in samples.indices {
                if on { samples[n] = Float(sin(phase) * 0.3) }
                phase += 2 * .pi * hz / Opus.sampleRate
            }
            phase = phase.truncatingRemainder(dividingBy: 2 * .pi)
            frame(samples)
        }
        timer.resume()
        return timer
    }

    // On the input's tap thread: to 48 kHz mono, in 20 ms frames.
    private func captured(_ buffer: AVAudioPCMBuffer) {
        lock.lock()
        guard !inputMuted, let converter, let frame else {
            lock.unlock()
            return
        }
        let ratio = format.sampleRate / buffer.format.sampleRate
        let capacity = AVAudioFrameCount(Double(buffer.frameLength) * ratio) + 64
        guard let out = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: capacity) else {
            lock.unlock()
            return
        }
        let feed = OneBuffer(buffer)
        converter.convert(to: out, error: nil) { _, status in feed.next(status) }
        if let channel = out.floatChannelData?[0] {
            pending.append(contentsOf: UnsafeBufferPointer(start: channel, count: Int(out.frameLength)))
        }
        var frames: [[Float]] = []
        while pending.count >= Opus.frameSamples {
            frames.append(Array(pending.prefix(Opus.frameSamples)))
            pending.removeFirst(Opus.frameSamples)
        }
        lock.unlock()
        for one in frames { frame(one) }
    }

    public func play(_ samples: [Float], stream: String) {
        lock.lock()
        defer { lock.unlock() }
        guard running else { return }
        if let player = players[stream] {
            player.buffer.append(samples)
            return
        }
        let buffer = JitterBuffer(start: Self.startSamples, most: Self.mostSamples)
        buffer.gain = gains[stream] ?? 1
        let node = AVAudioSourceNode(format: format) { _, _, count, list in
            let buffers = UnsafeMutableAudioBufferListPointer(list)
            guard let first = buffers.first, let data = first.mData?.assumingMemoryBound(to: Float.self) else {
                return noErr
            }
            buffer.read(into: UnsafeMutableBufferPointer(start: data, count: Int(count)))
            return noErr
        }
        engine.attach(node)
        engine.connect(node, to: engine.mainMixerNode, format: format)
        buffer.append(samples)
        players[stream] = Player(node: node, buffer: buffer)
    }

    public func setGain(_ gain: Float, stream: String) {
        lock.lock()
        defer { lock.unlock() }
        gains[stream] = gain
        players[stream]?.buffer.gain = gain
    }

    public func endStream(_ stream: String) {
        lock.lock()
        defer { lock.unlock() }
        guard let player = players.removeValue(forKey: stream) else { return }
        engine.detach(player.node)
    }
}

extension AVAudioPCMBuffer {
    /// Mono samples as a buffer of `format`.
    convenience init?(_ samples: [Float], format: AVAudioFormat) {
        self.init(pcmFormat: format, frameCapacity: AVAudioFrameCount(samples.count))
        guard let channel = floatChannelData?[0] else { return nil }
        frameLength = AVAudioFrameCount(samples.count)
        samples.withUnsafeBufferPointer { channel.update(from: $0.baseAddress!, count: samples.count) }
    }
}

/// One person's samples between the network and the speaker: it starts playing once it
/// holds `start` samples, plays silence and fills again when it runs dry, and drops the
/// oldest past `most`, so a burst after a stall never builds lasting delay.
final class JitterBuffer: Sendable {
    private struct State {
        var samples: [Float] = []
        var playing = false
        var gain: Float = 1
    }

    private let state = Mutex(State())
    let start: Int
    let most: Int

    init(start: Int, most: Int) {
        self.start = start
        self.most = most
    }

    var count: Int { state.withLock { $0.samples.count } }

    /// The volume the person gave this stream, 0 to 2, applied as it plays.
    var gain: Float {
        get { state.withLock { $0.gain } }
        set { state.withLock { $0.gain = max(0, min(2, newValue)) } }
    }

    func append(_ samples: [Float]) {
        state.withLock { state in
            state.samples.append(contentsOf: samples)
            if state.samples.count > most { state.samples.removeFirst(state.samples.count - most) }
            if state.samples.count >= start { state.playing = true }
        }
    }

    /// Fills `out` on the audio thread: samples while playing, silence while filling.
    func read(into out: UnsafeMutableBufferPointer<Float>) {
        state.withLock { state in
            guard state.playing else {
                out.update(repeating: 0)
                return
            }
            let taken = min(out.count, state.samples.count)
            let gain = state.gain
            for n in 0..<taken { out[n] = state.samples[n] * gain }
            if taken < out.count {
                for n in taken..<out.count { out[n] = 0 }
                state.playing = false
            }
            state.samples.removeFirst(taken)
        }
    }
}
