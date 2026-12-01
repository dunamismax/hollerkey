import Foundation
import Testing
@testable import HollerKeyKit

/// This build's recorded session, which the server's tests replay (P4.3a,
/// `web/src/lib/server/api/app-sessions.spec.ts`, ported from RiverMind Poker's): a server
/// change that would break a build still served fails there, before it is deployed.
let appSessionFile = repository.appending(
    path: "web/src/lib/server/api/app-sessions/build-\(AppBuild.number).json")

/// Plays a fixed script through the app's own API client and room connection against a
/// real server (`ios/test.sh package` starts one), and records every request with its
/// answer and every frame on the room socket.
///
/// With `HOLLERKEY_RECORD_APP_SESSION=1` it writes the recording for `AppBuild.number`.
/// Otherwise it checks that the committed recording still holds what this build sends: the
/// same requests in the same order, and socket messages of the same kinds with the same
/// fields. A build that changes what it sends gets a new number and a new recording.
@MainActor
@Suite(.enabled(if: Server.from(environment: ProcessInfo.processInfo.environment) != nil,
                "HOLLERKEY_SERVER names no server"))
struct AppSessionRecordingTests {
    let server = Server.from(environment: ProcessInfo.processInfo.environment)!

    @Test func theRecordedSessionIsWhatThisBuildSends() async throws {
        let recorder = Recorder()
        let client = APIClient(server: server, session: MemorySessionStore(), transport: recorder.transport)

        // The console: the server's configuration, a guest, a new callsign, a channel.
        _ = try await client.config()
        let guest = try await client.startSession()
        recorder.name(guest.ref, as: "<ref>")
        recorder.name(guest.callsign, as: "<callsign>")
        let renamed = try await client.rename(nil)
        recorder.name(renamed.callsign, as: "<renamed>")
        let made = try await client.createRoom(CreateRoomRequest(mode: .walkieTalkie, persistent: false, floor: nil))
        recorder.name(made.room.id, as: "<room>")
        recorder.name(made.room.name, as: "<name>")
        recorder.name(made.invite.code, as: "<invite>")
        recorder.name(made.invite.path, as: "<invite-path>")

        // In the channel: the key pressed and let go, the floor's policy changed and back,
        // the host breaking in and letting go, a voice token asked for, and leaving.
        let connection = RoomConnection(client: client, makeSocket: recorder.sockets)
        connection.enter(invite: made.invite.code)
        await eventually(30) { connection.room != nil }
        connection.claimFloor()
        await eventually { recorder.count("floor.granted") == 1 && connection.room?.floor?.holder != nil }
        connection.releaseFloor()
        await eventually { connection.room?.floor?.holder == nil }
        connection.setFloor(.open, seconds: 30)
        await eventually { connection.room?.floor?.control == .open }
        connection.setFloor(.single, seconds: 60)
        await eventually { connection.room?.floor?.control == .single }
        connection.breakIn()
        await eventually { recorder.count("floor.granted") == 2 && connection.room?.floor?.holder != nil }
        connection.releaseFloor()
        await eventually { connection.room?.floor?.holder == nil }

        // Build 2 (P4.3b): the channel made a meeting, a hand raised and lowered, the room
        // locked and unlocked, its lobby on and off, everyone muted, and back to a channel.
        connection.setMode(.meeting)
        await eventually { connection.room?.mode == .meeting }
        connection.raiseHand(true)
        await eventually { connection.room?.hands.isEmpty == false }
        connection.raiseHand(false)
        await eventually { connection.room?.hands.isEmpty == true }
        connection.lock(true)
        await eventually { connection.room?.locked == true }
        connection.lock(false)
        await eventually { connection.room?.locked == false }
        connection.setLobby(true)
        await eventually { connection.room?.lobby == true }
        connection.setLobby(false)
        await eventually { connection.room?.lobby == false }
        connection.muteAll()
        connection.setMode(.walkieTalkie)
        await eventually { connection.room?.mode == .walkieTalkie }

        // Build 2 (P4.3c): the Invite Sheet's link for one person for 15 minutes, a channel
        // code for an hour, and the host's new link; the guest's mutes and blocks.
        let once = try await client.createInvite(
            room: made.room.id, CreateInviteRequest(expiresIn: 900, maxUses: 1, spoken: false))
        name(once, "once", in: recorder)
        let spoken = try await client.createInvite(
            room: made.room.id, CreateInviteRequest(expiresIn: 3600, maxUses: nil, spoken: true))
        name(spoken, "spoken", in: recorder)
        let fresh = try await client.rotateInvites(room: made.room.id)
        name(fresh, "fresh", in: recorder)
        _ = try await client.relations()

        // `ios/test.sh`'s server runs without a voice service, so this is refused (503);
        // the replay runs its rooms without one too.
        _ = try? await client.voiceGrant(room: made.room.id)
        connection.leave()
        await eventually { recorder.socketClosed }

        // Drop a Line, then Burn Identity.
        let line = try await client.dropALine()
        recorder.name(line.room.id, as: "<line>")
        recorder.name(line.room.name, as: "<line-name>")
        recorder.name(line.invite.code, as: "<line-invite>")
        recorder.name(line.invite.path, as: "<line-invite-path>")
        try await client.burn()

        let recording = recorder.document()
        if ProcessInfo.processInfo.environment["HOLLERKEY_RECORD_APP_SESSION"] == "1" {
            try FileManager.default.createDirectory(
                at: appSessionFile.deletingLastPathComponent(), withIntermediateDirectories: true)
            try Recorder.text(recording).write(to: appSessionFile, atomically: true, encoding: .utf8)
            return
        }
        let committed = try #require(
            try? JSONSerialization.jsonObject(with: Data(contentsOf: appSessionFile)) as? [String: Any],
            "no recording for build \(AppBuild.number): run HOLLERKEY_RECORD_APP_SESSION=1 ios/test.sh package")
        #expect(
            Recorder.requests(committed) == Recorder.requests(recording),
            "build \(AppBuild.number) sends other requests than its recording: give the build a new number and record it")
        #expect(
            Recorder.messageForms(committed) == Recorder.messageForms(recording),
            "build \(AppBuild.number) sends other socket messages than its recording: give the build a new number and record it")
    }
}

