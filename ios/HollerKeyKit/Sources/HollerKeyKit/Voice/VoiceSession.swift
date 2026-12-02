import Darwin
import Foundation
import HollerKeyMLS

/// One connection of the app to a room's voice (P5.3): the port of room.ts's
/// `VoiceSession`, over voice signalling v1, with the native pieces in place of the
/// page's. It joins the room's MLS group (`VoiceMember`, mls-rs), with the Room Secret's
/// PSK when the room has one; keys every frame from each epoch (`SFrameEpochs`); and
/// carries the audio over two str0m transports (`VoiceTransport`), every frame sealed
/// before it leaves and opened, as the leaf the service says it is from, before it plays.
///
/// The group's rules are the page's (docs/voice.md): make the group or join it by
/// external commit, starting again from the GroupInfo a refusal names; apply what the
/// service passes on, in order, taking each epoch's key at once; commit the removals the
/// service proposes when it is this member's turn; refuse to the service a newcomer's
/// commit made in this epoch that this member cannot apply. Audio is sent only once in
/// the group, and only while sending is on.
///
/// A transport that loses its path starts ICE again under new credentials; one not back
/// within `iceGiveUp` ends the session (`gaveUp`), as does one that never connects
/// within `connectTimeout`. `NativeVoice` makes a new session after a session ends for a
/// reason a room comes back from.
@MainActor
final class VoiceSession {
    struct Options {
        /// The `/voice` handshake, from `APIClient.webSocketRequest`.
        var request: URLRequest
        var room: String
        var token: String
        var psk: VoiceRoomPsk?
        var members: [LeafIdentity]
        /// Joins with the microphone; false to listen only.
        var microphone: Bool
        var sending: Bool
        var status: VoicePeerStatus
        var deafened: Bool
        var bitrate: Int
        var commitTurn: Duration = .milliseconds(1000)
        var iceGiveUp: Duration = .milliseconds(3000)
        var connectTimeout: Duration = .milliseconds(10_000)
        /// Where the session says what went wrong (room.ts's `log`): never a room id,
        /// token or key, only what failed.
        var log: (@MainActor (String) -> Void)?
    }

    /// Someone else in the group, by this app's own copy of its tree, with what the
    /// service says of their socket.
    struct Person: Equatable {
        var peer: String
        var leaf: Int
        var publicRef: String
        var member: Int
        var sending: Bool
        var muted: Bool
        var deafened: Bool
    }

    private var options: Options
    private let signals: VoiceSignals
    private let audio: any VoiceAudio
    private let welcome: VoiceHelloResponse
    private let store = SFrameKeyStore()
    private let epochs: SFrameEpochs
    private let routes = VoiceRoutes()
    private var member: VoiceMember?
    private var send: (id: String, transport: VoiceTransport)?
    private var recv: (id: String, transport: VoiceTransport)?
    private var sender: VoiceSender?
    private var producer: String?
    private var producerPaused = true
    private var listeners: [String: (consumer: String, listener: VoiceListener)] = [:]
    private var peers: [String: VoicePeerInfo] = [:]
    private var queue: Task<Void, Never>?
    private var commitTimer: Task<Void, Never>?
    private var recovering: [String: Task<Void, Never>] = [:]
    private var connected: Set<String> = []
    private(set) var closed = false
    private var silenced: Int?

    /// Whether audio ever reached the media server on this session, and whether the
    /// session ended itself because a transport did not come back.
    private(set) var reached = false
    private(set) var gaveUp = false
    private(set) var iceRestarts = 0
    private(set) var epoch: SFrameEpochs.Epoch?
    /// The epoch authenticator, for the safety code.
    private(set) var authenticator: [UInt8]?
    private(set) var refusedCommits = 0

    /// The session ended (a code from `VoiceSignalling.Close`, or 1000 when closed here).
    var onClose: ((Int) -> Void)?
    /// Someone came, went, started or stopped sending, or the epoch changed.
    var onChange: (() -> Void)?
    /// The check of the group's leaves against the room's members changed by itself.
    var onCheck: ((GroupCheck) -> Void)?

