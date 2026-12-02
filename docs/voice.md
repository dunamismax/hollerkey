# Voice design

How HollerKey's end-to-end encrypted voice works, what it protects against, and what has been measured. A room holds up to 50 people (Q-5). Each section says which step built what it describes.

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

[`web/src/lib/voice/`](../web/src/lib/voice/) holds SFrame and the worker that applies it, with a key id layout for 256 leaves. Nothing a person sees uses it yet: P1.2 gives it keys from the MLS group, and P1.4 and P1.5 put it in a room's voice.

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

Four files in [`web/src/lib/voice/`](../web/src/lib/voice/) on [ts-mls](https://www.npmjs.com/package/ts-mls) 1.6.4 (with `web/patches/ts-mls@1.6.4.patch`, so its groups match `mls-rs`'s). Nothing a person sees uses them yet: P1.4's service carries their messages, and P2.1 puts them in a room. The ciphersuite is `MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519` (0x0001). ts-mls is always imported by subpath: its package root loads a provider that needs `@noble/hashes`, which it does not declare.

- [`group.ts`](../web/src/lib/voice/group.ts), one member's side. `Member.create` makes the group, naming the service (credential `hollerkey-voice`) as its only external sender. `Member.join` joins by external commit from the GroupInfo the service holds, and refuses a group that names any other external sender; it never asks for a resync, which hangs ts-mls 1.6.4 when the signing key is not in the tree, so a reloaded page joins as a newcomer and the service proposes its stale leaf's removal. `receive` applies what the service passes on. `commitRank` says whose turn it is to commit the removals the service proposed: 0 for the lowest leaf that is not itself going, 1 for the next, who steps in if the first stays quiet. `commit` and `join` return candidates; the member stands until the service accepts, and a losing candidate (`epoch-taken`) is dropped.
- [`delivery.ts`](../web/src/lib/voice/delivery.ts), the service's side, holding no group secret: the latest GroupInfo and a signature key made for the room, in memory. It accepts the first commit made from the current epoch, checks what is public (the next epoch's GroupInfo names only the service, a newcomer adds exactly one leaf with its socket's identity, a member removes only leaves the service asked to have removed), and proposes every still-pending removal again after each accepted commit, since proposals die with their epoch.
- [`group-keys.ts`](../web/src/lib/voice/group-keys.ts), from the group to the audio. `EpochKeys.advance` exports the epoch's base key, `MLS-Exporter("SFrame 1.0 Base Key", "", 16)`, imports it into WebCrypto as a non-extractable key, zeroes the bytes, gives the key to the worker and moves the page's sending to it at once; the epoch before stays open for 2 s (`GRACE_MS`) for frames still on their way. It returns the safety code and the member check.
- [`voice-code.ts`](../web/src/lib/voice/voice-code.ts), the room safety code: four words of BIP-39's English list (`voice-words.json`, MIT, `licenses/python-mnemonic.txt`), 44 bits, from the epoch authenticator stretched through 60 chained rounds of 10,000 PBKDF2-SHA256 iterations with the salt `HollerKey room safety code 1`.

**What a member will apply.** Three things and nothing else, in `group.ts` (and, since P5.1, rule for rule in `ios/mls/src/lib.rs`): a removal proposal signed by the service, a member's commit of such removals (at least one, and no other proposal), and a newcomer's external commit (its external init alone). In a room with a Room Secret, either commit also carries exactly one PreSharedKey proposal, the room's ([below](#the-room-secret-as-built-p13)), and in a room without one, none. No member can add anyone, remove anyone the service did not name, or change who the external sender is.

**Who is in the group.** A leaf says who it is in a basic credential, `<member>:<publicRef>` (the member's number in the room and the guest's public reference; never the guest's id), signed by a key made for the session. A page compares every leaf of its own copy of the tree with the room's members as the room server reports them, by both together, and holds its sending while any leaf is a stranger. It counts members, not leaves, since a reloaded page's old leaf stays beside its new one until it is removed. Someone the page saw as a member has 3 s after leaving (`DEPARTURE_GRACE_MS`) before they count as a stranger, because their removal takes a proposal, a commit and a round trip; someone never admitted has none. The page must be given the roster before it advances to an epoch, or it counts its own new leaf as a stranger.

**Why the stretching is chained.** A browser runs WebCrypto's work in one queue, the queue the worker seals and opens frames in. A first design was one PBKDF2 call of 600,000 iterations, about 50 ms, and every Firefox listener heard a 25 to 50 ms gap at each join and leave. Sixty rounds of 10,000, each fed the last one's output, are the same work in the same order with frames going between rounds. Nothing on a page in voice should make a WebCrypto call longer than a few milliseconds. The 44 bits are few, but someone running both halves of a split room would need about four million tries for each half, each costing about 50 ms of a core, again at every join and leave.

**Measured** (2026-11-30, this Mac, `pnpm voice:check`): a call between two pages of one room's group, a continuous tone playing, someone joining and then leaving 1.5 s apart. With both pages at their own pace, no frame was refused or left unsent and no engine concealed any audio. With the listener's page 60 ms behind, the listener waited for the key at both changes and opened every frame, concealing 25 to 27 ms in Chromium and Firefox and none in WebKit. The safety code of 32 bytes of 7 is `virus stomach entry slice` on all three engines and under Node. In Vitest a room grows to 50 members (Q-5) by external commits in about 9 s, every leaf within the 256 the key id holds, and a seeded random walk of joins, leaves, reloads, simultaneous joins and quiet committers ends every step with one epoch, one base key and one authenticator for everyone.

## The Room Secret as built (P1.3)

A room can be locked with a secret that people share outside HollerKey, so that even a server that adds a member of its own to the group learns nothing. [`psk.ts`](../web/src/lib/voice/psk.ts) makes it into an RFC 9420 External PSK (section 8.4), and `group.ts` carries that PSK in every commit.

- **A link secret** is 16 random bytes (128 bits, the strength of the ciphersuite), unpadded base64url after `#k=` in the invite link's fragment: `https://hollerkey.com/r/<code>#k=<22 characters>`. Browsers never send a fragment. `readFragment` accepts 16 to 64 bytes in the one spelling a value has, beside other `name=value` parts, and calls anything else after `k=` invalid, so a page can say the link is damaged rather than join an open room.
- **A passphrase** is for reading aloud. It is normalized (NFKC, lower case, every run of characters that are not letters or digits one space, so case, spacing and punctuation make no difference), must have at least 12 characters, and is stretched like the safety code: 60 chained rounds of 10,000 PBKDF2-SHA256 iterations, salted with `HollerKey room passphrase 1:<room>`, so frames go on flowing between rounds and every guess costs 600,000 iterations. `newPassphrase` offers six words of the safety code's list (66 bits).
- **The PSK.** Its id is `hollerkey-room-psk-v1:<room>`, and its secret 32 bytes of HKDF-SHA256 over the link secret (salt `HollerKey room secret link 1`) or the stretched passphrase (salt `HollerKey room secret passphrase 1`), with the id as info. Binding the room in means one secret used for two rooms makes two PSKs. The id says nothing of the secret, so nobody can test guesses against it: only a member of the group can tell a right secret from a wrong one.
- **In the group.** `Member.create`, `Member.join` and `Member.commit` take the room's PSK. A newcomer's external commit carries it as a PreSharedKey proposal by value, with a fresh 32-byte nonce, and so does every member's commit of removals. ts-mls 1.6.4 could not put a PSK in an external commit, so the patch gives `joinGroupExternal` an `externalPsks` argument; the receiving side already applied one (RFC 9420 section 12.4.3.2 allows it). A member holding a Room Secret applies a commit only if it carries exactly one PSK proposal, external, with the room's id and a 32-byte nonce, and the PSK's secret goes into the new epoch's key schedule, so a commit made with a wrong secret fails its confirmation tag. A member of an open room refuses any commit that carries a PSK.
- **Why every commit, and not the group's creation.** Epoch 0 holds its creator alone, and its keys come from the creator's own randomness, so there is nothing to bind there; the creator holds the PSK from the start and applies no commit without it. A newcomer's external commit is where binding matters: its new epoch's init secret comes from an HPKE export to the GroupInfo's `external_pub`, not from the epoch before, so anyone holding the GroupInfo, the service included, could start an epoch the members would follow. With the PSK in that commit, nobody without the secret can. A member's commit chains from the epoch before, which already had it; it carries the PSK as well, so one rule holds for every commit.

**What it stops.** The service, or anyone else with the GroupInfo, can make an external commit, but without the secret, or with a guess, every member refuses it, so it never holds an epoch's keys: a frame sealed by a member does not open under the key its own epoch would give it (`tampered`), and its safety code does not match. A guest who opens an invite without its `#k=` cannot join a locked room's voice at all.

**A newcomer with the wrong secret** (P1.5). The service cannot tell a commit with the right secret from one with a wrong one: it accepts the first commit of an epoch, and the members then refuse it. Each member that cannot apply a commit made in its own epoch tells the service so (`group.refuse`), and once more than half of the members of that epoch have, the service goes back to it, dropping the newcomer's commit and any made on top of it; the newcomer's room ends with `4412`, and the page says the Room Secret does not match (`explainClose`). The members never left their epoch, so nobody else notices more than a moment's wait for the next join. Only newcomers' external commits can be undone, and only for 60 seconds. A member could refuse an honest newcomer falsely; it takes more than half of the room to keep one out, and the room's moderation (P2.4) removes whoever does it. The service could already deny voice on purpose; none of this reveals anything.

**Where the secret goes.** Only `psk.ts` reads the fragment. The secret, the PSK and the passphrase never go into a commit, a GroupInfo or anything else sent to the service (`psk.spec.ts` searches every byte the service was given in a locked room for each of them). The pages that send nothing over HTTP or the sockets without the fragment are P2.2's invite pages and P3's room screen; `P1.6`'s `psk.check.ts` checks the wire through the real page.

**Measured** (2026-11-30, this Mac, `pnpm voice:check`): each engine's WebCrypto makes the same PSK bytes as Node from a link secret of sixteen 7s and from the passphrase `Velvet harbor, quiet lantern`, and a call between two pages of a locked room is heard through a join with every frame opened, while a newcomer without the secret is refused.

## The app's MLS member as built (P5.1)

The iPhone and iPad app is a member of the same groups as the pages, on [mls-rs](https://github.com/awslabs/mls-rs) 0.58.0 with RustCrypto (`mls-rs-crypto-rustcrypto` 0.24.0) in [`ios/mls/`](../ios/mls/). Rust 1.99.1 is pinned by `rust-toolchain.toml`, and every crate by `Cargo.lock` (`--locked` everywhere; `curve25519-dalek` 5.1.0 for RUSTSEC-2026-0620, and `sha2` 0.11.3 since 0.11.2 was yanked). Licences: [`licenses/mls-rs.txt`](../licenses/mls-rs.txt).

- [`src/lib.rs`](../ios/mls/src/lib.rs), `Member`: `create`, `join` (an external commit), `receive`, `commit`, `commit_rank`, `pending_removals`, `roster`, `base_key` (`MLS-Exporter("SFrame 1.0 Base Key", "", 16)`) and `authenticator`, each as `group.ts` has it. Its `Rules` (mls-rs's `MlsRules`) are `group.ts`'s policy: a removal from `External(0)`, a member's commit of such removals and nothing else, a newcomer's commit of its external init alone, and with a Room Secret exactly one PreSharedKey proposal, external with the room's id (mls-rs itself checks the 32-byte nonce), in either commit; without one, none. A message is applied to a copy of the group, kept only if the group still names the service alone as its external sender. The service's credential is `hollerkey-voice`, a leaf's `<member>:<publicRef>`.
- [`src/psk.rs`](../ios/mls/src/psk.rs), the Room Secret's derivation in Rust: `RoomPsk::from_link` and `from_passphrase` make `psk.ts`'s id and secret byte for byte (HKDF-SHA256, and PBKDF2-HMAC-SHA256 in 60 chained rounds of 10,000 for a passphrase). The caller normalizes a passphrase first, as `normalizePassphrase` does (NFKC, lower case, runs of non-letters and non-digits to one space); the app's normalizer is held to `psk.ts` by fixtures when the app takes passphrases (`P4.3a`). The PSK goes into the client's in-memory PSK store, which mls-rs reads when a commit names it; a member makes every commit, its own and its external one, with the room's PSK proposal.
- [`src/ffi.rs`](../ios/mls/src/ffi.rs) and [`include/hollerkey_mls.h`](../ios/mls/include/hollerkey_mls.h), the C interface (`hk_member_*`, `hk_psk_from_link`, `hk_psk_from_passphrase`; bytes out as `HkBytes`, freed by `hk_bytes_free`). [`build-apple.sh`](../ios/mls/build-apple.sh) builds `HollerKeyMLS.xcframework` (iPhone, Simulator, Mac; about 36 MB of static library each before the app's linker strips it), and [`swift/`](../ios/mls/swift/) is the `HollerKeyMLS` package over it (`VoiceMember`, `VoiceRoomPsk`), whose tests check every value across the interface and `psk.ts`'s known-answer bytes. `HollerKeyKit` takes it as a dependency when the app does voice (`P5.3`). Since `P5.3` the same library holds the app's media transport ([below](#the-apps-media-transport-as-built-p53)).
- [`src/bin/peer.rs`](../ios/mls/src/bin/peer.rs), `hollerkey-mls-peer`: a driver that answers one command a line on stdin, for `pnpm voice:mls`.

**`pnpm voice:mls`** ([`web/scripts/mls-native.ts`](../web/scripts/mls-native.ts)) builds the driver with cargo and plays mls-rs and ts-mls members in one group under `delivery.ts`'s rules: scripted rooms (each kind creating and the other joining, removals, racing commits, a newcomer's commit losing to a member's, the four root-filtered cases the ts-mls patch mends, a removal from another room's service refused, a GroupInfo naming another service refused at join) and 64 seeded random rooms of 40 steps. One room in three is locked with a Room Secret from a random link secret or a passphrase, whose two derivations must agree; in every room, newcomers of either kind with a wrong secret, none, or one where the room has none make commits the service accepts and every member of either kind refuses, and the service rolls back (`rollBack`). After every step every member holds the same epoch, tree, pending removals, authenticator and SFrame base key, and is at its own leaf; the service's roster matches; at the end of a room both kinds' safety codes match.

**Measured** (2026-11-30, this Mac, with other projects' builds and a simulator booting, load average about 280): 75 rooms (64 random), 2,715 checked steps, 1,808 epochs, 1,244 joins and 564 commits of the two kinds, 210 races, 837 refusals of a commit without the room's secret and 132 roll-backs, 33 PSK derivations and 19 safety codes: 21,509 messages applied or refused by members, all agreeing, in 100 s (36 s for 60 rooms at a load of 24). `swift test` on `HollerKeyMLS` passes its six tests on macOS 26.

## The app's frame encryption as built (P5.2)

The app seals and opens frames in Swift on CryptoKit, in [`ios/HollerKeyKit/Sources/HollerKeyKit/Voice/`](../ios/HollerKeyKit/Sources/HollerKeyKit/Voice/), each file the port of one of the page's:

- `SFrame.swift` is `sframe.ts`'s RFC half (with eight sender bits in the key id, `Q-5`): the header, the key and salt, the nonce, `seal` and `open`, and `kid` / `parts(of:)`.
- `SFrameKeyStore.swift` is `KeyStore`: epochs by their low four bits, a newer one taking a slot forgets the older, a retired one refused as `stale-epoch`; one sending key id whose counter is claimed under a lock, so frames sealed at once on two threads never share one; a 128-counter window per sender and epoch, marked only after the frame authenticates; a frame under the app's own key id or on another leaf's stream refused as `wrong-sender`; `hold`; and the same six refusals. It never returns a frame it did not seal or open: `seal` gives a sealed frame or nil, `open` a member's frame or a refusal. Every call is synchronous and takes the lock once, so a real-time audio thread can make it (about 8 µs to seal and 5 µs to open a 161-byte frame on this Mac). CryptoKit's keys carry no use, so the store keeps sealing and opening apart itself. `add(epoch:baseKeyBytes:)` zeroes the exported bytes whatever happens; the key lives in a `SymmetricKey` from then on.
- `SFrameStreams.swift` is `sframe-transform.ts`: `SFrameSender` and `SFrameReceiver` count each stream's frames (`SFrameTally`: frames, bytes, `unsent`, the refusals, `waited`, `empty`). A receiver's `open` waits up to 250 ms for an epoch's key once an epoch, as the worker does; `openNow` never waits, for a transport whose decryptor cannot (`P5.3` chooses).
- `SFrameEpochs.swift` is `EpochKeys` without the MLS member (the app hands it each epoch's base key, leaf and roster from `HollerKeyMLS`): sending under a new epoch at once, the one before open for 2 s, and the group's leaves checked against the room's members, holding the store while any leaf is a stranger, with 3 s for someone who just left. It is on the main actor, with injectable timers. The safety code is the caller's.

**Held to the page** by `SFrameTests` (all 289 header vectors of RFC 9605 appendix C.1 and C.3's 0x0004 frame, from `sframe-vectors.json`) and `SFrameInteropTests` against `Fixtures/sframe.json`, which `pnpm ios:fixtures` writes from `sframe.ts` (`web/src/lib/voice/sframe-ios.spec.ts`): frames a page sealed under three senders and epochs, the app sealing the same bytes from counter 0 through two-byte counters, and a 30-frame listener script whose every outcome, opened or refused and why, the app's store reproduces (every refusal is in it). `SFrameKeyStoreTests` and `SFrameEpochsTests` hold the rest, as `sframe.spec.ts` and `group-keys.spec.ts` do the page's.

## The app's media transport as built (P5.3)

**The choice.** `P5.3` weighed two ways for the app to carry its sealed frames to mediasoup, and took the second:

- (a) A prebuilt WebRTC XCFramework with SFrame in a `FrameEncryptorInterface`. The published binary frameworks give Swift and Objective-C only the `RTCPeerConnection` API, with no frame encryptor; reaching the C++ one means building WebRTC from source (Google's toolchain, tens of gigabytes, hours a build), which CI's macOS runners cannot do on each change. It would also put a second audio stack, and its own idea of the `AVAudioSession`, into an app that may have one owner of it (AGENTS.md section 8). Not tried beyond this reading.
- (b) **[str0m](https://github.com/algesten/str0m) 0.26.0**, WebRTC in Rust without I/O of its own, in [`ios/mls/src/transport.rs`](../ios/mls/src/transport.rs), beside the MLS member in the same static library, with the app's own audio on `AVAudioEngine`. Taken: it builds for the iPhone, the Simulator and the Mac with the crate's existing `build-apple.sh` (about two minutes for all three from clean), it carries ciphertext it cannot read, and the whole path, from the microphone to the socket, is code this repository holds.

**What it is.** One `Transport` per mediasoup `WebRtcTransport` (`transport.create`'s answer): str0m in RTP mode through its direct API (no SDP), ICE controlling against mediasoup's ICE-lite, DTLS as the client, SRTP keyed from DTLS. The app's side of `transport.connect` is `{ role: 'client', fingerprints: [{ algorithm: 'sha-256', value }] }`. Each transport has a UDP socket connected to the media server's first UDP candidate and a thread that reads it and keeps str0m's clock; a frame is sent on the caller's thread under the same lock. Opus is payload type 111, as the Router names it (`MEDIA_CODECS`). **No header extension is written or asked for** (the extension map is empty): the audio-level one would tell the server who speaks, and the service refuses a producer that names it. **Fail-closed by construction:** the transport has no codec and no key. `send` takes a payload the app has already sealed (`SFrameKeyStore`), and a packet that arrives is handed back as it came, for the app to open or drop; a frame before DTLS is up is dropped. `restart_ice` takes `transport.restart`'s new credentials, and DTLS, SRTP and every stream stand. The C interface is `hk_transport_*` in [`include/hollerkey_mls.h`](../ios/mls/include/hollerkey_mls.h).

**Its cryptography is RustCrypto alone.** str0m's own `rust-crypto` backend turns on dimpl's `rcgen` feature for its DTLS certificate, which builds AWS-LC, a C library with a licence of its own, into the app for one self-signed certificate. [`ios/mls/src/crypto/`](../ios/mls/src/crypto/) is str0m's provider without it: dimpl 0.9.0's DTLS on its RustCrypto backend, str0m-rust-crypto 0.7.0's SRTP (`srtp.rs`, as published) and hashes, and a certificate made with `p256` and `x509-cert` (ECDSA P-256 with SHA-256, a random 128-bit serial, as Firefox wants, a year's validity, no extension). The certificate is checked only by its fingerprint, which the app hands the service over the signalling socket it opened with its voice token. `cargo tree` shows no `-sys` crate. Licences: [`licenses/str0m.txt`](../licenses/str0m.txt).

**Held to mediasoup** by **`pnpm voice:transport`** ([`web/scripts/transport-native.ts`](../web/scripts/transport-native.ts), CI's `ios-mls` job): it builds the crate's driver (`hollerkey-transport-peer`) and stands it against a real mediasoup Router set up as the voice service's is. The send transport connects (ICE, DTLS, SRTP); 60 payloads of a sealed frame's sizes reach a keyless listener at the Router (a `DirectTransport`, as `tap-server.ts`) byte for byte and in order, none carrying the audio level; the receive transport consumes a producer of the Router's own and every payload reaches the app unchanged; and after an ICE restart under new credentials, frames still arrive.

**Not yet:** TCP candidates (a network that blocks UDP `3479`), and an IPv6-only network that reaches the server's IPv4 address through NAT64: the socket takes the literal address the service announces, and on an iPhone that address must first go through the system's resolver to be synthesized. Both are for the app's side of `P5.3` and the real-device check (`P6.3`).

## The app's voice session as built (P5.3)

The app's side of a room's voice is in [`ios/HollerKeyKit/Sources/HollerKeyKit/Voice/`](../ios/HollerKeyKit/Sources/HollerKeyKit/Voice/), each file the port of the page's:

- `VoiceSignals.swift` is `signalling-client.ts`: requests over the `/voice` socket (the app's `RoomSocket`), answered by `id` in order, and notices handed on in order. It sends no `Origin` ([below](#the-voice-service-as-built-p14)). `commitEpoch` reads a commit's epoch from its RFC 9420 encoding, as `group.ts` does, for `group.refuse`.
- `VoiceSession.swift` is `room.ts`'s `VoiceSession`: hello; the receive transport, and the send transport with the microphone; the group made or joined by external commit from whatever GroupInfo a refusal names (`VoiceMember`, mls-rs); each epoch's base key into `SFrameEpochs` with the group's leaves checked against the room's members; the producer made paused while the talk key is up; a consumer for everyone sending, each opened only as the leaf the service names; the service's notices in order (`mls`, `producer`, `consumer.closed`, `left`, `peer`, `silenced`, `media.reset`); removals committed at this member's rank; a newcomer's commit it cannot apply refused to the service; ICE restarted when a transport loses its path and the session given up when it is not back in 3 s (or never connects in 10 s).
- `VoiceMedia.swift`: the sender encodes each 20 ms frame, seals it (`SFrameSender`) and hands it to the send transport, on a queue of its own, and encodes nothing while sending is off; a frame that cannot be sealed is dropped and counted (D-2). Each listener opens its stream's frames in order (`SFrameReceiver`, waiting up to 250 ms for an epoch's key once an epoch), decodes them and hands them to the device's audio (`VoiceAudio`), with its level after decryption for the speaking ring.
- `OpusCodec.swift`: Opus on Apple's own codec through `AVAudioConverter`, 48 kHz mono in 20 ms frames, no third-party library. Apple's encoder writes CELT fullband frames (TOC `0xf8`), plain RFC 6716 Opus that every browser decodes.
- `NativeVoice.swift` is `VoiceRoom`: a voice token from `POST /api/rooms/{id}/voice` for each session, the Room Secret's PSK from the link's `#k=` (`VoiceRoomPsk`, Rust), a new session after a close a room comes back from (`1001`, `1005`, `1006`, `1011`, `1012`, `1013`) at 0.25 s to 8 s, `unreachable` after two sessions whose audio never got through, and every end said in words.

**Held to the pages** by **`web/voice/check/native.check.ts`** (`pnpm voice:check`, on macOS: CI's `voice` job runs on Linux and skips it): `hollerkey-voice-peer`, an executable of the kit that runs `VoiceSession` on this Mac with a tone for a microphone, and a browser on the check page in one room on the real voice service, the page making the group and then the app, in Chromium, Firefox and WebKit. Both sit at one epoch with the room's members checked; the page hears the app's leaf as sound whose loudest frequency is the app's tone, opened with no refusal; the app opens every frame of the page's with no refusal, decodes all of them, and (in Chromium, which sends the check page's own tone) hears the page's frequency. The kit's `VoiceSessionTests` hold the commit reader, the reading of `transport.create`'s answer, the capabilities the app asks for (no header extension), Opus carrying a tone, and the words.

## The browser audio pipeline as built (P1.5)

[`room.ts`](../web/src/lib/voice/room.ts) is a page's voice: `VoiceRoom` holds the person's choices (microphone, mutes, sending, deafened, bitrate) across `VoiceSession`s, one a connection, each with its own worker and keys.

- **The microphone** ([`microphone.ts`](../web/src/lib/voice/microphone.ts)) is asked for only once the person chooses to talk, mono, with the device and the browser's echo cancellation, noise suppression and gain control as chosen. A refusal is explained in plain words and leaves the person listening.
- **Its processing** ([`processing.ts`](../web/src/lib/voice/processing.ts)) runs on an AudioContext of its own at 48 kHz: RNNoise ([`denoise.ts`](../web/src/lib/voice/denoise.ts), WebAssembly in an AudioWorklet, one channel set explicitly so a stereo microphone is not halved, loaded only when asked for), then the noise gate. When that context stops (its clock still for 1.5 s while it says it runs), the raw microphone takes its place and the page says why.
- **The noise gate (VAD)** ([`gate.worklet.js`](../web/src/lib/voice/gate.worklet.js), [`gate.ts`](../web/src/lib/voice/gate.ts)), off by default, for clean open-microphone calls. Each 128-sample block's level against a threshold from -30 dBFS (sensitivity 0) to -70 dBFS (sensitivity 1), -50 at the middle: it opens within a block, stays open 250 ms after the level last passed the threshold (and while it stays above half of it), and fades out over 80 ms. Closed, it passes silence, which DTX sends as almost nothing.
- **Opus presets** ([`settings.ts`](../web/src/lib/voice/settings.ts)): Low-Bandwidth 24 kbps, Standard 64 kbps in a call and 48 kbps on a walkie-talkie channel, Studio 96 kbps; all mono, 20 ms frames, in-band FEC, DTX, and `zeroRtpOnPause`. The bitrate is the encoder's average and the sender's maximum, and changes during a call.
- **Sending.** A producer is made paused at the service while the person is not sending (a walkie-talkie's key up, a mute), so it never holds one of the room's speakers' places (16, or 8 in a room of more than 25: `Q-15`). A pause stops at the page and then at the service; a resume asks the service first and stays silent if refused (`too-many`).
- **Playback** ([`playback.ts`](../web/src/lib/voice/playback.ts)): each voice through a gain (0 to 200%), a stereo panner (`panAt` spreads voices from -0.7 to 0.7; spatial playback off puts them all in the middle) and an analyser whose level lights the speaking ring after decryption. Chromium cancels echo only on what a peer connection plays, so there the mix goes through a pair of local peer connections (stereo Opus at 256 kbps in 10 ms frames, jitter buffer target 0) into an audio element, found by `navigator.userAgentData`; Firefox and Safari play the graph directly. The chosen speakers go to the element or the context (`setSinkId`). With no Web Audio, or a graph that stops rendering, each voice plays from its own element (up to 100%) and its ring is lit from WebRTC's statistics. Every audio element is in the page, hidden and `playsinline`, and is taken out when its voice or the room goes; an element found paused when its track comes back from a mute is played again; and a context WebKit reports as `interrupted` (a call, or the audio hardware changing as the microphone starts) counts as held and is asked to resume at once while the page is shown, falling back to the elements if it stays away. These three came from voice on two real iPhones, where an element out of the document, a track that starts muted and an interrupted context could each leave a room silent; no iPhone has run HollerKey's page yet (`P6.3`).
- **Recovery.** A transport that loses its path starts ICE again under new credentials; one not back within 3 s (or not connected within 10 s at first) ends the session, and the room comes back with a new token and a new group, waiting 0.25 s to 8 s between tries for up to two minutes. Two sessions running whose audio never reached the media server end the room with `4504`. A browser back online restarts ICE at once.
- **Measured** (2026-11-30, this Mac, `pnpm voice:check`'s `room.check.ts` on the real voice service, in Chromium, Firefox and WebKit): two and three people hear each other keyed from their group through joins and leaves; a newcomer with a wrong secret and one with none are each closed with `4412` within a few seconds while the two members stay at their epoch and safety code, and someone with the secret then joins; mutes stop audio at the service; a walkie-talkie producer made paused sends nothing until keyed; Playback runs through the loopback in Chromium and directly in Firefox and WebKit, lights both rings, and takes volumes of 0 and 200% and places of ±0.7, and with no Web Audio plays from elements with rings from statistics; the gate at sensitivity 0 keeps a -43 dBFS tone out and lets it through at 1, at the low preset's 24 kbps; RNNoise and the gate load under the site's CSP and carry a voice (Chromium and Firefox; Playwright's WebKit stops rendering Web Audio once it captures); and after the service restarts everyone is back in a new group in under a second, mutes kept.

## The room page's voice (P3.2)

[`voice.svelte.ts`](../web/src/lib/room/voice.svelte.ts) (`RoomVoice`) is what `/r/[code]` shows of a room's voice and what its controls do, over `VoiceRoom`. The person joins with the microphone or listening only; the click starts playback before anything waits. The token comes from `POST /api/rooms/{id}/voice` and the page connects to `/voice` on its own origin. In a Walkie-Talkie channel the microphone sends only while the talk key ([`talk-key.ts`](../web/src/lib/room/talk-key.ts)) is down and the floor allows it; in a Call or a Meeting it sends unless the person muted themself. The Room Secret, from the `#k=` fragment or a passphrase typed before joining, becomes the PSK in the page and goes to `VoiceRoom` alone.

What two real iPhones taught a page's voice controller is here from the start:

- The hardware microphone track (`mic.raw`) is watched for `ended`, never `mic.track` (the processing's own, which never ends). The page forgets the microphone before it closes it, so its own close is not taken for a failure. A microphone that stops is opened again once; failing that the person listens only, is told so, and is off the floor.
- While a join is under way the join controls are disabled, and every problem (no encryption in this browser, a damaged secret, the transport, the keys, noise suppression, the microphone) is said in words on the screen.
- A hidden page, a window that loses focus (a latched key too), a microphone the system mutes (an iPhone taking a call) or an `interrupted` audio context lets go of the key, and with it the floor, at once. Coming back runs `Playback.resume()` and checks that the microphone is still live.
- **The Audio Session API** ([`audio-session.ts`](../web/src/lib/voice/audio-session.ts)). Decided from the W3C draft (https://w3c.github.io/audio-session/, which Apple's WebKit engineers edit): under `auto`, a page whose only sound is Web Audio resolves to `ambient` (an AudioContext's default type), and on an iPhone the ambient category is the one the ring/silent switch silences. A listen-only member hears the room through `Playback`'s Web Audio mix, so with the switch on they would hear nothing. Where `navigator.audioSession` exists, the page sets `play-and-record` while it has a microphone, `playback` while in voice listening only, and `auto` out of voice; other browsers are left alone. The draft does not say what an iPhone does with the switch, so whether this is right on a real phone is `P6.3`'s check.

`voice.spec.ts` drives `RoomVoice` against stand-ins for the voice room, the microphone and playback (each item above, the keyboard, a Call's mute, the PSK). [`voice.e2e.ts`](../web/e2e/voice.e2e.ts) drives the real page: the built Node server and voice service behind a proxy that does Caddy's part ([`voice-site.ts`](../web/e2e/voice-site.ts)), two people in Chromium whose microphones are a tone, the same safety code on both screens, a ring lit on one page by the other's tone after decryption, busy, Space and V, a hidden page, a latch, listening only and leaving, with no layout shift and no CSP violation. It then repeats `psk.check.ts`'s search through the page, with a `#k=` link and with a passphrase: every request, frame both ways, console line, and both servers' logs, with no spelling of the secret, the passphrase or the PSK in any of them, while the PSK's id is found inside the MLS messages. [`voice.live.ts`](../web/e2e/voice.live.ts) runs two people through the live site the same way (`pnpm e2e:live`).

## The working group's test vectors (P1.2)

ts-mls has not had a formal audit, so the pinned package, as pnpm installs it with the patch, is held to the MLS working group's interoperability test vectors on every Vitest run: all sixteen files of [`mlswg/mls-implementations`](https://github.com/mlswg/mls-implementations/tree/main/test-vectors) at commit `89134d5`, every case for ciphersuite 0x0001 and the files for no ciphersuite in particular (411 checks in `web/src/lib/voice/mls-vectors/*.spec.ts`, adapted from ts-mls's own suite, MIT). The working group's repository states no license, so its files are not kept here: [`load.ts`](../web/src/lib/voice/mls-vectors/load.ts) fetches each at the pinned commit, checks its SHA-256 against [`source.json`](../web/src/lib/voice/mls-vectors/source.json) and caches it under `node_modules/.cache/mls-vectors/`. In CI a file that cannot be fetched fails the run; elsewhere its checks are skipped.

## The voice service as built (P1.4)

`hollerkey-voice` is a process of its own (D-8): [`web/voice/server.ts`](../web/voice/server.ts), bundled with its dependencies into `build/voice/voice.js` by [`web/vite.voice.config.ts`](../web/vite.voice.config.ts), with mediasoup's worker binary beside it, sharing no chunk with the site's `build/start.js`. A deploy restarts it only when `build/voice/`, its unit or its key changed, so a site deploy leaves conversations alone. Its parts are in [`web/src/lib/server/voice/`](../web/src/lib/server/voice/), and [docs/protocol.md](protocol.md#voice-signalling-v1) has the wire.

- **Signalling on loopback.** `127.0.0.1:4325`, behind Caddy's `/voice`. A browser's handshake must come from an origin in `VOICE_ORIGINS` (`https://hollerkey.com`), and `null` is never one: a sandboxed page sends it. A handshake with no `Origin` at all is admitted: no browser can send one without it, and the iPhone and iPad app's native voice (`P5.3`) sends none, as it sends none to the API and `/ws`; its voice token is what lets it in (`origins.ts`). `/healthz` says whether a worker is up and the announced name resolves, with counts of workers, rooms and people.
- **Admission.** A voice token from the room server, for one room and one member, good for 60 seconds and one socket ([protocol](protocol.md#voice-signalling-v1)). The voice key that signs tokens is HMAC-SHA256 of the site's secret under `hollerkey voice token key v1`; the service holds only it (`/var/lib/hollerkey/voice-key`, handed to the unit as a credential), so it can neither sign a session cookie nor read one.
- **Who may be in a room.** The room server sends a signed list of each room's members, blocks and silences whenever they change (`POST /members`, `voice-members:v1:`), and sends it again from one second up to thirty until the service answers 204 ([`api/voice.ts`](../web/src/lib/server/api/voice.ts)), so a restart of either side never drops a departure or a kick. Whoever leaves the list is closed (`4403`) and their leaf proposed for removal; two people of whom one blocked the other never hear each other; a silenced person's producer is closed and none is accepted until the silence ends.
- **Each room in order.** A room is a mediasoup Router and an MLS delivery service ([above](#the-group-key-as-built-p12)). Its requests and departures run one at a time (`Room.serial`), so the delivery service sees one commit at a time and everyone hears each change in the order it happened. A departing person's consumers close before anyone hears they left. The last to leave closes the room, and a room opened for someone then refused is closed at once.
- **Audio privacy.** The Router's audio-level header extension is left out of what a client is given, and a producer that names it is refused, so the server never learns who is speaking from the packets; speaking rings are computed on each device after decryption. Opus is offered with in-band FEC.
- **Speakers at once** (Q-5, Q-15, `P2.3`). A room carries up to 50 people and at most `speakerCap(people)` producers that are not paused: 16 in a room of up to 25 people (`MAX_SPEAKERS`), and 8 in a room of 26 to 50 (`LARGE_ROOM_SPEAKERS`), so a full room forwards at most 8 × 49 = 392 streams, inside the ~600 a worker core carries on `ubuntu-vm` (below). Someone already sending when the room grows past 25 keeps sending; nobody else starts until fewer than 8 do. A walkie-talkie's producer is made paused and resumed while its key is held, so a channel of 50 holds 50 producers; with Single-Speaker Floor Control (the default, `Q-18`) the room server lets one key be down at a time ([protocol.md](protocol.md#the-floor-of-a-walkie-talkie-channel)), and with Open PTT the cap applies.
- **A pool of workers** (Q-14). `VOICE_WORKERS` mediasoup workers (by default one a core, at most four), each with one WebRtcServer, since a WebRtcServer belongs to one worker: worker n listens on UDP and TCP `VOICE_MEDIA_PORT + n`. A room opens on the worker carrying the fewest rooms and stays there. hollerkey.com runs one worker on `3479`, the one port forwarded to it, until the owner forwards more; P1.6 measures what one worker carries there.
- **A worker that dies** takes only its own rooms: their people are closed with `1012` and come back into a new room and group, on whichever worker then carries the fewest, while other workers' rooms go on. The worker is started again on its port. One that dies more than three times in a minute is given up, and when every worker is given up the service exits for systemd to start it again.
- **A changing public address.** `VOICE_ANNOUNCED_HOST=hollerkey.com` is looked up every minute; when the router's address changes, every WebRtcServer starts again under it, every client is told `media.reset`, and the groups stand.
- **What it logs:** counts, durations, worker numbers and error codes, never a room, an invite, a callsign, a reference, a token or an address (`log.ts` redacts them as a second line).
- **Measured** (2026-11-30, this Mac): the bundle starts two workers on two ports, refuses a foreign or `null` origin (403) and an unsigned list (401), carries a group create and join end to end with tokens from the room server's `Voice`, takes a member the room server drops out within a fraction of a second (`4403`, then a 403 for their next token), and replaces a worker killed with SIGKILL in about a second while `/healthz` stays `ok`.

## Verification and measurements (P1.6)

Every check below runs in `pnpm voice:check` and in CI; the measurements are run by hand ([CONTRIBUTING.md](../CONTRIBUTING.md#voice-checks-and-measurements) has the commands). Figures are from 2026-11-30, on this Mac (Apple M5, macOS 27.2, Playwright 1.65.1's browsers, everything on one machine, load 6 to 17 from other work on it) unless they say ubuntu-vm.

### What a copy of the audio is worth: the keyless listener

[`tap-server.ts`](../web/voice/check/tap-server.ts) is a test build of the voice service: `voice/server.ts` as it is, with a listener at the SFU that holds no key, as the server's operator could attach one. Through mediasoup's observers it consumes every producer on a `DirectTransport` of its Router from the moment the producer exists, and keeps each packet's payload, sequence number and header extensions. Nothing bundles or deploys it; only [`tap.check.ts`](../web/voice/check/tap.check.ts) starts it.

Three people in one engine talk through it: a alone (epoch 0), b arriving (1), c arriving (2), a leaving (3). Then:

- **It got every frame**: each producer's packets from the start, no sequence number skipped, at least as many as anyone received.
- **Every frame is sealed, and nothing else**: an SFrame frame naming its producer's own leaf, under one of the four epochs. Packets carry `mid`, never the audio level.
- **Each person opens exactly their own epochs.** The check page keeps the non-extractable base keys its room was given (a wrapper round `FrameCrypto.addEpoch` in [`voice/check/room.ts`](../web/voice/check/room.ts); the site keeps nothing of the kind) and tries them on every frame kept. a opens epochs 0 to 2 and nothing said after it left; c opens 2 and 3 and nothing said before it arrived; b opens 1 to 3. No frame opens under no key of the group.
- **The copy holds no sound.** Three seconds of each person's epoch-2 frames through WebCodecs' Opus decoder: opened by b, the tone each sent stands 61 to 74 dB above its surroundings in Chromium, 62 to 63 dB in Firefox and 28 to 66 dB with WebKit's mock microphone; as kept, the decoder refuses 0 to 5 of 150 frames and makes noise of the rest, where the tone's pitch stands at most 7.4 dB above its surroundings (the check allows 10, and wants 10 dB between the two).

Each person sealed 48 to 175 frames under each epoch they were in, and none outside them.

### The Room Secret on the wire

[`psk.check.ts`](../web/voice/check/psk.check.ts) puts two people in a locked room on a voice service whose log it keeps: once with the secret in each page's own `#k=` fragment, read as the site reads it (`readFragment`), and once with a spoken passphrase, typed by each in a different case and punctuation. They hear each other under one epoch and one safety code. The check keeps every request each page makes (address, headers, body), every WebSocket frame both ways, every console line and the service's log, and finds none of the link secret, the passphrase (as said, as typed, normalized) or the PSK made from either: not as text, not in base64, base64url or hex, and not as bytes inside any base64 run of a frame, which is where the MLS messages are. The PSK's id, which every commit carries in the clear, is found there, so the search does see into the MLS messages. No request carries `#k=`. The service's log names neither the secret nor the room. [`voice.e2e.ts`](../web/e2e/voice.e2e.ts) runs the same search through the room page ([below](#the-room-pages-voice-p32)).

### Recovery

[`recovery.check.ts`](../web/voice/check/recovery.check.ts), through [`relay.ts`](../web/voice/check/relay.ts) where the network must misbehave: a UDP relay between the pages and the media port, with a mapping for each page as a home router has. The service listens on loopback and announces the relay (`VOICE_ANNOUNCED_ADDRESS`), so all audio passes through it. The target for each is five seconds.

| What happened | What comes back | Measured: Chromium, Firefox, WebKit |
| --- | --- | --- |
| The voice service restarted (`room.check.ts`, P1.5) | A new group, mutes kept | 0.71, 1.24 and 0.80 s from the SIGTERM to three people talking again |
| The media worker died (`kill -9`) | A new group, on the worker started in its place; every mute, self-mute and deafen as it was | 0.65, 0.86 and 0.86 to 0.97 s from the kill to four people talking again |
| The network went for 1.5 s and came back as another | The same group, epoch and streams: ICE again under new credentials (`transport.restart`) | 0.24, 0.21 and 0.47 s from the network's return to audio both ways |

- **A join and a leave over a bad network** (audio up to 60 ms late each way, out of order, 5% lost; signalling on time) cost no frame its key in any engine: everything sealed under the epoch before arrived inside the grace.
- **A network that carries signalling and no audio** ends the room with `unreachable` (4504) after two sessions whose media never connected.
- **A full service** refuses a third person with `full` (4503); restarted with room for one, it takes one of two back and tells the other it is full; gone for good, the room ends once the person still trying gives up (1006).

In the full run of `pnpm voice:check` (101 passed), WebKit's worker check once missed its ten seconds under the load of the run; alone it passed four times in four at 0.86 to 0.97 s.

### Delay

**How it is measured.** Each person's page plays marks into the call and times the marks it hears from the others ([`delay.ts`](../web/voice/check/delay.ts), [`marks.worklet.js`](../web/voice/check/marks.worklet.js)), both ends on the audio thread against the wall clock, so two pages on one machine agree within a block or two. A mark is a tone burst, or a voice-like one (`mark: 'voice'`) that RNNoise does not take for noise. `raw` hears each track as it leaves the peer connection; `site` sends as the site does (RNNoise when asked) and listens where the site's Playback mix leaves the graph. 20-second windows (`MEASURE_SECONDS=20`), load 9 to 17.

Milliseconds, mouth to ear: median and 95th percentile, a range being the listeners of a pair or of a room.

| What the audio passes | Listener | Median | 95th | Jitter buffer |
| --- | --- | --- | --- | --- |
| The call alone: Opus, SFrame, the service, the jitter buffer, the decoder | Chromium | 68 to 70 | 79 to 90 | 32 to 33 |
| | Firefox | 75 to 79 | 81 | 41 to 46 |
| | Chromium and Firefox, each hearing the other | 65 to 76 | 70 to 78 | 33 to 38 |
| The call and Playback (gain, panner) | Chromium, through its loopback | 127 to 132 | 131 to 134 | 31 |
| | Firefox, direct | 80 to 84 | 108 to 129 | 52 to 57 |
| The call and Playback, voice marks | Chromium | 124 to 138 | 124 to 142 | 22 to 38 |
| | Firefox | 59 to 84 | 61 to 90 | 33 to 52 |
| RNNoise at the speaker, the call, Playback: the default | Chromium | 164 to 167 | 167 to 170 | 25 to 31 |
| | Firefox | 80 to 91 | 85 to 98 | 35 to 38 |
| Nine in a room, one playing marks, the call alone | Chromium, eight listeners | 63 to 78 | 65 to 81 | 30 to 34 |
| | Firefox, eight listeners | 65 to 74 | 82 to 92 | 39 to 41 |

- **The call itself** is 60 to 90 ms on a perfect network: a 20 ms frame fills before it is sent, Opus looks 6.5 ms ahead, and the jitter buffer holds 30 to 45 ms even with every packet on time. The service adds nothing that shows; nine in a room hear as two do.
- **RNNoise** adds 30 to 40 ms as the page uses it (20.7 ms of its own, below, and the rest carrying the microphone through its AudioContext).
- **Chromium's loopback** (the local pair of peer connections that lets Chromium cancel the echo of what Web Audio plays, P1.5) is a second encoder and jitter buffer: about 60 ms with its 10 ms frames.
- **Against the target** (a 95th percentile under 150 ms): the call alone meets it in every engine, and so does the site's default in Firefox (85 to 98). The default in Chromium is 167 to 170 ms; without RNNoise it is just inside (131 to 134). ITU-T G.114 puts most conversations untroubled under 150 ms one way and still workable beyond. Whether Chromium on real hardware needs the loopback to cancel echo is for a real device (`P6.3`); the mix could then play direct and read as Firefox does.
- **WebKit** cannot be timed with marks here: Playwright's build stops rendering Web Audio once it captures. Its jitter buffer held 125 to 146 ms of its own mock microphone's bursts in a pair and in a room of nine, and in a room with Chromium and Firefox every listener's buffer of the WebKit speaker grew to 390 to 580 ms. That is the mock microphone, not WebKit's listening; Safari with a real microphone is `P6.3`'s.
- **Found:** across engines, launched by the measure itself, Playback started in `elements` mode for both Chromium and Firefox (each voice on its own `<audio>`), so that row (161/245 and 95/151) is not comparable and is left out. In the pair runs it chose the loopback and direct graphs as the site does.

### Packet loss and jitter

**How it is measured.** One person plays recorded speech (the Mac's own voice reading a few radio calls, round and round) to another through the relay, which loses a share of the packets and holds the rest 30 ms, give or take 30, so they also arrive out of order. The listener's own WebRTC statistics say how much of what it played was made up to cover a gap (`concealedSamples` over `totalSamplesReceived`). Each condition runs 20 seconds after 10 to settle; `pnpm voice:measure loss` writes ten seconds of what the listener heard under each to `artifacts/voice-loss/`. A tone would measure the wrong thing: Opus codes a tone in its music mode, which has no in-band FEC.

Concealed audio, as a share of what the listener played (the speaker in the same engine):

| Network | Chromium | Firefox |
| --- | --- | --- |
| Clear | 0% | 0% |
| 30 ms of jitter both ways, nothing lost | 0.15% | 0.20% |
| 2% lost to the listener | 0.20% | 0% |
| 5% lost to the listener | 0.72% | 0.69% |
| 10% lost to the listener | 2.35% | 3.06% |
| 2% lost from the speaker | 0.35% | 0.62% |
| 5% lost from the speaker | 0.87% | 0.81% |
| 10% lost from the speaker | 2.04% | 2.29% |
| 5% lost both ways | 1.92% | 1.67% |

Every row with loss also has the jitter. The target, under 5% concealed at 5% lost, is met six times over on one bad leg and two and a half times over on both.

- **Opus repairs most of it.** mediasoup tells each speaker the worst loss among their listeners, and the encoder then puts a coarse copy of each frame in the packet after it: the listener counted 700 to 830 repaired packets in each lossy window (`fecPacketsReceived`), so a single lost packet costs nothing. Nothing is sent again: no browser lists NACK for audio.
- **Jitter costs delay, not sound.** With 30 ms of jitter each way the jitter buffer grew from 30 to 40 ms to 70 to 120 ms (Firefox up to 190 with loss), on top of the network's own delay.
- **`packetsLost` is no guide** with packets out of order: the browsers counted 11 to 25% lost under conditions that lost 2 to 10%. What was concealed is the measure.
- **WebKit** (listening to a Firefox speaker, read by its statistics) was measured too, but halfway through its run another project's iOS Simulator work took this Mac's load from 13 to over 300, and its figures from then on (15% concealed at 5% lost, with a 951 ms jitter buffer) measure the machine, not the network. Its clear and jitter-only rows read 0.03% and 0.48%. A quiet rerun, and `scripts/voice-measure-linux.sh` (the same through `tc netem` in Linux browsers), are left for `P6.4`.

### RNNoise

[`denoise.check.ts`](../web/voice/check/denoise.check.ts) loads the worklet and the WebAssembly under the site's CSP in each engine (no violation) and runs RNNoise on an OfflineAudioContext over a seeded room (a fan, a keyboard, three muffled voices) with a voice-like signal over its middle half ([`denoise.ts`](../web/voice/check/denoise.ts)):

| | Chromium | Firefox | WebKit |
| --- | --- | --- | --- |
| The room's noise taken out where nobody speaks | 16.6 dB | 20.6 dB | 16.6 dB |
| The speech kept | -4.5 dB | -4.5 dB | -4.5 dB |
| Delay | 20.7 ms | 20.7 ms | 20.7 ms |
| Of one core | 0.7 to 0.9% | 0.6% | 0.9% |

The delay is the processor's 640-sample ring (13.3 ms) and RNNoise's 10 ms frames; the check fails above 22 ms. The voice-like signal loses 4.5 dB because RNNoise takes part of it for noise; with real speech an earlier measurement of the same module found the room 30 dB quieter and the speech at −0.1 dB. Against the browser's own noise suppression, through Chromium's file-fed microphone on Linux (`scripts/voice-measure-linux.sh denoise`, not rerun here), that earlier measurement found the room 16.8 dB quieter with the browser's alone, 32.8 dB with RNNoise alone and 25.6 dB with both, the voice within 0.3 dB each time.

### Capacity

`pnpm voice:load` ([`scripts/voice-load.ts`](../web/scripts/voice-load.ts)) fills one mediasoup worker, set up as the service sets its own, with rooms whose audio arrives encrypted (SRTP) and is forwarded, encrypted again, to everyone else in the room: the work of a call without the browsers, 50 packets a second of 181 bytes (a 64 kbps Opus frame under SFrame) from each person talking, and never a pause. A room lives on one worker (P1.4), so one worker's figures are one room's ceiling.

On ubuntu-vm (AMD Ryzen 7 5800H, 8 vCPUs, Linux x64, Node 26.13.1, load 1.4 to 2.0 beside the live sites), run from the deploy's own build tree of `370390a` through a scratch directory, fifteen seconds each:

| Rooms | People in each | Talking in each | Worker, of one core | Worker memory | Sent |
| --- | --- | --- | --- | --- | --- |
| 1 | 4 | 4 | 3.0% | 15 MB | 1.1 Mbps |
| 4 | 4 | 4 | 10.5% | 22 MB | 4.3 Mbps |
| 16 | 4 | 4 | 34.8% | 51 MB | 17.3 Mbps |
| 16 | 4 | 2 | 21.1% | 36 MB | 8.7 Mbps |
| 1 | 16 | 16 | 37.3% | 55 MB | 21.7 Mbps |
| 2 | 16 | 16 | 71.9% | 98 MB | 43.4 Mbps |
| 3 | 16 | 16 | 97.9% | 147 MB | 65.4 Mbps |
| 4 | 16 | 16 | 100% (behind) | 497 MB | 79.6 Mbps |
| 1 | 16 | 2 | 5.7% | 22 MB | 2.7 Mbps |
| 8 | 16 | 2 | 44.7% | 81 MB | 21.7 Mbps |
| 16 | 16 | 2 | 82.6% | 152 MB | 43.5 Mbps |
| 1 | 50 | 2 | 15.1% | 55 MB | 8.9 Mbps |
| 1 | 50 | 4 | 27.7% | 71 MB | 17.7 Mbps |
| 2 | 50 | 4 | 63.6% | 129 MB | 35.5 Mbps |
| 4 | 50 | 2 | 66.4% | 183 MB | 35.4 Mbps |
| 1 | 50 | 16 | 99.9% (behind) | 423 MB | 65.8 Mbps |
| 4 | 50 | 4 | 100% (behind) | 537 MB | 69.5 Mbps |
| 8 | 50 | 2 | 99.9% (behind) | 669 MB | 41.9 Mbps |

- **The cost is the streams forwarded**: each talker's audio to each other person, `talking × (people − 1)` a room. Every row that keeps up costs 0.14 to 0.17% of a core a stream, so one worker on this host forwards about 600 streams. Once it falls behind, packets queue and its memory climbs (the rows marked “behind”), which is why the live unit needs a limit.
- **A room of 50 with all sixteen speakers talking at once** is 784 streams: more than one core of this host, and more workers do not help, since a room is never split across them. With four talking at once it is 28%. `Q-15` (owner, 2026-11-30) caps such a room at 8 speakers, 392 streams (`P2.3`); real speech with DTX sends far less than this tool while people pause, and `P6.4` measures real calls.
- **The uplink is not the limit.** From ubuntu-vm the home line carried 385 to 484 Mbps up; a worker at its ceiling sends 65 to 80 Mbps, plus an eighth for UDP and IP headers.
- **The live limits** (`deploy/hollerkey-voice.service`): **16 rooms and 128 people** (`VOICE_MAX_ROOMS`, `VOICE_MAX_PEOPLE`), with `MemoryHigh=384M` and `MemoryMax=768M` (the service idles at 40 MB). Sixteen rooms of 16 with two talking in each take 83% of the core and 152 MB, and two rooms of 50 with four talking 64% and 129 MB. At either limit a hello is refused with `full` (4503), as the recovery check shows. More workers (`Q-14`, more forwarded ports) would carry more rooms, never a bigger one.
- **This Mac** was too busy with other projects' runs while the measure was due to be worth a row; ubuntu-vm is the machine being sized.

### Control-plane load (P6.4)

The room server's `/ws` under people who keep it busy, on a staging copy of the serving release beside the live site (`deploy/load-test.sh`, [CONTRIBUTING.md](../CONTRIBUTING.md#the-control-plane-load-check)): the live web unit's sandbox and limits (MemoryHigh 256 MB, MemoryMax 512 MB) on `127.0.0.1:4490`, its own secret and a fresh database, no voice service. `web/scripts/load-test.ts` timed each action from its message to the answer that shows it.

On ubuntu-vm (as above), release `cdcc076`, 2026-12-01: 14 Walkie-Talkie channels of 5 and 6 meetings of 16, 166 people in 20 rooms (seated in 0.8 s), for three minutes, each person pressing the key or raising a hand every one to four seconds, someone in every room leaving and joining again about every 20 s, and each meeting's host removing someone, who came back as someone new (210 guests in all):

| Action | Count | p50 | p95 | p99 | Max |
| --- | --- | --- | --- | --- | --- |
| All | 14,259 | 0.8 ms | 2.0 ms | 4.3 ms | 26.4 ms |
| Join (by id or invite) | 371 | 2.6 ms | 17.9 ms | 24.8 ms | 26.4 ms |
| Floor claim (granted 1,428, busy 2,779) | 4,207 | 0.5 ms | 1.2 ms | 1.8 ms | 6.6 ms |
| Floor release | 1,428 | 0.6 ms | 1.4 ms | 2.0 ms | 7.7 ms |
| Hand raised or lowered | 8,048 | 1.0 ms | 2.0 ms | 2.7 ms | 6.4 ms |
| Leave | 161 | 0.5 ms | 1.2 ms | 1.6 ms | 5.9 ms |
| Host's kick | 44 | 0.4 ms | 1.2 ms | 1.7 ms | 1.7 ms |

No refusal, no error and no socket lost; the unit's memory peaked at 44 MB, well under its 256 MB `MemoryHigh`, and the host's one-minute load at 1.67; the live site's `/healthz` was ok after. The 150 ms target holds by two orders of magnitude, so the platform's default limits stand.

### Native Opus + SFrame frame budget (P5.6)

[`OpusSFrameBenchmarkTests.swift`](../ios/HollerKeyKit/Tests/HollerKeyKitTests/OpusSFrameBenchmarkTests.swift) runs 200 continuous 20 ms 48 kHz mono frames (4 s of 733 Hz audio after 10 warm-up frames) through Apple's `OpusEncoder` + `SFrameSender.seal` (RFC 9605 `0x0004`, AES-128-GCM via CryptoKit) and `SFrameReceiver.open` + `OpusDecoder.decode` in `swift test` (`ios/test.sh package`), asserting zero refusals and that per-frame processing stays well under the 20 ms real-time frame budget:

On Apple Silicon macOS (`arm64`, 2026-12-02, 200 frames at 64 kbps):

| Pipeline stage | Mean | p50 | p95 | Max | Share of 20 ms frame budget (p95) |
| --- | --- | --- | --- | --- | --- |
| Opus encode + SFrame seal | 0.136 ms | 0.150 ms | 0.205 ms | 0.312 ms | 1.0% |
| SFrame open + Opus decode | 0.079 ms | 0.074 ms | 0.150 ms | 0.436 ms | 0.8% |
| Combined round trip | 0.215 ms | 0.224 ms | 0.356 ms | — | 1.8% |

### Security and cryptography audit (P6.5)

Audited on 2026-12-02 against `main` and live `https://hollerkey.com` (`ubuntu-vm`):

- **Dependency audits (`pnpm audit`, `cargo audit`):**
  - `cargo audit` (`ios/mls/Cargo.lock`, 157 crate dependencies): **0 security vulnerabilities** (1 non-security yanked warning on transitive `pin-project-lite 0.2.18`).
  - `pnpm audit` (`web/`): **0 runtime vulnerabilities** in shipped client, server, or voice bundles. The 20 reported advisories are exclusively in two non-runtime transitive dependencies: `tar <8.0.0` (19 advisories, install-time only inside `mediasoup` to unpack the official `mediasoup-worker` tarball; zero bytes bundled in `build/` or `build/voice/`) and `esbuild` (1 moderate dev-server advisory inside dev-only `drizzle-kit`, never shipped; production uses `drizzle-orm` alone).
- **Live host & HTTP security (`ubuntu-vm`, `https://hollerkey.com`):**
  - `systemd-analyze security`: `hollerkey-web.service` scores **`3.0 OK`**, `hollerkey-voice.service` scores **`1.3 OK`**.
  - `nftables` (`table inet hollerkey_voice`): active, enforcing `ct count over 32` per IPv4 and per IPv6 `/64` on `tcp dport 3479`.
  - Caddy (`/etc/caddy/sites/hollerkey.com.caddy` and `deploy/docker/Caddyfile.example`): zero `log` directives (verified by `policies.spec.ts` and `doctor.sh`); `request_body max_size 16KB`; per-route `rate_limit` zones active beside app and voice limiters.
  - HTTP headers & cookies: `Strict-Transport-Security: max-age=31536000`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(self), geolocation=()` on every web response, `X-Robots-Tag: noindex, nofollow` on `/r/*`, strict CSP (`'wasm-unsafe-eval'` + per-page hash on HTML; strict script-src on `/api/*`), `Server` header stripped, `hk_session` cookie carries `HttpOnly; Max-Age=15552000; Path=/; SameSite=Lax; Secure`.
- **Six core cryptographic & privacy invariants re-verified:**
  1. Keyless SFU tap sees only sealed noise & `ssrc-audio-level` is stripped (`pnpm voice:check` 112/112 passed across Chromium, Firefox, WebKit; `service.spec.ts`).
  2. `#k=` Room Secret and spoken passphrase never leave the client and block server-injected peers (`psk.check.ts`, `voice.e2e.ts`, `psk.spec.ts`).
  3. Unverified MLS leaf halts outbound encryption immediately (`group-keys.spec.ts`, `room.check.ts`).
  4. Ephemeral rooms write zero PostgreSQL rows (`runtime.db.spec.ts`, `database.e2e.ts`).
  5. Kicked/banned peers receive zero decryptable frames after MLS removal & epoch rotation (`tap.check.ts`, `moderation.e2e.ts`, `delivery.spec.ts`).
  6. `/privacy`, `/terms`, `/support`, and App Store privacy answers (`docs/ios.md`) match the live implementation (`policies.spec.ts`, `public.e2e.ts`).

## Testing

- **SFrame:** RFC 9605 appendix C vectors, byte for byte, plus the key id layout, tampering, replay, wrong-sender and wrong-epoch tests, in Vitest (`sframe.spec.ts`). `pnpm voice:check` runs the vectors again on each engine's WebCrypto and sends a real call through the worker, on a page built as the client is and served under the site's CSP (`web/voice/check/`); CI's `voice` job runs it.
- **Browsers under Playwright** (`web/voice/check/browsers.ts`, found on Playwright 1.65 and macOS):
  - **Firefox** takes `media.navigator.streams.fake` and `media.navigator.permission.disabled`. With no sound device, as in CI, `AudioContext.resume()` never settles, so a Firefox check makes no AudioContext and reads WebRTC's statistics.
  - **Chromium**'s fake microphone works on Linux but not on macOS, where `getUserMedia` never settles; a Web Audio tone stands in, which takes the same road from the Opus encoder on (`canCapture`).
  - **WebKit** has a mock microphone once a context has the `microphone` permission. Only one page of a browser captures at a time. Playwright's WebKit on Linux, which CI uses, has no `RTCRtpScriptTransform` (`canTransform`): the checks that need a call are skipped there by name, and the macOS build covers them when `pnpm voice:check` runs on a Mac.
  - Without Web Audio, judge what a page hears by `inbound-rtp` statistics (`totalAudioEnergy`, `concealedSamples`). Chromium counts no energy for a track whose only output is a muted element, so there the analyser is the measure.
- **Room Secret:** link and passphrase parsing and derivation, a locked room's joins and leaves, intruders without the secret or with a guess, and a search of everything sent to the service, in Vitest (`psk.spec.ts`); the same PSK bytes and a locked call in each engine in `pnpm voice:check`.
- **The voice service:** `service.spec.ts` drives the service with real mediasoup workers and real MLS members over signalling v1: tokens refused for each reason, one socket a member and 50 a room, the group made, joined, left and raced, reloads, audio carried and the audio-level extension refused, member lists, blocks and silences, sixteen speakers and eight in a room of more than 25 (`Q-15`), rate limits, capacity caps, a new public address, a worker killed (alone and in a pool of two, where only its rooms end), the room server's `Voice` and the service together, and a log that names nobody. `members.spec.ts`, `tokens.spec.ts` and `api/voice.spec.ts` cover the lists, the tokens and their delivery with its retries.
- **MLS:** the working group's vectors ([above](#the-working-groups-test-vectors-p12)), then joins, leaves, removals, simultaneous commits, reloads, the stranger hold and the safety code in Vitest with the service's delivery rules (`group.spec.ts`, `group-keys.spec.ts`, `mls-design.spec.ts`), and a join and a leave during a real call in `pnpm voice:check`.
- **The audio pipeline:** the gate's processor run under Node as a worklet, the speaking ring, spatial places, the loopback's SDP, the microphone's constraints and refusals, and what a room tells a person when it ends, in Vitest (`audio.spec.ts`), with the settings and presets (`settings.spec.ts`); a refused join undone by the service in `service.spec.ts`; and people in a room on the real service through the whole pipeline in `pnpm voice:check` (`room.check.ts`, [above](#the-browser-audio-pipeline-as-built-p15)).
- **What the server could keep** (P1.6): a keyless listener at the SFU that keeps every frame and hears nothing, and the Room Secret absent from everything a page sends, receives or prints and from the service's log (`tap.check.ts`, `psk.check.ts`, [below](#verification-and-measurements-p16)).
- **Recovery** (P1.6): a media worker killed, a network that goes and comes back as another, a join and a leave over a lossy network, a network that carries no audio, and a full service (`recovery.check.ts`, through the UDP relay in `relay.ts`).
- **Measurements** (P1.6): `pnpm voice:measure delay` and `loss`, `scripts/voice-measure-linux.sh` (loss under `tc netem`, and `denoise`), and `pnpm voice:load` ([below](#verification-and-measurements-p16); CONTRIBUTING.md has the commands). They are run by hand on a quiet machine, not in CI.
- **By hand:** the check page runs in any browser (`/?run`, plus a button for a call through the microphone and one with a tone) and posts what it finds to the server that serves it.

## Sources

- [RFC 9605, SFrame](https://www.rfc-editor.org/rfc/rfc9605.html), sections 4.3 (the header), 4.4 (keys, nonces, sealing), 5.2 (MLS), 7 and 9 (what the header reveals, replay) and appendix C (test vectors). Its text is in `licenses/RFC9605.txt`.
- [RFC 9420, MLS](https://www.rfc-editor.org/rfc/rfc9420.html).
- [Discord's DAVE protocol](https://daveprotocol.com/).
- [MDN, Using WebRTC Encoded Transforms](https://developer.mozilla.org/docs/Web/API/WebRTC_API/Using_Encoded_Transforms).
