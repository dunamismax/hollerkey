import Foundation
import HollerKeyMLS
import Synchronization

/// The device's sound, as the voice session uses it (P5.3): the microphone's frames in,
/// each person's decoded frames out. The app's is `EngineAudio` (AVAudioEngine with
/// Apple's voice processing, under the one owner of the audio session); the Mac check's
/// peer has a tone and a meter instead. Frames are 20 ms of 48 kHz mono (`Opus`).
public protocol VoiceAudio: AnyObject, Sendable {
    /// Starts the microphone; `frame` is called with each frame on the audio's own thread.
    func startCapture(_ frame: @escaping @Sendable ([Float]) -> Void) throws
    func stopCapture()
    /// One decoded frame of one person's stream, to play.
    func play(_ samples: [Float], stream: String)
    /// That stream ended.
    func endStream(_ stream: String)
    /// Starts the device's audio for a room's voice, and stops it after.
    func start(microphone: Bool) throws
    func stop()
    /// The volume this person gave a stream, 0 to 2 (P5.3), kept for the stream until
    /// the audio stops.
    func setGain(_ gain: Float, stream: String)
    /// Plays a radio cue through the voice's own output, where the voice processing keeps
    /// it out of what the microphone sends; false when the audio is not running.
    func playCue(_ samples: [Float]) -> Bool
    /// Low-power muted standby (`true`) vs live microphone input (`false`, P5.4).
    func setInputMuted(_ muted: Bool)
}

public extension VoiceAudio {
    func start(microphone: Bool) throws {}
    func stop() {}
    func setGain(_ gain: Float, stream: String) {}
    func playCue(_ samples: [Float]) -> Bool { false }
    func setInputMuted(_ muted: Bool) {}
}

/// The level of a frame, 0 to 1: its RMS, scaled so ordinary speech fills most of a meter.
func frameLevel(of samples: [Float]) -> Float {
    guard !samples.isEmpty else { return 0 }
    var sum: Float = 0
    for sample in samples { sum += sample * sample }
    return min(1, (sum / Float(samples.count)).squareRoot() * 4)
}

/// The app's one sending stream: each frame from the microphone is encoded, sealed under
/// the group's key (`SFrameSender`) and handed to the send transport, in order on a queue
/// of its own. A frame that cannot be sealed (no key, or the store held for a stranger)
/// is dropped and counted: nothing leaves unsealed (D-2). While `sending` is off nothing
/// is encoded at all, so a walkie-talkie's key left up sends nothing.
final class VoiceSender: Sendable {
    private struct State {
        var sending = false
        var time: UInt32 = 0
        var talkspurt = true
        var level: Float = 0
    }

    private let queue = DispatchQueue(label: "com.hollerkey.voice.send", qos: .userInteractive)
    private let state = Mutex(State())
    private let encoder: Mutex<OpusEncoder>
    let sframe: SFrameSender
    let transport: VoiceTransport

    init(store: SFrameKeyStore, transport: VoiceTransport, bitrate: Int) throws {
        sframe = SFrameSender(store: store)
        self.transport = transport
        encoder = Mutex(try OpusEncoder(bitrate: bitrate))
        // Starts its timestamps somewhere no one can guess, as RFC 3550 asks.
        state.withLock { $0.time = UInt32.random(in: 0...UInt32.max) }
    }

    var sending: Bool {
        get { state.withLock { $0.sending } }
        set {
            state.withLock { state in
                if newValue && !state.sending { state.talkspurt = true }
                state.sending = newValue
            }
        }
    }

    /// The microphone's level, 0 to 1, while sending.
    var level: Float { state.withLock { $0.sending ? $0.level : 0 } }

    func setBitrate(_ bitrate: Int) {
        queue.async { [self] in encoder.withLock { $0.bitrate = bitrate } }
    }