    private init(options: Options, signals: VoiceSignals, welcome: VoiceHelloResponse, audio: any VoiceAudio) {
        self.options = options
        self.signals = signals
        self.welcome = welcome
        self.audio = audio
        epochs = SFrameEpochs(store: store)
        epochs.members(options.members)
        silenced = welcome.silenced
        for peer in welcome.peers { peers[peer.peer] = peer }
        epochs.onCheck = { [weak self] check in
            guard let self, !self.closed else { return }
            self.epoch = self.epochs.latest
            self.onCheck?(check)
            self.onChange?()
        }
    }

    /// Opens the socket, says hello and joins: the group, the transports, the producer,
    /// everyone already sending. A join that fails throws, and closes what it opened.
    static func join(_ options: Options, socket: any RoomSocket, audio: any VoiceAudio) async throws -> VoiceSession {
        let signals = VoiceSignals(socket: socket)
        try await signals.open()
        let welcome: VoiceHelloResponse
        do {
            welcome = try await signals.request(
                VoiceHelloRequest(v: VoiceSignalling.protocolVersion, room: options.room, token: options.token))
        } catch {
            signals.close()
            throw error
        }
        let session = VoiceSession(options: options, signals: signals, welcome: welcome, audio: audio)
        var closedWith: Int?
        signals.onNotice = { [weak session] notice in session?.later { try await session?.notice(notice) } }
        options.log?("voice: in, \(welcome.groupInfo == nil ? "making" : "joining") the group, \(welcome.peers.count) others")
        signals.onClose = { [weak session] code in
            options.log?("voice: the service closed the connection (\(code))")
            closedWith = code
            guard let session else { return }
            session.shut()
            session.onClose?(code)
        }
        do {
            try await session.later { try await session.start() }.value
        } catch {
            session.close()
            if let closedWith { throw VoiceSignalsClosed(code: closedWith) }
            throw error
        }
        if let closedWith { throw VoiceSignalsClosed(code: closedWith) }
        return session
    }

    // MARK: - What the room screen reads

    var leaf: Int? { member?.leaf }

    /// Everyone else in this app's group, as the page's `people`.
    var people: [Person] {
        guard let member else { return [] }
        let mine = member.leaf
        var people: [Person] = []
        for leaf in member.roster where leaf.leaf != mine {
            guard let identity = leaf.identity else { continue }
            let peer = peers.values.first { $0.leaf == leaf.leaf }
            people.append(
                Person(
                    peer: peer?.peer ?? "", leaf: leaf.leaf, publicRef: identity.publicRef, member: identity.member,
                    sending: peer?.producer != nil && peer?.listening != true, muted: peer?.muted ?? false,
                    deafened: peer?.deafened ?? false))
        }
        return people.filter { one in
            !one.peer.isEmpty || !people.contains { $0 != one && $0.member == one.member }
        }
    }

    /// The microphone's level while sending, 0 to 1.
    var level: Float { sender?.level ?? 0 }

    /// Each person heard, by their room member number, with their level after decryption.
    var heard: [(member: Int?, level: Float, tally: SFrameTally)] {
        let roster = member?.roster ?? []
        return listeners.values.map { entry in
            let identity = roster.first { $0.leaf == entry.listener.leaf }?.identity
            return (identity?.member, entry.listener.level, entry.listener.receiver.tally)
        }
    }

    var sendTally: SFrameTally? { sender?.sframe.tally }

    /// The room member numbers of everyone heard speaking just now (the rings, P4.3b).
    var speaking: [Int] {
        let roster = member?.roster ?? []
        return listeners.values.compactMap { entry in
            guard entry.listener.speaking else { return nil }
            return roster.first { $0.leaf == entry.listener.leaf }?.identity?.member
        }
    }

    /// What has arrived on every stream heard (the telemetry drawer, P4.3b).
    var received: [ReceiveStats] { listeners.values.map { $0.listener.received } }

    /// Latest RTCP / STUN round-trip time in milliseconds from the active transports (P5.3b).
    var roundTripMs: Int? { send?.transport.roundTripMs ?? recv?.transport.roundTripMs }

