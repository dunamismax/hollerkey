import Foundation
import Observation
import Security
import Synchronization

/// One saved channel on the dial (`D-5`, the app's P4.3c): a room's link (its server, its
/// code and, when it has one, its `#k=` Room Secret), a label and its mode.
public struct ChannelPreset: Codable, Sendable, Hashable {
    /// The server's origin, as `Server.origin` writes it.
    public var server: String
    public var code: String
    /// The link's fragment (`#k=…`), or empty.
    public var fragment: String
    public var label: String
    public var mode: RoomMode

    public init(link: RoomLink, label: String, mode: RoomMode) {
        server = link.server.origin.absoluteString
        code = link.code
        if case .secret(let bytes) = link.secret {
            fragment = RoomSecretFragment.fragment(of: bytes)
        } else {
            fragment = ""
        }
        self.label = ChannelDial.clean(label)
        self.mode = mode
    }

    /// The link to open, or nil when what is kept is not one.
    public var link: RoomLink? {
        guard let server = Server(origin: server), RoomLink.isCode(code) else { return nil }
        let secret = RoomSecretFragment(hash: fragment)
        guard secret != .invalid else { return nil }
        return RoomLink(server: server, code: code, secret: secret)
    }

    /// The same room's link: the same server and code, whatever its fragment.
    func holds(_ link: RoomLink) -> Bool {
        server == link.server.origin.absoluteString && code == link.code
    }
}

/// Where the dial is kept: the Keychain in the app, memory in tests.
public protocol DialStore: Sendable {
    func load() -> Data?
    func save(_ data: Data)
}

public final class MemoryDialStore: DialStore {
    private let data = Mutex<Data?>(nil)
    public init() {}
    public func load() -> Data? { data.withLock { $0 } }
    public func save(_ data: Data) { self.data.withLock { $0 = data } }
}

/// The dial in the Keychain: it holds Room Secrets, so it is kept as the session is (a
/// generic password readable after the first unlock), never synchronized to another
/// device and never in a backup that leaves this one (`ThisDeviceOnly`).
public struct KeychainDialStore: DialStore {
    public static let service = "com.hollerkey.app.dial"
    static let account = "presets.v1"

    public init() {}

    private var query: [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: Self.service,
            kSecAttrAccount as String: Self.account,
            kSecUseDataProtectionKeychain as String: true,
        ]
    }

    public func load() -> Data? {
        var asked = query
        asked[kSecReturnData as String] = true
        asked[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: AnyObject?
        guard SecItemCopyMatching(asked as CFDictionary, &result) == errSecSuccess else { return nil }
        return result as? Data
    }

    public func save(_ data: Data) {
        let attributes: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
            kSecAttrSynchronizable as String: false,
        ]
        let status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
        if status == errSecItemNotFound {
            SecItemAdd(query.merging(attributes) { $1 } as CFDictionary, nil)
        }
    }
}

/// The channel dial (`D-5`, as the page's presets.ts has it, P2.5b): eight positions,
/// CH 1 to CH 8, each holding a saved channel or nothing, for switching rooms like a
/// radio's dial. Kept on this device alone: no request carries it and no server knows it.
@MainActor
@Observable
public final class ChannelDial {
    public nonisolated static let slots = 8
    /// The longest label kept.
    public nonisolated static let labelMax = 32

    public private(set) var presets: [ChannelPreset?]
    @ObservationIgnored private let store: any DialStore

    public init(store: any DialStore) {
        self.store = store
        presets = Self.read(store)
    }

    /// Whether anything is saved: the console shows the dial only then, as the page does.
    public var isEmpty: Bool { presets.allSatisfy { $0 == nil } }

    /// A label as kept: one line, trimmed, at most `labelMax` characters (presets.ts `cleanLabel`).
    public nonisolated static func clean(_ label: String) -> String {
        let line = label.split(whereSeparator: { $0.isWhitespace || $0.isNewline }).joined(separator: " ")
        let short = String(line.prefix(labelMax))
        return short.isEmpty ? "Channel" : short
    }

    /// Keep a channel: in the position already holding its link, else the first free one.
    /// Returns that position (0 for CH 1), or nil when the dial is full.
    @discardableResult
    public func save(_ link: RoomLink, label: String, mode: RoomMode) -> Int? {
        var dial = presets
        let preset = ChannelPreset(link: link, label: label, mode: mode)
        guard let slot = dial.firstIndex(where: { $0?.holds(link) == true }) ?? dial.firstIndex(where: { $0 == nil })
        else { return nil }
        dial[slot] = preset
        write(dial)
        return slot
    }

    /// Empty one position.
    public func forget(_ slot: Int) {
        guard presets.indices.contains(slot) else { return }
        var dial = presets
        dial[slot] = nil
        write(dial)
    }

    /// Rename one saved channel locally on this device (`P5B.1`, `D-1`).
    @discardableResult
    public func rename(_ slot: Int, to label: String) -> ChannelPreset? {
        guard presets.indices.contains(slot), var kept = presets[slot] else { return nil }
        kept.label = Self.clean(label)
        var dial = presets
        dial[slot] = kept
        write(dial)
        return kept
    }

    /// The room's host made a new link (P3.4): a position that held the old one holds the
    /// new code, its Room Secret kept, so the dial keeps no link that no longer works.
    @discardableResult
    public func relink(from old: RoomLink, to code: String) -> Int? {
        guard RoomLink.isCode(code), let slot = presets.firstIndex(where: { $0?.holds(old) == true }) else { return nil }
        var dial = presets
        dial[slot]?.code = code
        write(dial)
        return slot
    }

    /// The position holding a link, if any.
    public func slot(of link: RoomLink) -> Int? { presets.firstIndex { $0?.holds(link) == true } }

    private func write(_ dial: [ChannelPreset?]) {
        presets = dial
        if let data = try? JSONEncoder().encode(dial) { store.save(data) }
    }

    /// What the store keeps, read leniently: anything unreadable is an empty position.
    nonisolated static func read(_ store: any DialStore) -> [ChannelPreset?] {
        var dial = [ChannelPreset?](repeating: nil, count: slots)
        guard let data = store.load(),
              let kept = try? JSONSerialization.jsonObject(with: data) as? [Any]
        else { return dial }
        for slot in 0..<min(slots, kept.count) {
            guard let object = kept[slot] as? [String: Any], JSONSerialization.isValidJSONObject(object),
                  let one = try? JSONSerialization.data(withJSONObject: object),
                  let preset = try? JSONDecoder().decode(ChannelPreset.self, from: one),
                  preset.link != nil,
                  [RoomMode.walkieTalkie, .call, .meeting].contains(preset.mode)
            else { continue }
            dial[slot] = preset
            dial[slot]?.label = clean(preset.label)
        }
        return dial
    }
}
