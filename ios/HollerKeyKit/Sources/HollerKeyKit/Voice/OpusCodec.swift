import AVFoundation

/// Opus for the app's voice (P5.3), on Apple's own codec through `AVAudioConverter`:
/// 48 kHz mono, one 20 ms frame (960 samples) a packet, as docs/voice.md sets it.
/// What it makes is plain Opus (RFC 6716) that every browser decodes, and it decodes
/// what browsers send. Neither half is thread-safe: each lives on one queue.
public enum Opus {
    public static let sampleRate = 48_000.0
    /// Samples in one 20 ms frame.
    public static let frameSamples = 960
    /// The bitrates a person may choose (settings.ts): 24, 48, 64 and 96 kbps.
    public static let bitrates = [24_000, 48_000, 64_000, 96_000]
    public static let defaultBitrate = 64_000
    /// Opus's payload type, as the voice service's Router names it (media.ts).
    public static let payloadType = 111

    static let pcm = AVAudioFormat(
        commonFormat: .pcmFormatFloat32, sampleRate: sampleRate, channels: 1, interleaved: false)!

    static let opus: AVAudioFormat = {
        var description = AudioStreamBasicDescription(
            mSampleRate: sampleRate, mFormatID: kAudioFormatOpus, mFormatFlags: 0, mBytesPerPacket: 0,
            mFramesPerPacket: UInt32(frameSamples), mBytesPerFrame: 0, mChannelsPerFrame: 1, mBitsPerChannel: 0,
            mReserved: 0)
        return AVAudioFormat(streamDescription: &description)!
    }()
}

public struct OpusError: Error, Equatable, CustomStringConvertible {
    public var description: String
}

/// Encodes 20 ms frames of 48 kHz mono samples into Opus packets.
public final class OpusEncoder {
    private let converter: AVAudioConverter
    private let input: AVAudioPCMBuffer
    private let output: AVAudioCompressedBuffer

    public init(bitrate: Int = Opus.defaultBitrate) throws {
        guard let converter = AVAudioConverter(from: Opus.pcm, to: Opus.opus) else {
            throw OpusError(description: "this device has no Opus encoder")
        }
        self.converter = converter
        input = AVAudioPCMBuffer(pcmFormat: Opus.pcm, frameCapacity: AVAudioFrameCount(Opus.frameSamples))!
        output = AVAudioCompressedBuffer(
            format: Opus.opus, packetCapacity: 1, maximumPacketSize: max(converter.maximumOutputPacketSize, 1500))
        self.bitrate = bitrate
    }

    /// The average bitrate, which takes effect from the next frame.
    public var bitrate: Int {
        get { converter.bitRate }
        set {
            let allowed = converter.applicableEncodeBitRates?.map(\.intValue) ?? [newValue]
            converter.bitRate = allowed.min { abs($0 - newValue) < abs($1 - newValue) } ?? newValue
        }
    }

    /// One packet from one frame of exactly `Opus.frameSamples` samples, or nil when
    /// the encoder gave none.
    public func encode(_ samples: UnsafeBufferPointer<Float>) throws -> [UInt8]? {
        guard samples.count == Opus.frameSamples, let channel = input.floatChannelData?[0] else {
            throw OpusError(description: "a frame is \(Opus.frameSamples) samples")
        }
        channel.update(from: samples.baseAddress!, count: samples.count)
        input.frameLength = AVAudioFrameCount(samples.count)
        output.packetCount = 0
        output.byteLength = 0
        let feed = OneBuffer(input)
        var error: NSError?
        let status = converter.convert(to: output, error: &error) { _, status in feed.next(status) }
        if status == .error { throw OpusError(description: error?.localizedDescription ?? "Opus encoding failed") }
        guard output.packetCount > 0, output.byteLength > 0 else { return nil }
        return Array(UnsafeRawBufferPointer(start: output.data, count: Int(output.byteLength)))
    }
}

/// Decodes Opus packets into 48 kHz mono samples.
public final class OpusDecoder {
    private let converter: AVAudioConverter
    private let output: AVAudioPCMBuffer

    public init() throws {
        guard let converter = AVAudioConverter(from: Opus.opus, to: Opus.pcm) else {
            throw OpusError(description: "this device has no Opus decoder")
        }
        self.converter = converter
        // The longest Opus packet is 120 ms.
        output = AVAudioPCMBuffer(pcmFormat: Opus.pcm, frameCapacity: AVAudioFrameCount(Opus.frameSamples * 6))!
    }

    /// The samples of one packet: 960 for a 20 ms one (fewer for the very first, whose
    /// start the decoder skips).
    public func decode(_ packet: [UInt8]) throws -> [Float] {
        guard !packet.isEmpty else { return [] }
        let input = AVAudioCompressedBuffer(format: Opus.opus, packetCapacity: 1, maximumPacketSize: packet.count)
        packet.withUnsafeBytes { input.data.copyMemory(from: $0.baseAddress!, byteCount: packet.count) }
        input.byteLength = UInt32(packet.count)
        input.packetCount = 1
        input.packetDescriptions?[0] = AudioStreamPacketDescription(
            mStartOffset: 0, mVariableFramesInPacket: 0, mDataByteSize: UInt32(packet.count))
        output.frameLength = 0
        let feed = OneBuffer(input)
        var error: NSError?
        let status = converter.convert(to: output, error: &error) { _, status in feed.next(status) }
        if status == .error { throw OpusError(description: error?.localizedDescription ?? "Opus decoding failed") }
        guard let channel = output.floatChannelData?[0] else { return [] }
        return Array(UnsafeBufferPointer(start: channel, count: Int(output.frameLength)))
    }
}

/// Hands a converter its one input buffer, once, then says there is no more for now. The
/// converter's input block is `@Sendable` in Xcode 26's SDK (CI's), so it captures this
/// and never a mutable flag or a buffer of its own (run 46554270303's warnings); the block
/// runs inside `convert`, on the caller's thread, before `convert` returns.
final class OneBuffer: @unchecked Sendable {
    private var buffer: AVAudioBuffer?

    init(_ buffer: AVAudioBuffer) { self.buffer = buffer }

    func next(_ status: UnsafeMutablePointer<AVAudioConverterInputStatus>) -> AVAudioBuffer? {
        guard let buffer else {
            status.pointee = .noDataNow
            return nil
        }
        self.buffer = nil
        status.pointee = .haveData
        return buffer
    }
}