    /// Active nominated transport protocol (`UDP` or `TCP`, P5.3b).
    var activeTransport: String {
        send?.transport.activeProtocol?.label ?? recv?.transport.activeProtocol?.label ?? "UDP"
    }

    // MARK: - What the person does

    /// Starts or stops sending: a walkie-talkie's key, or a mute. Starting asks the
    /// service first, which refuses one speaker too many (`too-many`); the app then
    /// stays silent. Stopping stops here at once, then at the service.
    func setSending(_ on: Bool) async throws {
        options.sending = on
        try await later { try await self.pause(!on || !self.options.microphone) }.value
    }

    func setStatus(_ status: VoicePeerStatus) {
        options.status = status
        later { _ = try await self.signals.request(status) }
    }

    /// Hears nobody (every stream paused at the service), or everyone again.
    func deafen(_ on: Bool) {
        options.deafened = on
        later {
            for entry in self.listeners.values {
                if on {
                    _ = try await self.signals.request(VoiceConsumerPauseRequest(consumer: entry.consumer))
                } else {
                    _ = try await self.signals.request(VoiceConsumerResumeRequest(consumer: entry.consumer))
                }
            }
        }
    }

    func setBitrate(_ bitrate: Int) {
        options.bitrate = bitrate
        sender?.setBitrate(bitrate)
    }

    /// The room's members changed: someone was admitted, left or was kicked.
    func members(_ members: [LeafIdentity]) {
        options.members = members
        epochs.members(members)
        epoch = epochs.latest
    }

    func close() {
        options.log?("voice: leaving")
        shut()
        signals.close()
    }

    // MARK: - The order of things

    @discardableResult
    private func later(_ work: @escaping @MainActor () async throws -> Void) -> Task<Void, any Error> {
        let previous = queue
        let task = Task { @MainActor in
            await previous?.value
            guard !self.closed else { return }
            do {
                try await work()
            } catch {
                self.options.log?("voice: \(error)")
                throw error
            }
        }
        queue = Task { _ = await task.result }
        return task
    }

    private func shut() {
        guard !closed else { return }
        closed = true
        commitTimer?.cancel()
        for timer in recovering.values { timer.cancel() }
        recovering = [:]
        epochs.close()
        audio.stopCapture()
        for entry in listeners.values {
            entry.listener.close()
            audio.endStream(entry.listener.peer)
        }
        listeners = [:]
        routes.clear()
        send?.transport.close()
        recv?.transport.close()
        sender = nil
    }

    private func start() async throws {
        recv = try await transport(.init(rawValue: "recv"))
        if options.microphone { send = try await transport(.init(rawValue: "send")) }
        try await joinGroup(welcome.groupInfo)
        try await produce()
        if options.status.muted || options.status.deafened || options.status.listening == true {
            _ = try await signals.request(options.status)
        }
        for peer in peers.values { try await consume(peer) }
        onChange?()
    }

    // MARK: - Transports

    private func transport(_ direction: VoiceTransportCreateRequestDirection) async throws -> (
        id: String, transport: VoiceTransport
    ) {
        let info = try await signals.request(VoiceTransportCreateRequest(direction: direction))
        let remote = try Self.remote(info)
        let routes = self.routes
        let id = info.transport
        let isRecv = direction.rawValue == "recv"
        let made = try VoiceTransport(
            remote: remote,
            packet: { packet in if isRecv { routes.deliver(packet) } },
            state: { [weak self] state in Task { @MainActor in self?.transportState(id, state) } })
        let dtls: JSONValue = .object([
            "role": .string("client"),
            "fingerprints": .array([
                .object(["algorithm": .string("sha-256"), "value": .string(made.localFingerprint)])
            ]),
        ])
        _ = try await signals.request(VoiceTransportConnectRequest(transport: id, dtlsParameters: dtls))
        watchConnecting(id)
        return (id, made)
    }