    /// One frame from the microphone.
    func push(_ samples: [Float]) {
        let heard = frameLevel(of: samples)
        queue.async { [self] in
            let (sending, time, marker) = state.withLock { state in
                state.level = heard
                defer {
                    state.time &+= UInt32(Opus.frameSamples)
                    if state.sending { state.talkspurt = false }
                }
                return (state.sending, state.time, state.talkspurt)
            }
            guard sending, samples.count == Opus.frameSamples else { return }
            let packet = encoder.withLock { encoder in
                samples.withUnsafeBufferPointer { try? encoder.encode($0) }
            }
            guard let packet = packet ?? nil, let sealed = sframe.seal(packet) else { return }
            try? transport.send(Data(sealed), time: time, marker: marker)
        }
    }
}

/// One person this app hears: the frames of their stream, opened only as the leaf the
/// service says it is from (`SFrameReceiver`), in order, then decoded and played. A
/// frame that does not open is dropped and never reaches the decoder.
final class VoiceListener: Sendable {
    let peer: String
    let leaf: Int
    let ssrc: UInt32
    let receiver: SFrameReceiver
    private let frames: AsyncStream<[UInt8]>.Continuation
    private let task: Task<Void, Never>
    private let heard = Meter()
    /// The speaking gate and the stream's receive statistics (P4.3b's rings and drawer).
    private let gate = Speaking()
    private let stats = Mutex(ReceiveStats())

    init(peer: String, leaf: Int, ssrc: UInt32, store: SFrameKeyStore, audio: any VoiceAudio) throws {
        self.peer = peer
        self.leaf = leaf
        self.ssrc = ssrc
        let receiver = SFrameReceiver(store: store, from: leaf)
        self.receiver = receiver
        let decoder = try OpusDecoder()
        let (stream, continuation) = AsyncStream<[UInt8]>.makeStream(bufferingPolicy: .bufferingNewest(50))
        frames = continuation
        let heard = heard
        let gate = gate
        let name = peer
        task = Task.detached(priority: .userInitiated) {
            for await frame in stream {
                guard let opened = await receiver.open(frame), let samples = try? decoder.decode(opened) else {
                    continue
                }
                heard.set(frameLevel(of: samples))
                let loudness = rms(samples)
                let now = ProcessInfo.processInfo.systemUptime
                gate.heard(rms: loudness, now: now)
                audio.play(samples, stream: name)
            }
        }
    }

    /// The level of the last frame heard, 0 to 1, after decryption: the speaking ring.
    var level: Float { heard.value }

    /// Whether this person is speaking: a frame heard loud within the gate's hold.
    var speaking: Bool {
        let now = ProcessInfo.processInfo.systemUptime
        return gate.lit(at: now)
    }

    /// What has arrived on this stream, as RFC 3550 counts it.
    var received: ReceiveStats { stats.withLock { $0 } }

    func take(_ payload: Data) {
        frames.yield([UInt8](payload))
    }

    /// A packet arrived: counted, then handed on to be opened and played.
    func take(_ packet: VoicePacket) {
        let now = ProcessInfo.processInfo.systemUptime
        stats.withLock { $0.packet(sequence: packet.sequence, time: packet.time, arrival: now) }
        take(packet.payload)
    }

    func close() {
        frames.finish()
        task.cancel()
    }
}

/// A speaking gate that the decoding task feeds and the meter reads.
final class Speaking: Sendable {
    private let gate = Mutex(SpeakingGate())
    func heard(rms: Float, now: Double) { gate.withLock { _ = $0.update(rms: rms, now: now) } }
    func lit(at now: Double) -> Bool { gate.withLock { $0.lit(at: now) } }
}

/// A level that one thread sets and another reads.
final class Meter: Sendable {
    private let level = Mutex<Float>(0)
    var value: Float { level.withLock { $0 } }
    func set(_ value: Float) { level.withLock { $0 = value } }
}

/// Which listener a packet that arrives on the receive transport is for, by its stream.
final class VoiceRoutes: Sendable {
    private let listeners = Mutex<[UInt32: VoiceListener]>([:])

    func add(_ listener: VoiceListener) {
        listeners.withLock { $0[listener.ssrc] = listener }
    }

    func remove(ssrc: UInt32) {
        listeners.withLock { $0[ssrc] = nil }
    }

    func clear() {
        listeners.withLock { $0 = [:] }
    }

    /// Called on the transport's thread.
    func deliver(_ packet: VoicePacket) {
        listeners.withLock { $0[packet.ssrc] }?.take(packet)
    }
}
