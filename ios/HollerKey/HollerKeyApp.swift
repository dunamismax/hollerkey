import HollerKeyKit
import SwiftUI

/// The iPhone and iPad app (docs/ios.md). Everything that is not a screen lives in
/// HollerKeyKit; this target holds the screens and the platform's wiring. P4.2 connects it
/// to a server: an invite link (a universal link to `/r/<code>`, or in a debug build
/// `hollerkey-test://open?invite=…`) opens its room, after asking about a server the person
/// has not used (`Q-7`), and over a room it is already in, as the Invite Card. P4.3a makes
/// the console's keys work (a room made there opens as its link would) and the room screen.
@main
struct HollerKeyApp: App {
    @State private var opener = RoomOpener(servers: DefaultsServerList()) { server in
        let connection = RoomConnection(
            client: .app(server: server, timeout: HollerKeyApp.requestTimeout(for: server)),
            memory: DefaultsRoomMemory(server: server))
        connection.watchNetwork()
        return connection
    }
    @State private var console = Console(client: { server in
        .app(server: server, timeout: HollerKeyApp.requestTimeout(for: server))
    })
    @State private var addingServer = false
    @State private var showSettings = false
    @State private var addAfterSettings = false
    @State private var serverList = DefaultsServerList()
    @Environment(\.scenePhase) private var scenePhase

    init() {
        #if DEBUG
            // The UI tests: `-resetServers` forgets the servers agreed to, and the local
            // server `HOLLERKEY_SERVER` names counts as agreed to, as the live site does.
            let servers = DefaultsServerList()
            if ProcessInfo.processInfo.arguments.contains("-resetServers") { servers.save([]) }
            if let local = Server.from(environment: ProcessInfo.processInfo.environment) {
                servers.trust(local)
                // The console starts on the local server, as the UI tests make rooms there.
                _console = State(
                    initialValue: Console(
                        server: local,
                        client: { server in .app(server: server, timeout: HollerKeyApp.requestTimeout(for: server)) }))
            }
        #endif
    }

