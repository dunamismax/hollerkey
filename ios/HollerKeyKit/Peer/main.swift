// The app's voice on this Mac, for the voice checks (P5.3): `VoiceSession`, the
// engine the iPhone and iPad app runs, joining a room's voice on a real voice
// service beside browsers (web/voice/check/native.check.ts). In place of a
// microphone it sends a tone, and in place of a speaker it measures what it
// hears from each person: frames, level, loudest frequency. It prints one JSON
// line when it has joined and one report when it is done.
//
//   hollerkey-voice-peer URL ROOM TOKEN MEMBERS SECONDS HZ [LINK_SECRET]
//
// MEMBERS is the room's members as `member:publicRef` joined by `,`. HZ 0 joins
// listening only. LINK_SECRET is a Room Secret in base64url, as after `#k=`.
// A debug build: it reaches the session through `@testable import`.
import Foundation
import Synchronization
import HollerKeyMLS
@testable import HollerKeyKit

// One line at a time to the check, not when the buffer fills.
setvbuf(stdout, nil, _IOLBF, 0)
let arguments = CommandLine.arguments
guard arguments.count >= 7, let url = URL(string: arguments[1]), let seconds = Double(arguments[5]),
      let hz = Double(arguments[6])
else {
    FileHandle.standardError.write(Data("usage: hollerkey-voice-peer URL ROOM TOKEN MEMBERS SECONDS HZ [LINK_SECRET]\n".utf8))
    exit(2)
}
let members = arguments[4].split(separator: ",").compactMap { one -> LeafIdentity? in
    guard let colon = one.firstIndex(of: ":"), let member = Int(one[..<colon]) else { return nil }
    return LeafIdentity(publicRef: String(one[one.index(after: colon)...]), member: member)
}

/// A tone for a microphone, and a meter for a speaker.
final class CheckAudio: VoiceAudio {
    struct Stream {
        var frames = 0
        var squares = 0.0
        var samples = 0
        // The last second of what was heard, for its loudest frequency.
        var recent: [Float] = []
    }

    let hz: Double
    private let streams = Mutex<[String: Stream]>([:])
    private let timer = Mutex<DispatchSourceTimer?>(nil)

    init(hz: Double) { self.hz = hz }

    func startCapture(_ frame: @escaping @Sendable ([Float]) -> Void) throws {
        let hz = self.hz
        let source = DispatchSource.makeTimerSource(queue: DispatchQueue(label: "check.tone", qos: .userInteractive))
        var phase = 0.0
        source.schedule(deadline: .now(), repeating: .milliseconds(20), leeway: .milliseconds(1))
        source.setEventHandler {
            var samples = [Float](repeating: 0, count: Opus.frameSamples)
            for n in samples.indices {
                samples[n] = Float(sin(phase) * 0.3)
                phase += 2 * .pi * hz / Opus.sampleRate
            }
            phase = phase.truncatingRemainder(dividingBy: 2 * .pi)
            frame(samples)
        }
        source.resume()
        timer.withLock { $0?.cancel(); $0 = source }
    }

    func stopCapture() {
        timer.withLock { $0?.cancel(); $0 = nil }
    }

    func play(_ samples: [Float], stream: String) {
        streams.withLock { streams in
            var one = streams[stream] ?? Stream()
            one.frames += 1
            one.samples += samples.count
            for sample in samples { one.squares += Double(sample * sample) }
            one.recent.append(contentsOf: samples)
            if one.recent.count > 48_000 { one.recent.removeFirst(one.recent.count - 48_000) }
            streams[stream] = one
        }
    }

    func endStream(_ stream: String) {}

    var heard: [String: Stream] { streams.withLock { $0 } }
}

/// The loudest frequency from 100 Hz to 4 kHz, in 5 Hz steps.
func peak(_ samples: [Float]) -> Double? {
    guard samples.count >= 9600 else { return nil }
    var best = (hz: 0.0, power: 0.0)
    for hz in stride(from: 100.0, through: 4000.0, by: 5.0) {
        var re = 0.0, im = 0.0
        let step = 2 * Double.pi * hz / Opus.sampleRate
        for (n, sample) in samples.enumerated() {
            re += Double(sample) * cos(step * Double(n))
            im += Double(sample) * sin(step * Double(n))
        }
        let power = re * re + im * im
        if power > best.power { best = (hz, power) }
    }
    return best.hz
}

func json(_ value: Any) -> String {
    String(decoding: try! JSONSerialization.data(withJSONObject: value, options: [.sortedKeys]), as: UTF8.self)
}

let audio = CheckAudio(hz: hz)
let psk: VoiceRoomPsk?
if arguments.count > 7, case let .secret(bytes) = RoomSecretFragment(hash: "k=\(arguments[7])") {
    psk = try VoiceRoomPsk.link(room: arguments[2], secret: Data(bytes))
} else {
    psk = nil
}
var options = VoiceSession.Options(
    request: URLRequest(url: url), room: arguments[2], token: arguments[3], psk: psk, members: members,
    microphone: hz > 0, sending: hz > 0, status: VoicePeerStatus(muted: false, deafened: false, listening: hz > 0 ? nil : true),
    deafened: false, bitrate: Opus.defaultBitrate)
if ProcessInfo.processInfo.environment["VOICE_DEBUG"] != nil {
    options.log = { line in FileHandle.standardError.write(Data("[app] \(line)\n".utf8)) }
}
var closedWith: Int?
let session: VoiceSession
do {
    session = try await VoiceSession.join(options, socket: URLSessionRoomSocket(request: options.request), audio: audio)
} catch {
    print(json(["error": "\(error)"]))
    exit(1)
}
session.onClose = { code in closedWith = code }
print(json(["joined": true, "leaf": session.leaf ?? -1, "epoch": Int(session.epoch?.epoch ?? 0)]))
try await Task.sleep(for: .seconds(seconds))

let heard = audio.heard
let roster = session.people
var report: [[String: Any]] = []
for (member, level, tally) in session.heard {
    let person = roster.first { $0.member == member }
    let stream = person.flatMap { heard[$0.peer] } ?? Stream()
    report.append([
        "member": member ?? -1,
        "frames": tally.frames,
        "refused": Dictionary(uniqueKeysWithValues: tally.refused.map { ($0.key.rawValue, $0.value) }),
        "waited": tally.waited,
        "decoded": stream.frames,
        "rms": stream.samples > 0 ? (stream.squares / Double(stream.samples)).squareRoot() : 0,
        "peakHz": peak(stream.recent) ?? 0,
        "level": Double(level),
    ])
}
typealias Stream = CheckAudio.Stream
let sent = session.sendTally
let received = VoiceTelemetry.received(session.received)
print(
    json([
        "leaf": session.leaf ?? -1,
        "epoch": Int(session.epoch?.epoch ?? 0),
        "membersOk": session.epoch?.check.ok ?? false,
        // The safety code the app shows for this epoch (P4.3a).
        "code": session.authenticator.map { VoiceCode.code(for: $0) } ?? [],
        "reached": session.reached,
        "iceRestarts": session.iceRestarts,
        "closed": closedWith ?? 0,
        "sent": ["frames": sent?.frames ?? 0, "unsent": sent?.unsent ?? 0],
        "heard": report,
        "people": roster.map { ["member": $0.member, "sending": $0.sending] },
        // The speaking rings and the telemetry drawer's figures (P4.3b), as the app has them.
        "speaking": session.speaking.sorted(),
        "loss": received.loss ?? -1,
        "jitterMs": received.jitter ?? -1,
    ]))
session.close()
exit(0)