/// An invite's random values put by name: `<once>`, `<once-id>`, `<once-path>`, and its
/// spoken code `<once-spoken>` when it has one.
private func name(_ invite: InviteLink, _ label: String, in recorder: Recorder) {
    recorder.name(invite.code, as: "<\(label)>")
    recorder.name(invite.id, as: "<\(label)-id>")
    recorder.name(invite.path, as: "<\(label)-path>")
    if let spoken = invite.spoken { recorder.name(spoken, as: "<\(label)-spoken>") }
}

/// What the app sent and received, with the guest's, the rooms' and the invites' random
/// values put by name.
final class Recorder: @unchecked Sendable {
    private let lock = NSLock()
    private var names: [String: String] = [:]
    private var steps: [[String: Any]] = []
    private var sent: [Any] = []
    private var received: [Any] = []
    private var closed = false
    private var opened = false
    private let session: URLSession

    init() {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        configuration.urlCache = nil
        session = URLSession(configuration: configuration)
    }

    /// From now on `value` is written as `placeholder`, wherever a string or a path
    /// segment is exactly it.
    func name(_ value: String, as placeholder: String) {
        lock.withLock { names[value] = placeholder }
    }

    /// How many messages of `type` the socket has received.
    func count(_ type: String) -> Int {
        lock.withLock { received.filter { ($0 as? [String: Any])?["type"] as? String == type }.count }
    }

    var socketClosed: Bool { lock.withLock { closed } }

    var transport: Transport {
        { [self] request in
            let (data, response) = try await session.data(for: request)
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            var path = request.url!.path()
            if let query = request.url!.query() { path += "?" + query }
            // A request made while the socket is open notes how many frames the socket had
            // sent before it, so the replay sends them in the same order (build 2).
            let after: Int? = lock.withLock { opened && !closed ? sent.count : nil }
            var step: [String: Any] = [
                "request": [
                    "method": request.httpMethod ?? "GET",
                    "path": path,
                    "body": Self.parse(request.httpBody) ?? NSNull(),
                ],
                "status": status,
                "response": Self.parse(data) ?? NSNull(),
            ]
            if let after { step["after"] = after }
            lock.withLock { steps.append(step) }
            return (data, response)
        }
    }

    var sockets: SocketMaker {
        { [self] request in
            RecordingSocket(inner: URLSessionRoomSocket(request: request), path: request.url!.path(), recorder: self)
        }
    }

    /// A socket opened: its step goes where it opened among the requests.
    func didOpen(_ path: String) {
        lock.withLock {
            opened = true
            steps.append(["socket": path])
        }
    }

    func didSend(_ text: String) {
        guard let message = Self.parse(Data(text.utf8)) else { return }
        lock.withLock { sent.append(message) }
    }

    func didReceive(_ text: String) {
        guard let message = Self.parse(Data(text.utf8)) else { return }
        lock.withLock { received.append(message) }
    }

    func didClose() {
        lock.withLock { closed = true }
    }

    static func parse(_ data: Data?) -> Any? {
        guard let data, !data.isEmpty else { return nil }
        return try? JSONSerialization.jsonObject(with: data, options: .fragmentsAllowed)
    }