    /// The media server's side of a transport, from `transport.create`'s answer: its UDP
    /// and passive TCP candidates best first (synthesized through `getaddrinfo` for IPv6/NAT64
    /// networks, P5.3b), and its sha-256 fingerprint.
    static func remote(
        _ info: VoiceTransportInfo,
        resolve: (String, Int, Bool) -> [String] = synthesizeAddresses
    ) throws -> VoiceTransportRemote {
        guard let ufrag = info.iceParameters["usernameFragment"]?.string,
              let password = info.iceParameters["password"]?.string
        else { throw VoiceJoinError.badAnswer("ICE parameters") }
        let raw = info.iceCandidates.compactMap { candidate -> (isTcp: Bool, priority: Double, host: String, port: Int)? in
            guard let proto = candidate["protocol"]?.string, proto == "udp" || proto == "tcp",
                  let address = candidate["address"]?.string ?? candidate["ip"]?.string,
                  case let .number(port)? = candidate["port"] else { return nil }
            if proto == "tcp", let tcpType = candidate["tcpType"]?.string, tcpType != "passive" {
                return nil
            }
            var priority = 0.0
            if case let .number(value)? = candidate["priority"] { priority = value }
            return (proto == "tcp", priority, address, Int(port))
        }
        // UDP candidates first (highest priority first), then passive TCP fallback candidates.
        let ordered = raw.sorted { lhs, rhs in
            if lhs.isTcp != rhs.isTcp { return !lhs.isTcp }
            return lhs.priority > rhs.priority
        }
        var candidates: [String] = []
        for entry in ordered {
            let prefix = entry.isTcp ? "tcp" : "udp"
            for addr in resolve(entry.host, entry.port, entry.isTcp) {
                let formatted = "\(prefix) \(addr)"
                if !candidates.contains(formatted) { candidates.append(formatted) }
            }
        }
        guard !candidates.isEmpty else { throw VoiceJoinError.badAnswer("no ICE candidate") }
        guard case let .array(fingerprints)? = info.dtlsParameters["fingerprints"],
              let fingerprint = fingerprints.first(where: { $0["algorithm"]?.string == "sha-256" })?["value"]?.string
        else { throw VoiceJoinError.badAnswer("no sha-256 fingerprint") }
        return VoiceTransportRemote(
            usernameFragment: ufrag, password: password, candidates: candidates, fingerprint: fingerprint)
    }

    /// Resolves a server candidate through Darwin's `getaddrinfo` with `AF_UNSPEC` and no
    /// `AI_NUMERICHOST` (Apple TN2418 / RFC 7050), so on IPv6-only NAT64 networks (including
    /// Apple App Review) iOS synthesizes a reachable IPv6/NAT64 address from an announced IPv4
    /// candidate automatically.
    nonisolated static func synthesizeAddresses(host: String, port: Int, tcp: Bool) -> [String] {
        var hints = addrinfo()
        hints.ai_family = AF_UNSPEC
        hints.ai_socktype = tcp ? SOCK_STREAM : SOCK_DGRAM
        hints.ai_protocol = tcp ? IPPROTO_TCP : IPPROTO_UDP
        hints.ai_flags = 0

        var result: UnsafeMutablePointer<addrinfo>?
        let status = getaddrinfo(host, String(port), &hints, &result)
        defer { if let result { freeaddrinfo(result) } }

        var resolved: [String] = []
        if status == 0 {
            var cursor = result
            while let info = cursor?.pointee {
                if let formatted = formatSockAddr(info.ai_addr, family: info.ai_family, port: port),
                   !resolved.contains(formatted)
                {
                    resolved.append(formatted)
                }
                cursor = info.ai_next
            }
        }
        if resolved.isEmpty {
            let bracketed = host.contains(":") ? "[\(host)]:\(port)" : "\(host):\(port)"
            return [bracketed]
        }
        return resolved
    }

