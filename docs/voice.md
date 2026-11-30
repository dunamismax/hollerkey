# Voice design

How HollerKey's end-to-end encrypted voice works, what it protects against, and what has been measured. Ported from RiverMind Poker's table voice (its `docs/voice.md`) and generalized from poker tables to rooms of up to 50 people (Q-5). Phase 1 builds it a step at a time: this file grows with each step, and each section says which step it describes.

## Threat model

**Protected against**

- **The voice server and its operator.** It forwards encrypted frames and never holds a key. A copy of everything it forwarded cannot be played.
- **The network.** DTLS-SRTP protects each hop, and SFrame protects the frames inside it.
- **People who left.** Leaving a room, or being kicked, removes a member from the MLS group, which starts a new key epoch. Someone who left cannot decrypt what is said after.
- **People who arrive.** Joining also starts a new epoch, so a newcomer cannot decrypt what was said before they joined, even holding a copy of the encrypted frames.
- **A hidden listener.** Every client builds its member list from the group state, not from what the server says. A leaf that is not in the room's roster stops every page sending until it is gone (the stranger hold). The **room safety code**, four BIP-39 words derived from the epoch authenticator, is the same on every screen in the same group; reading it aloud shows nobody is between the people in the room.
- **A server that is not trusted with the room at all** (optional). A room locked with a Room Secret (`#k=` in the invite link, or a spoken passphrase) binds an MLS External PSK into every epoch. The secret never leaves the clients, so a server that adds a member of its own cannot derive the keys or match the safety code (P1.3).

**Not protected against**

- **The people in the room.** They hear you and can record you.
- **The code the site serves.** Encryption runs in JavaScript that the server sends. A malicious operator could ship code that leaks keys. The source is public (GPL), and each release publishes a hash of its voice client files (`/voice-files.json`, P1.4) so anyone can check that the code served is the code published. The iPhone app carries its own copy, which changes only with an App Store release.
- **Metadata.** The voice server sees who joined which room, their IP address, when each person sends audio and how much, and whether they muted or deafened. It does not see what they say. Audio levels stay off the wire: the RTP audio-level extension is not negotiated, and speaking indicators are computed on each device after decryption.
- **A compromised device or browser.**

## Encryption

Two layers, with a standard for each.

