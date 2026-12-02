import Foundation
import Observation

/// The Invite Sheet's working (the page's InviteSheet.svelte, P3.4, as the app has it in
/// P4.3c): the room's link with or without its `#k=` Room Secret, links that work for a
/// while or for so many people, a spoken channel code for an hour, the host's new link
/// that retires the old ones, and Save to dial. The Room Secret is only ever in the
/// link's fragment, drawn, copied or shared by the person on this device: no request
/// carries it.
@MainActor
@Observable
public final class RoomInvites {
    /// How long a made link works, in seconds; nil for as long as the room (the page's `LIFETIMES`).
    public static let lifetimes: [(value: Int?, label: String)] = [
        (nil, "As long as the room"), (900, "15 minutes"), (3600, "1 hour"), (86_400, "24 hours"),
    ]
    /// How many people a made link lets in; nil for anyone (the page's `USES`).
    public static let uses: [(value: Int?, label: String)] = [
        (nil, "Anyone"), (1, "One person"), (5, "5 people"), (10, "10 people"), (25, "25 people"), (100, "100 people"),
    ]

    /// The room's link as the app holds it: the host's new link replaces it.
    public private(set) var link: RoomLink
    /// Share the Room Secret with the link, when the room has one.
    public var withSecret = true
    /// A link made here, shown in the room's link's place until the person goes back.
    public var made: InviteLink?
    /// The made link's limits, as chosen.
    public var lifetime: Int?
    public var maxUses: Int? = 1
    /// The latest spoken channel code made.
    public private(set) var spoken: InviteLink?
    public private(set) var busy = false
    /// What was done, in words (saved to the dial, a new link).
    public private(set) var said: String?
    public private(set) var failure: String?
    /// The dial slot last saved from this sheet, for optional local renaming (`P5B.1`, `D-1`).
    public private(set) var savedSlot: Int?
    /// Optional device-local nickname when saving or renaming on the dial.
    public var dialLabel = ""

    @ObservationIgnored private let api: APIClient
    @ObservationIgnored private let dial: ChannelDial?

    public init(link: RoomLink, api: APIClient, dial: ChannelDial?) {
        self.link = link
        self.api = api
        self.dial = dial
    }

    /// The room has a Room Secret in its link.
    public var hasSecret: Bool { if case .secret = link.secret { true } else { false } }

    /// The link the sheet shows, copies, shares and draws as a QR code.
    public var shown: URL {
        let shared = made.map { RoomLink(server: link.server, code: $0.code, secret: link.secret) } ?? link
        return shared.url(withSecret: withSecret)
    }

    /// What the sheet says of the shown link, as the page does.
    public var hint: String {
        if hasSecret && withSecret {
            return "This QR code and link hold the Room Secret: share them only with people who should hear the room."
        }
        if hasSecret {
            return "This link leaves out the Room Secret: whoever opens it sees who is here but hears nobody until they have the full link."
        }
        return "Scan it with a phone’s camera, or copy the link."
    }

    /// What a made link does, in words (the page's `madeWords`).
    public static func words(_ invite: InviteLink) -> String {
        var parts: [String] = []
        if invite.maxUses == 1 {
            parts.append("It lets one person in")
        } else if let most = invite.maxUses {
            parts.append("It lets \(most) people in")
        }
        if let at = invite.expiresAt {
            let time = Date(timeIntervalSince1970: TimeInterval(at)).formatted(date: .omitted, time: .shortened)
            parts.append("\(parts.isEmpty ? "It stops" : "and stops") working at \(time)")
        }
        return parts.isEmpty ? "It works as long as the room." : parts.joined(separator: " ") + "."
    }

    /// What a spoken code says beside it.
    public var spokenHint: String {
        "Read it out: typed into the console, it opens this room for an hour."
            + (hasSecret
                ? " It does not carry the Room Secret: whoever joins by it also needs the full link or the passphrase to hear anyone."
                : "")
    }

    /// Make a link with the chosen limits.
    public func makeLink(room: String) async {
        await run(or: "No link could be made.") { [self] in
            made = try await api.createInvite(
                room: room, CreateInviteRequest(expiresIn: lifetime, maxUses: maxUses, spoken: false))
        }
    }

    /// A spoken channel code for the room, working for an hour.
    public func makeSpokenCode(room: String) async {
        await run(or: "No code could be made.") { [self] in
            spoken = try await api.createInvite(room: room, CreateInviteRequest(expiresIn: 3600, maxUses: nil, spoken: true))
        }
    }

    /// The host retires every link for a new one, shown from now on; a dial position that
    /// held the old link holds the new one.
    public func rotate(room: String) async {
        await run(or: "No new link could be made.") { [self] in
            let fresh = try await api.rotateInvites(room: room)
            dial?.relink(from: link, to: fresh.code)
            link = RoomLink(server: link.server, code: fresh.code, secret: link.secret)
            made = nil
            said = "A new link is made: the old ones no longer work."
        }
    }

    /// Keep the room on the device's channel dial: its link and Room Secret, never sent anywhere.
    public func saveToDial(room: RoomState, label: String? = nil) {
        guard let dial else { return }
        failure = nil
        let trimmed = (label ?? dialLabel).trimmingCharacters(in: .whitespacesAndNewlines)
        let chosen = trimmed.isEmpty ? room.name : trimmed
        let slot = dial.save(link, label: chosen, mode: room.mode)
        savedSlot = slot
        if let slot {
            if dialLabel.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                dialLabel = chosen
            }
            said = "Saved as CH \(slot + 1)."
        } else {
            said = "The dial is full: forget a channel on the console first."
        }
    }

    /// Rename the saved dial slot on this device only (`P5B.1`, `D-1`).
    public func renameSavedDial(to label: String? = nil) {
        guard let dial, let slot = savedSlot else { return }
        let target = label ?? dialLabel
        guard let updated = dial.rename(slot, to: target) else { return }
        dialLabel = updated.label
        said = "Saved as CH \(slot + 1) (\(updated.label))."
    }

    private func run(or fallback: String, _ work: @escaping () async throws -> Void) async {
        guard !busy else { return }
        busy = true
        failure = nil
        said = nil
        defer { busy = false }
        do {
            try await work()
        } catch {
            failure = (error as? APIError)?.errorDescription ?? fallback
        }
    }
}