    private nonisolated static func formatSockAddr(_ addr: UnsafeMutablePointer<sockaddr>?, family: Int32, port: Int) -> String? {
        guard let addr else { return nil }
        var buffer = [CChar](repeating: 0, count: Int(INET6_ADDRSTRLEN))
        if family == AF_INET {
            var sin = addr.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { $0.pointee.sin_addr }
            guard inet_ntop(AF_INET, &sin, &buffer, socklen_t(buffer.count)) != nil else { return nil }
            let ip = String(decoding: buffer.prefix { $0 != 0 }.map { UInt8(bitPattern: $0) }, as: UTF8.self)
            return "\(ip):\(port)"
        }
        if family == AF_INET6 {
            var sin6 = addr.withMemoryRebound(to: sockaddr_in6.self, capacity: 1) { $0.pointee.sin6_addr }
            guard inet_ntop(AF_INET6, &sin6, &buffer, socklen_t(buffer.count)) != nil else { return nil }
            let ip = String(decoding: buffer.prefix { $0 != 0 }.map { UInt8(bitPattern: $0) }, as: UTF8.self)
            return "[\(ip)]:\(port)"
        }
        return nil
    }

    private func watchConnecting(_ id: String) {
        let wait = options.connectTimeout
        Task { @MainActor [weak self] in
            try? await Task.sleep(for: wait)
            guard let self, !self.closed, !self.connected.contains(id), !self.reached else { return }
            self.recover(id)
        }
    }

    private func transportState(_ id: String, _ state: VoiceTransportState) {
        guard !closed else { return }
        switch state {
        case .connected:
            options.log?("voice: a transport connected")
            connected.insert(id)
            reached = true
            recovering.removeValue(forKey: id)?.cancel()
        case .disconnected:
            options.log?("voice: a transport lost its path")
            connected.remove(id)
            recover(id)
        case .closed:
            options.log?("voice: a transport closed")
            connected.remove(id)
            recover(id)
        }
    }

    /// A transport lost its path: ICE starts again under new credentials, and a session
    /// whose transport is not back in time ends, to be made again.
    private func recover(_ id: String) {
        guard !closed, recovering[id] == nil else { return }
        let wait = options.iceGiveUp
        recovering[id] = Task { @MainActor [weak self] in
            try? await Task.sleep(for: wait)
            guard let self, !Task.isCancelled, !self.closed, !self.connected.contains(id) else { return }
            self.recovering[id] = nil
            self.options.log?("voice: the path to the media server did not come back")
            self.gaveUp = true
            self.signals.close()
        }
        later {
            guard self.recovering[id] != nil else { return }
            let answer = try await self.signals.request(VoiceTransportRestartRequest(transport: id))
            guard let ufrag = answer.iceParameters["usernameFragment"]?.string,
                  let password = answer.iceParameters["password"]?.string else { return }
            let transport = self.send?.id == id ? self.send?.transport : self.recv?.transport
            try transport?.restartIce(usernameFragment: ufrag, password: password)
            self.iceRestarts += 1
        }
    }

    /// The device moved to another network: both transports start ICE again at once.
    func networkChanged() {
        for id in [send?.id, recv?.id].compactMap(\.self) {
            connected.remove(id)
            recover(id)
        }
    }

    // MARK: - The group

    private func joinGroup(_ start: Base64?) async throws {
        guard let service = Data(base64Encoded: welcome.service), let group = Data(base64Encoded: welcome.group) else {
            throw VoiceJoinError.badAnswer("hello")
        }
        let identity = VoiceIdentity(publicRef: welcome.publicRef, member: welcome.member)
        var groupInfo = start
        for _ in 0..<10 {
            do {
                if let info = groupInfo {
                    guard let bytes = Data(base64Encoded: info) else { throw VoiceJoinError.badAnswer("GroupInfo") }
                    let candidate = try VoiceMember.join(
                        identity: identity, groupInfo: bytes, service: service, psk: options.psk)
                    _ = try await signals.request(
                        VoiceGroupCommitRequest(
                            commit: candidate.commit.base64EncodedString(),
                            groupInfo: candidate.groupInfo.base64EncodedString()))
                    try enter(candidate.member)
                } else {
                    let made = try VoiceMember.create(identity: identity, groupID: group, service: service, psk: options.psk)
                    _ = try await signals.request(VoiceGroupCreateRequest(groupInfo: made.groupInfo.base64EncodedString()))
                    try enter(made.member)
                }
                return
            } catch let refusal as VoiceRefusal {
                guard case let .some(info) = refusal.groupInfo else { throw refusal }
                groupInfo = info
            }
        }
        throw VoiceJoinError.badAnswer("could not join the voice group")
    }