    var body: some Scene {
        WindowGroup {
            windowed
                .preferredColorScheme(.dark)
                .tint(Palette.amber.color)
                .onOpenURL { url in
                    #if DEBUG
                        // `hollerkey-test://audio?event=…` posts what the system would say of
                        // the audio session, for the Simulator, which never interrupts (P5.3).
                        if url.scheme == "hollerkey-test", url.host == "audio" {
                            let event = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?
                                .first { $0.name == "event" }?.value
                            SystemAudioSession.post(event ?? "")
                            return
                        }
                    #endif
                    opener.open(url)
                }
                .task {
                    #if DEBUG
                        // `HOLLERKEY_SHEET=settings` opens Settings at launch (P4.3c).
                        if ProcessInfo.processInfo.environment["HOLLERKEY_SHEET"] == "settings" { showSettings = true }
                    #endif
                    // The one owner of the audio session from launch: ambient, and watching
                    // what the system says of the session (noted in the diagnostics log).
                    _ = HollerKeyApp.audioSession
                    // Action Button / Shortcuts jump-to-preset link handler (P5.4).
                    HollerKeyApp.actions.openLink = { link in opener.open(link) }
                    HollerKeyApp.actions.flushPending()
                    #if DEBUG
                        SystemAudioSession.watchTestEvents()
                        // `HOLLERKEY_OPEN=<link>` opens a link at launch, for a check by hand in the
                        // Simulator, whose `simctl openurl` asks first in a dialog.
                        if let text = ProcessInfo.processInfo.environment["HOLLERKEY_OPEN"], let url = URL(string: text) {
                            opener.open(url)
                        }
                    #endif
                }
                .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
                    if let url = activity.webpageURL { opener.open(url) }
                }
                .sheet(item: trustPrompt) { link in
                    ServerPrompt(link: link, connect: opener.trust, cancel: opener.dismiss)
                        .presentationDetents([.medium])
                }
        }
        .onChange(of: scenePhase) { _, phase in
            switch phase {
            case .active: opener.connection?.phase(.active)
            case .background: opener.connection?.phase(.background)
            default: opener.connection?.phase(.inactive)
            }
        }
    }

    /// The app's screens, or in a debug build given `HOLLERKEY_WINDOW=WxH` the same in a
    /// window of that size at the screen's top left, as Split View and Stage Manager give it,
    /// for `LayoutUITests` (P4.3a).
    @ViewBuilder private var windowed: some View {
        #if DEBUG
            if let size = Self.window {
                root
                    .frame(width: size.width, height: size.height)
                    .background {
                        // Where the window is, for the test: an element of its own, so the
                        // screens inside keep their identifiers.
                        Rectangle().fill(Color.black.opacity(0.01))
                            .accessibilityElement()
                            .accessibilityLabel("Window")
                            .accessibilityIdentifier("debug.window")
                    }
                    .border(Color.gray)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                    .background(Color.black.ignoresSafeArea())
            } else {
                root
            }
        #else
            root
        #endif
    }

    #if DEBUG
        static var window: CGSize? {
            let parts = (ProcessInfo.processInfo.environment["HOLLERKEY_WINDOW"] ?? "").split(separator: "x")
            guard parts.count == 2, let width = Double(parts[0]), let height = Double(parts[1]) else { return nil }
            return CGSize(width: width, height: height)
        }
    #endif

    @ViewBuilder private var root: some View {
        if let link = opener.link, let connection = opener.connection {
            RoomView(
                link: link, connection: connection,
                voice: HollerKeyApp.voice(client: connection.client, secret: { opener.link?.secret ?? .none }),
                dial: HollerKeyApp.dial,
                switchChannel: { next in
                    opener.leave()
                    opener.open(next)
                },
                leave: opener.leave, done: opener.forget
            )
            .id(ObjectIdentifier(connection))
            .overlay(alignment: .bottom) {
                    if case let .switchRoom(next) = opener.prompt {
                        InviteCard(link: next, join: opener.switchRoom, stay: opener.dismiss)
                    }
                }
        } else {
            ConsoleView(
                console: console, servers: [.live] + serverList.load().filter { $0 != .live },
                open: { opener.open($0) }, addServer: { addingServer = true }, settings: { showSettings = true },
                dial: HollerKeyApp.dial
            )
            .sheet(isPresented: $showSettings, onDismiss: {
                // Add a server… from Settings: its sheet once Settings has gone.
                if addAfterSettings {
                    addAfterSettings = false
                    addingServer = true
                }
            }) {
                SettingsView(
                    preferences: HollerKeyApp.preferences, diary: HollerKeyApp.diary,
                    servers: serverList.load(), current: console.server,
                    callsign: console.guest?.callsign,
                    burnIdentity: { await console.burn() },
                    forget: { server in
                        serverList.forget(server)
                        // Its identity on this device goes too.
                        KeychainSessionStore(server: server).save(nil)
                        if console.server == server { Task { await console.use(.live) } }
                    },
                    addServer: {
                        addAfterSettings = true
                        showSettings = false
                    }
                ) {
                    showSettings = false
                }
            }
            .sheet(isPresented: $addingServer) {
                AddServerSheet { server in
                    serverList.trust(server)
                    addingServer = false
                    Task { await console.use(server) }
                } cancel: {
                    addingServer = false
                }
                .presentationDetents([.medium])
            }
        }
    }

    /// The app's one owner of the audio session (P5.3, AGENTS.md section 8), for the app's
    /// whole life: ambient from launch, and what the system says of the session handed on.
    @MainActor static let audioSession: VoiceAudioSession = {
        let system = SystemAudioSession()
        let owner = VoiceAudioSession(control: system)
        owner.diary = diary
        system.watch(for: owner)
        owner.start()
        return owner
    }()

    /// The device's own voice diagnostics log (P5.3), kept between launches, never uploaded.
    @MainActor static let diary = VoiceDiary(store: DefaultsDiaryStore())

    /// The channel dial (P4.3c), in the Keychain on this device alone. A debug build given
    /// `-resetDial` starts with it empty, for the UI tests.
    @MainActor static let dial: ChannelDial = {
        let store = KeychainDialStore()
        #if DEBUG
            if ProcessInfo.processInfo.arguments.contains("-resetDial") { store.save(Data("[]".utf8)) }
        #endif
        return ChannelDial(store: store)
    }()

    /// CallKit controller for Calls and Meetings (P5.4): activates audio solely through `audioSession`.
    @MainActor static let callKit = CallController(driver: SystemCallKitDriver(), owner: audioSession, diary: diary)

    /// Wired/AirPods headset media-button PTT & mute toggle (P5.4).
    @MainActor static let headset = HeadsetControls(binding: SystemRemoteCommands(), diary: diary)

    /// Action Button & Siri Shortcuts router (P5.4).
    @MainActor static let actions = AppActionRouter(dial: dial, diary: diary)

    /// The voice quality preset and the volume given each person, kept on the device.
    @MainActor static let preferences = VoicePreferences(defaults: .standard)

    /// The room's voice: the native engine (P5.3, P5.4), on the device's own audio. A debug build
    /// given `HOLLERKEY_VOICE=silent` joins a voice that sends nothing, for the UI tests and
    /// checks by hand of the floor and the screen without a microphone.
    @MainActor static func voice(
        client: APIClient, secret: @escaping @MainActor () -> RoomSecretFragment
    ) -> any VoiceEngine {
        var tone: Double?
        #if DEBUG
            let environment = ProcessInfo.processInfo.environment
            if environment["HOLLERKEY_VOICE"] == "silent" { return SilentVoice() }
            // A pulsed tone in place of the Simulator's silent microphone.
            tone = environment["HOLLERKEY_VOICE_TONE"].flatMap(Double.init)
        #endif
        let voice = NativeVoice(
            api: client, audio: EngineAudio(tone: tone), owner: audioSession, callKit: callKit,
            microphoneAllowed: { await SystemAudioSession.microphoneAllowed() }, secret: secret, diary: diary)
        voice.volumeOf = { preferences.gain(for: $0) }
        return voice
    }

    /// The server prompt as a sheet's item.
    private var trustPrompt: Binding<RoomLink?> {
        Binding(
            get: { if case let .trust(link) = opener.prompt { link } else { nil } },
            set: { if $0 == nil, case .trust = opener.prompt { opener.dismiss() } })
    }

    /// The app's request timeout: 15 s, or in a debug build against a server on this Mac (the
    /// UI tests) `HOLLERKEY_REQUEST_TIMEOUT` seconds or 60, since CI's macOS runner once took
    /// longer than 15 s to answer.
    static func requestTimeout(for server: Server) -> TimeInterval {
        #if DEBUG
            if server.origin.scheme == "http" {
                let environment = ProcessInfo.processInfo.environment
                return environment["HOLLERKEY_REQUEST_TIMEOUT"].flatMap(TimeInterval.init) ?? APIClient.debugTimeout
            }
        #endif
        return APIClient.defaultTimeout
    }
}

extension RoomLink: @retroactive Identifiable {
    public var id: String { server.origin.absoluteString + "/r/" + code }
}
