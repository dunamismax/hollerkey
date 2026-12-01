import CommonCrypto
import Foundation

/// The room's safety code (P4.3a; the page's voice-code.ts, docs/voice.md): four words that
/// everyone in one epoch of the room's group sees alike, browser or app, and that change
/// whenever someone joins or leaves. Made from the MLS epoch authenticator, stretched with
/// PBKDF2-SHA256 in 60 chained rounds of 10,000 iterations under the salt
/// "HollerKey room safety code 1", then the first 44 bits read as four words of the
/// BIP-39 list, eleven bits a word. `VoiceCodeTests` holds it to the page's fixture.
public enum VoiceCode {
    public static let words = 4
    public static let rounds = 60
    public static let iterationsARound = 10_000
    static let salt = Array("HollerKey room safety code 1".utf8)

    /// The four words for an epoch's authenticator. A few hundred milliseconds of work:
    /// call it off the main actor.
    public static func code(for authenticator: [UInt8]) -> [String] {
        var stretched = authenticator
        for _ in 0..<rounds {
            var out = [UInt8](repeating: 0, count: 32)
            let status = stretched.withUnsafeBufferPointer { password in
                password.withMemoryRebound(to: Int8.self) { password in
                    CCKeyDerivationPBKDF(
                        CCPBKDFAlgorithm(kCCPBKDF2), password.baseAddress, password.count, salt, salt.count,
                        CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256), UInt32(iterationsARound), &out, out.count)
                }
            }
            precondition(status == kCCSuccess, "PBKDF2 failed")
            stretched = out
        }
        // The first 44 bits, eleven a word, first word first.
        var value: UInt64 = 0
        for byte in stretched.prefix(6) { value = value << 8 | UInt64(byte) }
        value >>= UInt64(48 - words * 11)
        var code: [String] = []
        for _ in 0..<words {
            code.insert(VoiceWords.all[Int(value & 2047)], at: 0)
            value >>= 11
        }
        return code
    }

    /// The code worked out away from the main actor.
    public static func code(for authenticator: [UInt8]) async -> [String] {
        await Task.detached(priority: .userInitiated) { code(for: authenticator) }.value
    }
}