    private func enter(_ member: VoiceMember) throws {
        self.member = member
        var key = [UInt8](try member.baseKey())
        let roster = member.roster.map { leaf in
            GroupLeaf(
                leaf: leaf.leaf,
                identity: leaf.identity.map { LeafIdentity(publicRef: $0.publicRef, member: $0.member) })
        }
        epoch = try epochs.advance(epoch: member.epoch, baseKey: &key, leaf: member.leaf, roster: roster)
        authenticator = (try? member.authenticator()).map { [UInt8]($0) }
        onChange?()
    }

    private func mls(_ message: [UInt8]) async throws {
        guard let member else { return }
        switch member.receive(Data(message)) {
        case .rejected:
            // A commit made in this member's own epoch that it cannot apply: the
            // service is told, and may go back to this epoch.
            if commitEpoch(message) == member.epoch {
                refusedCommits += 1
                _ = try await signals.request(VoiceGroupRefuseRequest(epoch: Int(member.epoch + 1)))
            }
            return
        case .removed:
            close()
            onClose?(VoiceSignalling.Close.removed)
            return
        case .commit:
            try enter(member)
        case .proposal:
            break
        }
        plan()
    }

    /// Whose turn it is to commit the removals waiting: now at rank 0, else after the
    /// members ahead have each had theirs.
    private func plan() {
        commitTimer?.cancel()
        commitTimer = nil
        guard let rank = member?.commitRank else { return }
        if rank == 0 {
            later { try await self.commit() }
            return
        }
        let wait = options.commitTurn * rank
        commitTimer = Task { @MainActor [weak self] in
            try? await Task.sleep(for: wait)
            guard !Task.isCancelled else { return }
            self?.later { try await self?.commit() }
        }
    }

    private func commit() async throws {
        guard let member, member.commitRank != nil else { return }
        let candidate = try member.commit()
        do {
            _ = try await signals.request(
                VoiceGroupCommitRequest(
                    commit: candidate.commit.base64EncodedString(), groupInfo: candidate.groupInfo.base64EncodedString()))
        } catch let refusal as VoiceRefusal where refusal.error.rawValue == "epoch-taken" {
            // Another commit took the epoch: the service is passing it on.
            return
        }
        try enter(candidate.member)
        plan()
    }

    // MARK: - Sending

    private func produce() async throws {
        guard let send, options.microphone, producer == nil, silenced == nil else { return }
        let ssrc = UInt32.random(in: 1...UInt32.max)
        try send.transport.addSender(ssrc: ssrc)
        let sender = try VoiceSender(store: store, transport: send.transport, bitrate: options.bitrate)
        let parameters: JSONValue = .object([
            "codecs": .array([
                .object([
                    "mimeType": .string("audio/opus"), "payloadType": .number(Double(Opus.payloadType)),
                    "clockRate": .number(48_000), "channels": .number(2),
                    "parameters": .object(["useinbandfec": .number(1), "usedtx": .number(1)]),
                    "rtcpFeedback": .array([]),
                ])
            ]),
            "headerExtensions": .array([]),
            "encodings": .array([.object(["ssrc": .number(Double(ssrc)), "maxBitrate": .number(Double(options.bitrate))])]),
            "rtcp": .object(["cname": .string(UUID().uuidString), "reducedSize": .bool(true)]),
        ])
        let paused = !options.sending
        let answer = try await signals.request(
            VoiceProduceRequest(transport: send.id, rtpParameters: parameters, paused: paused))
        producer = answer.producer
        producerPaused = paused
        options.log?("voice: producing\(paused ? ", paused" : "")")
        self.sender = sender
        sender.sending = !paused
        audio.setInputMuted(paused)
        try audio.startCapture { [weak sender] samples in sender?.push(samples) }
    }

