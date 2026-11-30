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

## The group key as built (P1.2)

Four files in [`web/src/lib/voice/`](../web/src/lib/voice/) on [ts-mls](https://www.npmjs.com/package/ts-mls) 1.6.4 (with `web/patches/ts-mls@1.6.4.patch`, so its groups match `mls-rs`'s), ported from RiverMind Poker with tables and seats generalized to rooms and members. Nothing a person sees uses them yet: P1.4's service carries their messages, and P2.1 puts them in a room. The ciphersuite is `MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519` (0x0001). ts-mls is always imported by subpath: its package root loads a provider that needs `@noble/hashes`, which it does not declare.

- [`group.ts`](../web/src/lib/voice/group.ts), one member's side. `Member.create` makes the group, naming the service (credential `hollerkey-voice`) as its only external sender. `Member.join` joins by external commit from the GroupInfo the service holds, and refuses a group that names any other external sender; it never asks for a resync, which hangs ts-mls 1.6.4 when the signing key is not in the tree, so a reloaded page joins as a newcomer and the service proposes its stale leaf's removal. `receive` applies what the service passes on. `commitRank` says whose turn it is to commit the removals the service proposed: 0 for the lowest leaf that is not itself going, 1 for the next, who steps in if the first stays quiet. `commit` and `join` return candidates; the member stands until the service accepts, and a losing candidate (`epoch-taken`) is dropped.
- [`delivery.ts`](../web/src/lib/voice/delivery.ts), the service's side, holding no group secret: the latest GroupInfo and a signature key made for the room, in memory. It accepts the first commit made from the current epoch, checks what is public (the next epoch's GroupInfo names only the service, a newcomer adds exactly one leaf with its socket's identity, a member removes only leaves the service asked to have removed), and proposes every still-pending removal again after each accepted commit, since proposals die with their epoch.
- [`group-keys.ts`](../web/src/lib/voice/group-keys.ts), from the group to the audio. `EpochKeys.advance` exports the epoch's base key, `MLS-Exporter("SFrame 1.0 Base Key", "", 16)`, imports it into WebCrypto as a non-extractable key, zeroes the bytes, gives the key to the worker and moves the page's sending to it at once; the epoch before stays open for 2 s (`GRACE_MS`) for frames still on their way. It returns the safety code and the member check.
- [`voice-code.ts`](../web/src/lib/voice/voice-code.ts), the room safety code: four words of BIP-39's English list (`voice-words.json`, MIT, `licenses/python-mnemonic.txt`), 44 bits, from the epoch authenticator stretched through 60 chained rounds of 10,000 PBKDF2-SHA256 iterations with the salt `HollerKey room safety code 1`.

**What a member will apply.** Three things and nothing else, in `group.ts` (and, from Phase 5, rule for rule in `ios/mls/src/lib.rs`): a removal proposal signed by the service, a member's commit of such removals (at least one, and no other proposal), and a newcomer's external commit (its external init alone). In a room with a Room Secret, either commit also carries exactly one PreSharedKey proposal, the room's ([below](#the-room-secret-as-built-p13)), and in a room without one, none. No member can add anyone, remove anyone the service did not name, or change who the external sender is.

**Who is in the group.** A leaf says who it is in a basic credential, `<member>:<publicRef>` (the member's number in the room and the guest's public reference; never the guest's id), signed by a key made for the session. A page compares every leaf of its own copy of the tree with the room's members as the room server reports them, by both together, and holds its sending while any leaf is a stranger. It counts members, not leaves, since a reloaded page's old leaf stays beside its new one until it is removed. Someone the page saw as a member has 3 s after leaving (`DEPARTURE_GRACE_MS`) before they count as a stranger, because their removal takes a proposal, a commit and a round trip; someone never admitted has none. The page must be given the roster before it advances to an epoch, or it counts its own new leaf as a stranger.

**Why the stretching is chained.** A browser runs WebCrypto's work in one queue, the queue the worker seals and opens frames in. RiverMind's first code was one PBKDF2 call of 600,000 iterations, about 50 ms, and every Firefox listener heard a 25 to 50 ms gap at each join and leave. Sixty rounds of 10,000, each fed the last one's output, are the same work in the same order with frames going between rounds. Nothing on a page in voice should make a WebCrypto call longer than a few milliseconds. The 44 bits are few, but someone running both halves of a split room would need about four million tries for each half, each costing about 50 ms of a core, again at every join and leave.

**Measured** (2026-11-30, this Mac, `pnpm voice:check`): a call between two pages of one room's group, a continuous tone playing, someone joining and then leaving 1.5 s apart. With both pages at their own pace, no frame was refused or left unsent and no engine concealed any audio. With the listener's page 60 ms behind, the listener waited for the key at both changes and opened every frame, concealing 25 to 27 ms in Chromium and Firefox and none in WebKit. The safety code of 32 bytes of 7 is `virus stomach entry slice` on all three engines and under Node. In Vitest a room grows to 50 members (Q-5) by external commits in about 9 s, every leaf within the 256 the key id holds, and a seeded random walk of joins, leaves, reloads, simultaneous joins and quiet committers ends every step with one epoch, one base key and one authenticator for everyone.

## The Room Secret as built (P1.3)

A room can be locked with a secret that people share outside HollerKey, so that even a server that adds a member of its own to the group learns nothing. [`psk.ts`](../web/src/lib/voice/psk.ts) makes it into an RFC 9420 External PSK (section 8.4), and `group.ts` carries that PSK in every commit.

- **A link secret** is 16 random bytes (128 bits, the strength of the ciphersuite), unpadded base64url after `#k=` in the invite link's fragment: `https://hollerkey.com/r/<code>#k=<22 characters>`. Browsers never send a fragment. `readFragment` accepts 16 to 64 bytes in the one spelling a value has, beside other `name=value` parts, and calls anything else after `k=` invalid, so a page can say the link is damaged rather than join an open room.
- **A passphrase** is for reading aloud. It is normalized (NFKC, lower case, every run of characters that are not letters or digits one space, so case, spacing and punctuation make no difference), must have at least 12 characters, and is stretched like the safety code: 60 chained rounds of 10,000 PBKDF2-SHA256 iterations, salted with `HollerKey room passphrase 1:<room>`, so frames go on flowing between rounds and every guess costs 600,000 iterations. `newPassphrase` offers six words of the safety code's list (66 bits).
- **The PSK.** Its id is `hollerkey-room-psk-v1:<room>`, and its secret 32 bytes of HKDF-SHA256 over the link secret (salt `HollerKey room secret link 1`) or the stretched passphrase (salt `HollerKey room secret passphrase 1`), with the id as info. Binding the room in means one secret used for two rooms makes two PSKs. The id says nothing of the secret, so nobody can test guesses against it: only a member of the group can tell a right secret from a wrong one.
- **In the group.** `Member.create`, `Member.join` and `Member.commit` take the room's PSK. A newcomer's external commit carries it as a PreSharedKey proposal by value, with a fresh 32-byte nonce, and so does every member's commit of removals. ts-mls 1.6.4 could not put a PSK in an external commit, so the patch gives `joinGroupExternal` an `externalPsks` argument; the receiving side already applied one (RFC 9420 section 12.4.3.2 allows it). A member holding a Room Secret applies a commit only if it carries exactly one PSK proposal, external, with the room's id and a 32-byte nonce, and the PSK's secret goes into the new epoch's key schedule, so a commit made with a wrong secret fails its confirmation tag. A member of an open room refuses any commit that carries a PSK.
- **Why every commit, and not the group's creation.** Epoch 0 holds its creator alone, and its keys come from the creator's own randomness, so there is nothing to bind there; the creator holds the PSK from the start and applies no commit without it. A newcomer's external commit is where binding matters: its new epoch's init secret comes from an HPKE export to the GroupInfo's `external_pub`, not from the epoch before, so anyone holding the GroupInfo, the service included, could start an epoch the members would follow. With the PSK in that commit, nobody without the secret can. A member's commit chains from the epoch before, which already had it; it carries the PSK as well, so one rule holds for every commit.

**What it stops.** The service, or anyone else with the GroupInfo, can make an external commit, but without the secret, or with a guess, every member refuses it, so it never holds an epoch's keys: a frame sealed by a member does not open under the key its own epoch would give it (`tampered`), and its safety code does not match. A guest who opens an invite without its `#k=` cannot join a locked room's voice at all.

**What it does not stop yet.** The service cannot tell a commit with the right secret from one with a wrong one: it accepts the first commit of an epoch, and the members then refuse it. So a newcomer with a wrong or missing secret leaves the members at the epoch before while the service holds the next. Recovering from that, and telling the newcomer the secret does not match, belongs to the room's voice logic (`P1.5`); the service could already do the same harm on purpose, which only denies voice and reveals nothing.

**Where the secret goes.** Only `psk.ts` reads the fragment. The secret, the PSK and the passphrase never go into a commit, a GroupInfo or anything else sent to the service (`psk.spec.ts` searches every byte the service was given in a locked room for each of them). The pages that send nothing over HTTP or the sockets without the fragment are P2.2's invite pages and P3's room screen; `P1.6`'s `psk.check.ts` checks the wire through the real page.

**Measured** (2026-11-30, this Mac, `pnpm voice:check`): each engine's WebCrypto makes the same PSK bytes as Node from a link secret of sixteen 7s and from the passphrase `Velvet harbor, quiet lantern`, and a call between two pages of a locked room is heard through a join with every frame opened, while a newcomer without the secret is refused.

## The working group's test vectors (P1.2)

ts-mls has not had a formal audit, so the pinned package, as pnpm installs it with the patch, is held to the MLS working group's interoperability test vectors on every Vitest run: all sixteen files of [`mlswg/mls-implementations`](https://github.com/mlswg/mls-implementations/tree/main/test-vectors) at commit `89134d5`, every case for ciphersuite 0x0001 and the files for no ciphersuite in particular (411 checks in `web/src/lib/voice/mls-vectors/*.spec.ts`, adapted from ts-mls's own suite, MIT). The working group's repository states no license, so its files are not kept here: [`load.ts`](../web/src/lib/voice/mls-vectors/load.ts) fetches each at the pinned commit, checks its SHA-256 against [`source.json`](../web/src/lib/voice/mls-vectors/source.json) and caches it under `node_modules/.cache/mls-vectors/`. In CI a file that cannot be fetched fails the run; elsewhere its checks are skipped.

## Testing

- **SFrame:** RFC 9605 appendix C vectors, byte for byte, plus the key id layout, tampering, replay, wrong-sender and wrong-epoch tests, in Vitest (`sframe.spec.ts`). `pnpm voice:check` runs the vectors again on each engine's WebCrypto and sends a real call through the worker, on a page built as the client is and served under the site's CSP (`web/voice/check/`); CI's `voice` job runs it.
- **Browsers under Playwright** (`web/voice/check/browsers.ts`, found by RiverMind Poker on Playwright 1.65 and macOS):
  - **Firefox** takes `media.navigator.streams.fake` and `media.navigator.permission.disabled`. With no sound device, as in CI, `AudioContext.resume()` never settles, so a Firefox check makes no AudioContext and reads WebRTC's statistics.
  - **Chromium**'s fake microphone works on Linux but not on macOS, where `getUserMedia` never settles; a Web Audio tone stands in, which takes the same road from the Opus encoder on (`canCapture`).
  - **WebKit** has a mock microphone once a context has the `microphone` permission. Only one page of a browser captures at a time. Playwright's WebKit on Linux, which CI uses, has no `RTCRtpScriptTransform` (`canTransform`): the checks that need a call are skipped there by name, and the macOS build covers them when `pnpm voice:check` runs on a Mac.
  - Without Web Audio, judge what a page hears by `inbound-rtp` statistics (`totalAudioEnergy`, `concealedSamples`). Chromium counts no energy for a track whose only output is a muted element, so there the analyser is the measure.
- **Room Secret:** link and passphrase parsing and derivation, a locked room's joins and leaves, intruders without the secret or with a guess, and a search of everything sent to the service, in Vitest (`psk.spec.ts`); the same PSK bytes and a locked call in each engine in `pnpm voice:check`.
- **MLS:** the working group's vectors ([above](#the-working-groups-test-vectors-p12)), then joins, leaves, removals, simultaneous commits, reloads, the stranger hold and the safety code in Vitest with the service's delivery rules (`group.spec.ts`, `group-keys.spec.ts`, `mls-design.spec.ts`), and a join and a leave during a real call in `pnpm voice:check`.
- **By hand:** the check page runs in any browser (`/?run`, plus a button for a call through the microphone and one with a tone) and posts what it finds to the server that serves it.

## Sources

- [RFC 9605, SFrame](https://www.rfc-editor.org/rfc/rfc9605.html), sections 4.3 (the header), 4.4 (keys, nonces, sealing), 5.2 (MLS), 7 and 9 (what the header reveals, replay) and appendix C (test vectors). Its text is in `licenses/RFC9605.txt`.
- [RFC 9420, MLS](https://www.rfc-editor.org/rfc/rfc9420.html).
- [Discord's DAVE protocol](https://daveprotocol.com/).
- [MDN, Using WebRTC Encoded Transforms](https://developer.mozilla.org/docs/Web/API/WebRTC_API/Using_Encoded_Transforms).
- RiverMind Poker's `docs/voice.md`, the design this one generalizes.
