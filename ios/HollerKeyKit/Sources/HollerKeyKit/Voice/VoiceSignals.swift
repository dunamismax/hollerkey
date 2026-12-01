import Foundation

/// The app's end of voice signalling v1 (web/src/lib/voice/signalling-client.ts, P5.3):
/// requests over the `/voice` socket, each answered under its own `id` in the order
/// asked, and the service's notices, handed on in the order they came.
///
/// It sends no `Origin`: a browser always sends one, and the voice service admits a
/// handshake without one, as the API and `/ws` do (docs/voice.md). The voice token in
/// `hello` is what lets the app in.
@MainActor
final class VoiceSignals {
    private let socket: any RoomSocket
    private var next = 1
    private var waiting: [Int: CheckedContinuation<VoiceAnswer, any Error>] = [:]
    private var reader: Task<Void, Never>?
    private(set) var closed = false

    /// A notice from the service, in order.
    var onNotice: ((VoiceNotice) -> Void)?
    /// The socket closed, with the server's close code (1006 when it gave none).
    var onClose: ((Int) -> Void)?

    init(socket: any RoomSocket) {
        self.socket = socket
    }

    /// Opens the socket and starts reading it.
    func open() async throws {
        try await socket.open()
        reader = Task { [weak self, socket] in
            while true {
                let text: String
                do {
                    text = try await socket.receive()
                } catch {
                    self?.ended()
                    return
                }
                self?.heard(text)
            }
        }
    }

    /// Asks the service, and waits for its answer: the response, or `VoiceRefusal`.
    func request<Request: VoiceRequest>(_ request: Request) async throws -> Request.Response {
        guard !closed else { throw VoiceSignalsClosed(code: socket.closeCode ?? 1006) }
        let id = next
        next += 1
        let text = String(decoding: try JSONEncoder().encode(VoiceEnvelope(id: id, request: request)), as: UTF8.self)
        let answer = try await withCheckedThrowingContinuation { continuation in
            waiting[id] = continuation
            Task { [socket] in
                do {
                    try await socket.send(text)
                } catch {
                    self.fail(id, error)
                }
            }
        }
        return try answer.response(to: Request.self)
    }

    func close() {
        socket.close()
        ended()
    }

    private func fail(_ id: Int, _ error: any Error) {
        waiting.removeValue(forKey: id)?.resume(throwing: error)
    }

    private func heard(_ text: String) {
        guard let message = try? JSONDecoder().decode(VoiceServerMessage.self, from: Data(text.utf8)) else { return }
        switch message {
        case let .answer(answer):
            waiting.removeValue(forKey: answer.id)?.resume(returning: answer)
        case let .notice(notice):
            onNotice?(notice)
        }
    }

    private func ended() {
        guard !closed else { return }
        closed = true
        reader?.cancel()
        let code = socket.closeCode ?? 1006
        let error = VoiceSignalsClosed(code: code)
        for continuation in waiting.values { continuation.resume(throwing: error) }
        waiting = [:]
        onClose?(code)
    }
}

/// The socket closed before an answer came.
struct VoiceSignalsClosed: Error, Equatable {
    var code: Int
}

/// The epoch an MLS commit was made in, read from its RFC 9420 encoding, or nil for
/// anything that is not a public message carrying a commit (group.ts's `commitEpoch`).
func commitEpoch(_ bytes: [UInt8]) -> UInt64? {
    var at = 0
    func take(_ count: Int) -> ArraySlice<UInt8>? {
        guard count >= 0, at + count <= bytes.count else { return nil }
        defer { at += count }
        return bytes[at..<at + count]
    }
    func number(_ count: Int) -> UInt64? {
        take(count)?.reduce(0) { $0 << 8 | UInt64($1) }
    }
    // RFC 9420 section 2.1.2's variable-length integer.
    func varint() -> Int? {
        guard let first = number(1) else { return nil }
        switch first >> 6 {
        case 0: return Int(first & 0x3f)
        case 1: return number(1).map { Int((first & 0x3f) << 8 | $0) }
        case 2: return number(3).map { Int((first & 0x3f) << 24 | $0) }
        default: return nil
        }
    }
    // MLSMessage: version mls10, wire format mls_public_message.
    guard number(2) == 1, number(2) == 1 else { return nil }
    // FramedContent: group_id, epoch, sender, authenticated_data, content_type.
    guard let groupId = varint(), take(groupId) != nil, let epoch = number(8), let sender = number(1) else { return nil }
    switch sender {
    case 1, 2: guard take(4) != nil else { return nil }
    case 3, 4: break
    default: return nil
    }
    guard let data = varint(), take(data) != nil, let contentType = number(1) else { return nil }
    return contentType == 3 ? epoch : nil
}
