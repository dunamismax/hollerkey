import HollerKeyKit
import SwiftUI

/// The iPhone and iPad app (docs/ios.md). Everything that is not a screen lives in
/// HollerKeyKit; this target holds the screens and the platform's wiring. P4.2 connects it
/// to a server: an invite link (a universal link to `/r/<code>`, or in a debug build
/// `hollerkey-test://open?invite=…`) opens its room, after asking about a server the person
/// has not used (`Q-7`), and over a room it is already in, as the Invite Card. P4.3a makes
/// the console's keys and the room screen.
@main
struct HollerKeyApp: App {
    @State private var opener = RoomOpener(servers: DefaultsServerList()) { server in
        let connection = RoomConnection(
            client: .app(server: server, timeout: HollerKeyApp.requestTimeout(for: server)),
            memory: DefaultsRoomMemory(server: server))
        connection.watchNetwork()
        return connection
    }
    @Environment(\.scenePhase) private var scenePhase

    init() {
        #if DEBUG
            // The UI tests: `-resetServers` forgets the servers agreed to, and the local
            // server `HOLLERKEY_SERVER` names counts as agreed to, as the live site does.
            let servers = DefaultsServerList()
            if ProcessInfo.processInfo.arguments.contains("-resetServers") { servers.save([]) }
            if let local = Server.from(environment: ProcessInfo.processInfo.environment) { servers.trust(local) }
        #endif
    }

    var body: some Scene {
        WindowGroup {
            root
                .preferredColorScheme(.dark)
                .tint(Palette.amber.color)
                .onOpenURL { url in opener.open(url) }
                .task {
                    #if DEBUG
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

    @ViewBuilder private var root: some View {
        if let link = opener.link, let connection = opener.connection {
            RoomView(link: link, connection: connection, leave: opener.leave, done: opener.forget)
                .overlay(alignment: .bottom) {
                    if case let .switchRoom(next) = opener.prompt {
                        InviteCard(link: next, join: opener.switchRoom, stay: opener.dismiss)
                    }
                }
        } else {
            ConsoleView()
        }
    }

    /// The server prompt as a sheet's item.
    private var trustPrompt: Binding<RoomLink?> {
        Binding(
            get: { if case let .trust(link) = opener.prompt { link } else { nil } },
            set: { if $0 == nil, case .trust = opener.prompt { opener.dismiss() } })
    }

    /// The app's request timeout: 15 s, or in a debug build against a server on this Mac (the
    /// UI tests) `HOLLERKEY_REQUEST_TIMEOUT` seconds or 60, since CI's macOS runner once took
    /// longer than 15 s to answer (RiverMind `31a1977`).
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