    /// The recording, every random value put by name. The one socket's frames go in its step.
    func document() -> [String: Any] {
        lock.withLock {
            let names = self.names
            func named(_ value: Any) -> Any {
                switch value {
                case let text as String: return names[text] ?? text
                case let list as [Any]: return list.map(named)
                case let object as [String: Any]: return object.mapValues(named)
                default: return value
                }
            }
            func namedPath(_ path: String) -> String {
                let parts = path.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false)
                let route = parts[0].split(separator: "/", omittingEmptySubsequences: false)
                    .map { names[String($0)] ?? String($0) }.joined(separator: "/")
                return parts.count > 1 ? "\(route)?\(parts[1])" : route
            }
            let written: [Any] = steps.map { step in
                if step["socket"] != nil {
                    return ["socket": step["socket"]!, "sent": named(sent), "received": named(received)]
                }
                var request = step["request"] as! [String: Any]
                request["path"] = namedPath(request["path"] as! String)
                request["body"] = named(request["body"]!)
                var written: [String: Any] = ["request": request, "status": step["status"]!, "response": named(step["response"]!)]
                if let after = step["after"] { written["after"] = after }
                return written
            }
            return ["build": AppBuild.number, "steps": written]
        }
    }

    /// The recording as the file holds it: one step, and one socket frame, a line.
    static func text(_ document: [String: Any]) throws -> String {
        func line(_ value: Any) throws -> String {
            String(decoding: try JSONSerialization.data(
                withJSONObject: value, options: [.sortedKeys, .fragmentsAllowed, .withoutEscapingSlashes]), as: UTF8.self)
        }
        var lines = [
            #"{"note":"The iPhone and iPad app's session, recorded by ios/HollerKeyKit/Tests/HollerKeyKitTests/AppSessionRecordingTests.swift (HOLLERKEY_RECORD_APP_SESSION=1 ios/test.sh package). Replayed by app-sessions.spec.ts. Do not edit.","#,
            #""build":\#(document["build"]!),"#,
            #""steps":["#,
        ]
        let steps = document["steps"] as! [[String: Any]]
        for (index, step) in steps.enumerated() {
            let comma = index == steps.count - 1 ? "" : ","
            if let socket = step["socket"] {
                let sent = try (step["sent"] as! [Any]).map(line).joined(separator: ",\n")
                let received = try (step["received"] as! [Any]).map(line).joined(separator: ",\n")
                lines.append(#"{"socket":\#(try line(socket)),"sent":[\#n\#(sent)\#n],"received":[\#n\#(received)\#n]}\#(comma)"#)
            } else {
                lines.append(try line(step) + comma)
            }
        }
        lines.append("]}")
        return lines.joined(separator: "\n") + "\n"
    }

    /// Every request in order, with its body, and where the socket opened.
    static func requests(_ document: [String: Any]) -> [String] {
        (document["steps"] as? [[String: Any]] ?? []).map { step in
            if let socket = step["socket"] as? String { return "socket \(socket)" }
            let request = step["request"] as? [String: Any] ?? [:]
            let body = request["body"].flatMap { $0 is NSNull ? nil : try? line($0) } ?? ""
            return "\(request["method"] ?? "") \(request["path"] ?? "") \(body)"
        }
    }

    /// Each kind of socket message sent, with its fields and their JSON types.
    static func messageForms(_ document: [String: Any]) -> Set<String> {
        var forms = Set<String>()
        for step in document["steps"] as? [[String: Any]] ?? [] {
            for case let message as [String: Any] in step["sent"] as? [Any] ?? [] {
                let fields = message.keys.sorted().map { "\($0):\(kind(message[$0]!))" }
                forms.insert("\(message["type"] ?? "?") \(fields.joined(separator: ","))")
            }
        }
        return forms
    }

    private static func kind(_ value: Any) -> String {
        switch value {
        case is NSNull: "null"
        case let number as NSNumber where CFGetTypeID(number) == CFBooleanGetTypeID(): "boolean"
        case is NSNumber: "number"
        case is String: "string"
        case is [Any]: "array"
        default: "object"
        }
    }

    private static func line(_ value: Any) throws -> String {
        String(decoding: try JSONSerialization.data(withJSONObject: value, options: [.sortedKeys, .fragmentsAllowed]), as: UTF8.self)
    }
}

/// A room socket that tells the recorder every frame it carries.
final class RecordingSocket: RoomSocket, @unchecked Sendable {
    let inner: any RoomSocket
    let path: String
    let recorder: Recorder

    init(inner: any RoomSocket, path: String, recorder: Recorder) {
        self.inner = inner
        self.path = path
        self.recorder = recorder
    }

    func open() async throws {
        try await inner.open()
        recorder.didOpen(path)
    }

    func send(_ text: String) async throws {
        recorder.didSend(text)
        try await inner.send(text)
    }

    func receive() async throws -> String {
        let text = try await inner.receive()
        recorder.didReceive(text)
        return text
    }

    func close() {
        inner.close()
        recorder.didClose()
    }

    var closeCode: Int? { inner.closeCode }
}