    private func pause(_ paused: Bool) async throws {
        guard producer != nil, producerPaused != paused else {
            if paused {
                sender?.sending = false
                audio.setInputMuted(true)
            }
            return
        }
        if paused {
            sender?.sending = false
            audio.setInputMuted(true)
            producerPaused = true
            _ = try await signals.request(VoiceProducerPauseRequest())
        } else {
            audio.setInputMuted(false)
            _ = try await signals.request(VoiceProducerResumeRequest())
            producerPaused = false
            sender?.sending = true
        }
    }

    // MARK: - Hearing

    private func consume(_ peer: VoicePeerInfo) async throws {
        guard let recv, let producer = peer.producer, let leaf = peer.leaf else { return }
        if let existing = listeners[peer.peer] {
            if existing.listener.leaf == leaf { return }
            // Someone who joined the group again seals as a new leaf: hear them anew.
            drop(peer.peer)
        }
        let answer = try await signals.request(
            VoiceConsumeRequest(transport: recv.id, producer: producer, rtpCapabilities: Self.capabilities(welcome)))
        guard case let .array(encodings)? = answer.rtpParameters["encodings"],
              case let .number(ssrc)? = encodings.first?["ssrc"]
        else { throw VoiceJoinError.badAnswer("consume") }
        let listener = try VoiceListener(peer: peer.peer, leaf: leaf, ssrc: UInt32(ssrc), store: store, audio: audio)
        listeners[peer.peer] = (answer.consumer, listener)
        routes.add(listener)
        recv.transport.addReceiver(ssrc: UInt32(ssrc))
        options.log?("voice: hearing someone")
        if !options.deafened {
            _ = try await signals.request(VoiceConsumerResumeRequest(consumer: answer.consumer))
        }
        onChange?()
    }

    /// What the app receives: the Router's codecs, and no header extension.
    static func capabilities(_ welcome: VoiceHelloResponse) -> JSONValue {
        .object([
            "codecs": welcome.routerRtpCapabilities["codecs"] ?? .array([]),
            "headerExtensions": .array([]),
        ])
    }

    private func drop(_ peer: String) {
        guard let entry = listeners.removeValue(forKey: peer) else { return }
        routes.remove(ssrc: entry.listener.ssrc)
        recv?.transport.removeReceiver(ssrc: entry.listener.ssrc)
        entry.listener.close()
        audio.endStream(peer)
        onChange?()
    }

    private func notice(_ notice: VoiceNotice) async throws {
        switch notice {
        case let .mls(message):
            guard let bytes = Data(base64Encoded: message.message) else { return }
            try await mls([UInt8](bytes))
        case let .producer(message):
            peers[message.peer.peer] = message.peer
            try await consume(message.peer)
            onChange?()
        case let .consumerClosed(message):
            for (peer, entry) in listeners where entry.consumer == message.consumer { drop(peer) }
        case let .left(message):
            peers[message.peer] = nil
            drop(message.peer)
            onChange?()
        case let .peer(message):
            peers[message.peer.peer] = message.peer
            onChange?()
        case let .silenced(message):
            silenced = message.until
            if message.until != nil {
                // The service has closed this app's producer.
                producer = nil
                sender?.sending = false
                sender = nil
                audio.stopCapture()
            } else {
                try await produce()
            }
            onChange?()
        case .mediaReset:
            // Every transport is gone at the service: make them again and send again.
            for peer in Array(listeners.keys) { drop(peer) }
            audio.stopCapture()
            send?.transport.close()
            recv?.transport.close()
            send = nil
            producer = nil
            sender = nil
            connected = []
            recv = try await transport(.init(rawValue: "recv"))
            if options.microphone { send = try await transport(.init(rawValue: "send")) }
            try await produce()
            for peer in peers.values { try await consume(peer) }
            onChange?()
        case .unknown:
            break
        }
    }
}

enum VoiceJoinError: Error, Equatable {
    /// The service answered something the app cannot use.
    case badAnswer(String)
}