1. **Hop by hop:** WebRTC's DTLS-SRTP between each device and the SFU.
2. **End to end:** [SFrame](https://www.rfc-editor.org/rfc/rfc9605.html) (RFC 9605) encrypts every Opus frame in the sender's browser and decrypts it in each listener's. The keys come from an [MLS](https://www.rfc-editor.org/rfc/rfc9420.html) group (RFC 9420) made of the people in the room (P1.2).

This is the design Discord adopted for its own end-to-end encrypted voice ([DAVE](https://daveprotocol.com/)): MLS for the group key, a key per sender, WebRTC encoded transforms to encrypt frames, and a comparable code to verify the group.

**Frames.** The browser hands each encoded Opus frame to an `RTCRtpScriptTransform` running in a dedicated worker. All three engines support it: Safari from 15.4, Firefox from 117, Chrome from 141. mediasoup-client hands over each `RTCRtpSender` and `RTCRtpReceiver` before it negotiates, and a transform set there sees every frame. A frame is the Opus payload alone in every engine, so what one engine encrypts the others decrypt. No browser ships SFrame natively, so `web/src/lib/voice/sframe.ts` implements it in TypeScript over WebCrypto, with cipher suite `AES_128_GCM_SHA256_128` (0x0004). The header and the full-size tag add 17 to 22 bytes a frame, about 8 kbps at 20 ms frames. The worker is a bundled same-origin file: the CSP allows it under `script-src 'self'`, and it would block a `blob:` worker. Where a browser cannot run the transform, voice does not start (`canEncryptFrames()`): there is no unencrypted fallback (D-2).

**Key ids.** RFC 9605 section 5.2: for each MLS epoch, `base_key = MLS-Exporter("SFrame 1.0 Base Key", "", 16)`, and the key id packs the sender's leaf index and the low bits of the epoch, `KID = (sender_leaf << E) | (epoch mod 2^E)`. HollerKey uses `E` = 4 and `S` = 8 (`LAYOUT`, Q-5): sixteen epochs in flight, where a page holds two, and 256 leaves, room for 50 people with the stale leaves of reloaded pages waiting for removal. Every key id is at most 12 bits, written in two bytes after the config byte. A receiver drops an old epoch when a new one with the same low bits arrives.

## Frame encryption as built (P1.1)

[`web/src/lib/voice/`](../web/src/lib/voice/) holds SFrame and the worker that applies it, ported from RiverMind Poker with the key id layout widened to 256 leaves. Nothing a person sees uses it yet: P1.2 gives it keys from the MLS group, and P1.4 and P1.5 put it in a room's voice.

- **The RFC, held to its vectors.** [`sframe.ts`](../web/src/lib/voice/sframe.ts) is RFC 9605 for cipher suite 0x0004: the header, the key and salt, the nonce, sealing and opening, and key ids made of an MLS sender and epoch. It reproduces all 289 header vectors of appendix C.1 and the 0x0004 vector of C.3 with every value in between (both labels, the secret, the key, the salt, the nonce, the authenticated data and the ciphertext), under Node (`sframe.spec.ts`) and on the WebCrypto of Chromium, Firefox and WebKit (`pnpm voice:check`). The vectors are read out of the RFC's text as hex strings by `web/scripts/sframe-vectors.ts` into [`sframe-vectors.json`](../web/src/lib/voice/sframe-vectors.json), which records the RFC text's SHA-256; the working group's JSON copy writes 64-bit key ids and counters as numbers, which JavaScript cannot read exactly. Appendix C.2 and the other four vectors of C.3 are for cipher suites HollerKey does not use.
- **Strict headers.** A header that writes a key id or counter in more bytes than it needs is refused as `malformed`, as section 4.3 requires; no sender here produces one.
- **One key an epoch, and none as bytes.** The page imports each epoch's base key into WebCrypto as a non-extractable HKDF key and posts that one `CryptoKey` to the worker. The worker derives a member's AES key from it on first use, inside WebCrypto (`deriveKey`), non-extractable, and for sealing or for opening but never both, which WebCrypto then enforces. So a page holds one key an epoch however many people are in the room, and nothing in the page or the worker can read a key back out. WebCrypto's HKDF with a salt of 32 zero bytes is the RFC's `HKDF-Extract("", base_key)`; the vectors check it.
- **A key store that keeps the RFC's promises** (`KeyStore`, section 9 of the RFC). A counter is taken before anything is awaited and only goes up; an epoch is added once and never an older one after a newer; sending under an epoch again does not restart its counter; and a key id that seals never opens. A new epoch replaces the one that had its low bits, and a page can retire an epoch itself, which is how P1.2's `EpochKeys` ends the two-second grace for frames still on their way under the epoch before.
- **A stream belongs to one person.** The server holds no key and cannot make a frame, but it could route one person's frames into another's stream. Each receiver's transform is told which leaf its stream belongs to and refuses a frame sealed as anyone else. (Among members SFrame has no per-sender authentication, RFC 9605 section 7.2: anyone in the group could seal a frame as another member. The people in the room are not who voice protects against.)
- **Replays.** A receiver remembers the newest counter it opened under a key and which of the 128 before it (two and a half seconds of frames) it has seen. A counter seen before, or older than that, is refused. The counter counts only after the frame is authenticated, so a forged frame cannot move the window.
- **A late key.** A listener handed a frame under an epoch it does not hold yet waits up to 250 ms (`KEY_WAIT_MS`) for that key, with the stream's later frames queued behind it in order, then tries once more. A stream waits once for each epoch the page is given.
- **One worker a page**, for its sender and every receiver ([`sframe.worker.ts`](../web/src/lib/voice/sframe.worker.ts), driven by `FrameCrypto` in [`sframe-client.ts`](../web/src/lib/voice/sframe-client.ts)).

**What is never played, and never sent**

A frame that does not open is dropped before the decoder, which conceals it as it would a lost packet. Each is counted under its reason in the transform's tally.

| Reason | What arrived |
| --- | --- |
| `malformed` | No SFrame header, a header written longer than it needs, or too few bytes for a tag |
| `unknown-key` | A key id this page has no key for: an epoch it was never given, or a context |
| `stale-epoch` | An epoch this page has retired |
| `wrong-sender` | A frame sealed as someone other than the stream's person, or as this page's own leaf |
| `tampered` | The key, the header, the frame or the tag is not what a member sealed |
| `replayed` | A counter already opened under this key, or too far behind to tell |

Frames with no bytes at all (Firefox's padding probes as a direct call starts) are dropped unread and counted as `empty`, apart from `malformed`. On the way out, a frame with no key to seal it under, or sent while the page is held, is dropped and counted `unsent`: no frame leaves a page as plain Opus. A listener handed plain Opus, from a sender with no worker at all, refuses every frame of it.

The header is in the clear, as section 9.2 of the RFC warns: it shows the sender's leaf, the low four bits of the epoch and how many frames that person has sent under it. The voice server already sees who sends and when ([metadata](#threat-model)), so it learns nothing new.

**What it costs**

Alone in a worker, one frame at a time, 3,000 frames of 161 bytes (a 20 ms Opus frame at 64 kbps), with 15 other people sending: a full room's 16 active speakers (Q-5) asks 50 frames sealed and 750 opened of a page each second. Measured by `pnpm voice:check` (`what SFrame costs a page in a full room`).

On this Mac (Apple M5, macOS 27.2, load average about 8 from other work), 2026-11-30:

| Engine | Seal | Open | A full room, of one core |
| --- | --- | --- | --- |
| Chromium | 2.2 µs | 2.9 µs | 0.23% |
| Firefox | 11.0 µs | 11.2 µs | 0.90% |
| WebKit | 9.3 µs | 10.3 µs | 0.82% |

Every frame is sealed or opened long before the next is due (20 ms). Phones are measured from the live site's own tallies at P6.3.

## Testing

- **SFrame:** RFC 9605 appendix C vectors, byte for byte, plus the key id layout, tampering, replay, wrong-sender and wrong-epoch tests, in Vitest (`sframe.spec.ts`). `pnpm voice:check` runs the vectors again on each engine's WebCrypto and sends a real call through the worker, on a page built as the client is and served under the site's CSP (`web/voice/check/`); CI's `voice` job runs it.
- **Browsers under Playwright** (`web/voice/check/browsers.ts`, found by RiverMind Poker on Playwright 1.65 and macOS):
  - **Firefox** takes `media.navigator.streams.fake` and `media.navigator.permission.disabled`. With no sound device, as in CI, `AudioContext.resume()` never settles, so a Firefox check makes no AudioContext and reads WebRTC's statistics.
  - **Chromium**'s fake microphone works on Linux but not on macOS, where `getUserMedia` never settles; a Web Audio tone stands in, which takes the same road from the Opus encoder on (`canCapture`).
  - **WebKit** has a mock microphone once a context has the `microphone` permission. Only one page of a browser captures at a time. Playwright's WebKit on Linux, which CI uses, has no `RTCRtpScriptTransform` (`canTransform`): the checks that need a call are skipped there by name, and the macOS build covers them when `pnpm voice:check` runs on a Mac.
  - Without Web Audio, judge what a page hears by `inbound-rtp` statistics (`totalAudioEnergy`, `concealedSamples`). Chromium counts no energy for a track whose only output is a muted element, so there the analyser is the measure.
- **By hand:** the check page runs in any browser (`/?run`, plus a button for a call through the microphone and one with a tone) and posts what it finds to the server that serves it.

## Sources

- [RFC 9605, SFrame](https://www.rfc-editor.org/rfc/rfc9605.html), sections 4.3 (the header), 4.4 (keys, nonces, sealing), 5.2 (MLS), 7 and 9 (what the header reveals, replay) and appendix C (test vectors). Its text is in `licenses/RFC9605.txt`.
- [RFC 9420, MLS](https://www.rfc-editor.org/rfc/rfc9420.html).
- [Discord's DAVE protocol](https://daveprotocol.com/).
- [MDN, Using WebRTC Encoded Transforms](https://developer.mozilla.org/docs/Web/API/WebRTC_API/Using_Encoded_Transforms).
- RiverMind Poker's `docs/voice.md`, the design this one generalizes.
