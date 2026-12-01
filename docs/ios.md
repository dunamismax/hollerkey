# The iPhone and iPad app

HollerKey's native app (`D-11`): Swift 6 and SwiftUI for iOS and iPadOS 26 and later, sharing every room and invite with people in browsers. Its foundation (`P4.1`), its MLS member (`P5.1`), its frame encryption (`P5.2`) and its connection to a server with invite links (`P4.2`) are built; its screens (`P4.3a`) and its native voice engine (`P5.3`) are being built, in [BUILD.md](../BUILD.md)'s order. Ported from RiverMind Poker's app, whose hard-won lessons are in [AGENTS.md](../AGENTS.md#the-native-iphone-and-ipad-app).

## Layout

| Where | What |
| --- | --- |
| `ios/HollerKey.xcodeproj` | Two targets, `HollerKey` (the app, `com.hollerkey.app`) and `HollerKeyUITests`, with folder-synchronized groups: a file added to `ios/HollerKey/` or `ios/HollerKeyUITests/` is in its target with no edit to `project.pbxproj`. iOS 26.0, iPhone and iPad (`TARGETED_DEVICE_FAMILY = "1,2"`), Swift 6 with the main actor as default isolation, warnings as errors, no development team (signing is `ios/release.sh`'s, `P5.6a`). |
| `ios/HollerKey/` | The screens and the platform's wiring alone: `HollerKeyApp.swift` (links in, the scene's phase out), `ConsoleView.swift`, `RoomView.swift` (a room, plainly, until `P4.3a`), `InviteCard.swift` (the Invite Card and the server prompt), and `Assets.xcassets` (generated). |
| `ios/HollerKeyKit/` | Everything that is not a screen, as a Swift package (`swift-tools-version: 6.2`, iOS 26 and macOS 26, no third-party dependency), so `swift test` runs it on a Mac with no simulator: `Protocol/` (generated types and their envelopes), `Look/` (generated tokens and art, and the types that draw them), `Display/` (the words both clients say), `API/` (`Server`, `APIClient`, the Keychain session, `RoomLink`), `Room/` (`RoomConnection`, its socket, `NetworkWatcher`, `RoomOpener`), `Voice/` (SFrame, its key store, streams and epochs: [docs/voice.md](voice.md#the-apps-frame-encryption-as-built-p52)), `AppBuild.swift`. |
| `ios/HollerKeyKit/Fixtures/` | What the TypeScript writes for the kit's tests to match (`pnpm ios:fixtures`). |
| `ios/HollerKeyUITests/` | XCUITest suites, and `UITestSupport.swift`'s waits. |
| `ios/Config/` | `Info.plist` (release), `Debug-Info.plist` (debug only: plain HTTP to this Mac and the `hollerkey-test://` scheme) and `HollerKey.entitlements` (`applinks:hollerkey.com`). |
| `ios/mls/` | The Rust MLS member and media transport, their XCFramework and the Swift package `HollerKeyMLS` ([docs/voice.md](voice.md#the-apps-mls-member-as-built-p51)). The kit depends on it since `P5.3`, and `ios/test.sh` builds the XCFramework when it is missing or stale. |
| `ios/test.sh` | The app's checks (below). |

## Generated from the site

Nothing the app shares with the site is written twice by hand. Three generators in `web/` write Swift and fixtures from the TypeScript and CSS, and a Vitest file fails while what is committed is stale, so a change to either side lands in both in the same commit.

| Command (from `web/`) | Writes | From | Stale check |
| --- | --- | --- | --- |
| `pnpm protocol:swift` | `Protocol/ProtocolV1.swift`, `Protocol/VoiceSignalling.swift` | `src/lib/protocol-v1.ts`, `src/lib/voice/signalling.ts` | `src/lib/protocol-swift.spec.ts` |
| `pnpm art` | `Look/Tokens.swift`, `Look/ArtLibrary.swift`, `ios/HollerKey/Assets.xcassets` | `src/styles/theme.css`, `kit.css`, `contrast.ts`, `scripts/art/ui.js`, `icons.js` | `src/lib/art/art.spec.ts` |
| `pnpm ios:fixtures` | `Fixtures/protocol.json`, `session.json`, `display.json`, `art.json`, `art@2x.png`, `art@3x.png`, `sframe.json`, `links.json` | a scripted session on the real room server, `src/lib/room/words.ts`, Chromium's drawing of every sprite, `src/lib/voice/sframe.ts`, `readFragment` in `src/lib/voice/psk.ts` | the same spec files, without `IOS_FIXTURES=write` |

**The protocol's rules** (`scripts/protocol-swift.ts`, RiverMind's generator ported). An interface becomes a struct with explicit coding, so a required `x: T | null` is written as null and an optional `x?: T` is left out when nil, as the server writes them. A union of string literals becomes an open type: a value this build does not know decodes as itself and `isKnown` says so. A union of messages tagged by `type` becomes an enum, and one the app reads (`ServerMessage`, `VoiceNotice`) has an `unknown` case that keeps the message whole, so a newer server never breaks an older build. A required literal (`type: 'hello'`, `protocol: 1`) is a constant, written and not stored. A number is an `Int` unless the generator lists it as fractional (`RoomState.expires_at`). mediasoup's types stay `JSONValue`. `VoiceSignalling+Messages.swift` and `ProtocolV1+App.swift` are written by hand: the envelopes whose shape depends on the request, and conveniences.

**The look** (`scripts/art/swift.js`). `Palette` (every theme colour by name), `ContrastPairs` (contrast.ts's pairs), `Metrics`, `Shadows`, `Motion` (curves and each `--animate-*`), `ButtonPalette` (the kit's keys: slate, amber, signal, transmit, disabled and a chosen choice) and `FramePalette` (panel, raised, well, amber, alert) come from the stylesheets. Every sprite `ui.js` draws is read back from its SVG into shapes (`ArtShape`: a path, rect, circle or ellipse with its transform, fill and stroke) that `ArtView` draws natively in a `Canvas`; `SVGPath.swift` parses the path data. The asset catalog holds the app icon at 1024 in iOS's three styles (the mark on the chassis; on nothing for the dark style; white with the chassis details cut out for the tinted style), the accent (amber) and the launch colour (chassis).

**The fixtures.** `protocol.json` is every HTTP body and socket message of a scripted session (two guests, rooms of each mode, a Persistent Channel, Drop a Line, a refusal, voice tokens, and a Walkie-Talkie channel's floor through a grant, a busy refusal, a release, a host's break-in, a policy change and a turn the transmission timer ends), each with its protocol type, its random ids, codes, callsigns and names written as stable stand-ins. `session.json` is the same session as each socket saw it, in order, for `P4.2`'s room connection. `display.json` is every value of `words.ts`. `art.json` indexes the two reference sheets Chromium draws of every sprite at 2 and 3 pixels a point.

## The kit's tests

`swift test` in `ios/HollerKeyKit` (warnings as errors):

- `ProtocolFixtureTests`: every body and message of `protocol.json` decodes as its type and encodes back to the same JSON; every server message decodes as a known case of `ServerMessage` and every client message of `ClientMessage`, sixteen kinds in all; each socket of `session.json` opens with its hello and welcome and sees the room grow and shrink; an unknown message and an unknown mode are kept whole; `AppBuild` against the configuration.
- `DisplayParityTests`: `RoomWords` says what `words.ts` says, and every console glyph is in the art library.
- `ContrastTests`: every text colour on every surface (and the system's dark list and sheet rows) at 4.5:1, labels at 4.5:1, controls at 3:1, and Increase Contrast's raised colours at 7:1.
- `APIClientTests`, `ServerTests`: the cookie kept per server and sent back, the build named and no `Origin`, a guest made again once on a 401, a 429 never retried, Burn Identity forgetting the session; `https://` origins alone, and the list of servers agreed to.
- `RoomLinkTests`: universal links and the debug scheme read, and every fragment of `links.json` answered as `readFragment` answers it.
- `RoomConnectionTests`, `RoomConnectionSessionTests`, `RoomOpenerTests`: the socket's hello and join (by the room's id once admitted, through the invite again when the room forgot the guest), rejoining with backoff, leaving only after the `leave` is sent, `4401`, the background and a new network path; each socket of `session.json` replayed through `RoomConnection`, sending what the page sent and showing what each message says; and invites opened, offered and asked about.
- `TalkKeyParityTests`, `RoomScreenTests`, `ConsoleTests`: the talk key replays every script of `talk-key.json` (presses, lifts and floor messages played through the page's `talk-key.ts`) doing the same, in the same order; the room screen's key on a room connection with `SilentVoice` (a claim sends nothing until granted, busy, a latch, Tap mode kept, deafened and listening keys dead, the keyboard's keys, a refused join said in words); the console's guest, keys, options, callsign and Burn Identity, and a build older than the server serves making nobody. `DisplayParityTests` also holds every status line (512 cases) and key label (2,048) to the page's.
- `SFrameTests`, `SFrameInteropTests`, `SFrameKeyStoreTests`, `SFrameEpochsTests`: RFC 9605's vectors, the page's frames and listener script (`sframe.json`), and the key store's and epochs' promises ([docs/voice.md](voice.md#the-apps-frame-encryption-as-built-p52)).
- `ArtParityTests` (serialized, on the main actor): every sprite as `ArtView` draws it against Chromium's drawing of the site's SVG at @2x and @3x, within a mean channel difference of 4 and 3% of pixels far apart (the two renderers smooth edges differently), and each glyph drawn in place of the next fails those limits.

## Running the checks

From the repository root, on macOS with Xcode 27.2 (CI uses 26.6) and a built `web/` (`pnpm build`):

```sh
ios/test.sh package      # HollerKeyKit's swift test, about a minute: a build run's check
ios/test.sh app          # the UI tests in simulator "HollerKey Test": the coordinator's
ios/test.sh              # both: the coordinator's
```

The script checks that `AppBuild.number` and `CURRENT_PROJECT_VERSION` agree, starts the site from `web/build` on `127.0.0.1:4386` with no database and a throwaway secret (`HOLLERKEY_SERVER` uses one already running), runs the kit's tests, then makes the simulator `HollerKey Test` (iPhone 17, the newest iOS runtime) if it is missing and runs the UI tests there, failing on any warning in the app's sources. A build run that changes the app also builds it for the Simulator (`xcodebuild build-for-testing -project ios/HollerKey.xcodeproj -scheme HollerKey -destination "id=<HollerKey Test>"`, no team), and leaves the UI tests to the coordinator (AGENTS.md section 4).

**The UI tests' waits** (`UITestSupport.swift`, RiverMind `1a3be57`) are sized for CI's slow macOS runner from day one: 60 s for a screen, 30 s for a sheet, a SpringBoard banner waited out before a tap, and a tap tried three times. A wait returns as soon as its element comes, so a long one costs only a failing test.

## Continuous integration

CI runs the app's two jobs only when their files change (`scripts/ci-changes.sh`, RiverMind's D-27 split, `D-18`): `ios-package` (`ios/test.sh package`, with Homebrew's PostgreSQL 18) for the app, the kit, the fixtures, or anything of the site the app speaks to or is generated from; and `ios-ui` (`ios/test.sh app`) only for the app's screens, its UI tests, the kit's sources, the project, its configuration and the script, with a `concurrency` group so a later push replaces a run still waiting. `ios-mls` is the MLS member's ([CONTRIBUTING.md](../CONTRIBUTING.md#continuous-integration)).

## Servers and invite links

The app talks to `https://hollerkey.com` unless the person opens a link to another HollerKey server (`D-12`, `Q-7`). `RoomOpener` decides what a link does: a server not on the device's list (`DefaultsServerList`: the live site, and each server the person agreed to) gets a prompt naming its domain, and nothing is sent to it, not even a session request, until they say yes; while the app is in a room, an invite to another room is offered over it (the Invite Card) and nothing leaves the room until they choose; otherwise the room opens. Each server has its own guest: `KeychainSessionStore` keeps each server's `hk_session` under its origin (`kSecAttrAccessibleAfterFirstUnlock`, not synchronizable), and an ephemeral `URLSession` with no cookie jar sends it.

`RoomConnection` is the room page's socket state machine, ported from RiverMind Poker's table connection: hello, then a join by the room's id if this device was admitted before (kept per invite, as the page keeps it in `sessionStorage`), else through the invite, and through the invite again when the room no longer knows the guest by id. A dropped socket rejoins after 1, 2, 4, then 8 seconds; a new network path (`NWPathMonitor`) rejoins at once; the background lets the socket go unless voice keeps it (`P5.4`); `4401` (a burned identity) ends it. Messages queued go out before a socket closes, so a `leave` is never lost.

Universal links: `HollerKey.entitlements` claims `applinks:hollerkey.com`, and the site serves `/.well-known/apple-app-site-association` naming `D9QMP3LP8H.com.hollerkey.app` for `/r/*` (`HOLLERKEY_APPLE_APP_IDS` in `hollerkey-web.service`; `e2e/site.live.ts` checks it). A link's `#k=` fragment is read on the device (`RoomSecretFragment`, held to `readFragment`) and never sent anywhere. A self-hosted server's link opens in the browser unless the app is given it some other way; its association is that server's operator's. In a debug build, `HOLLERKEY_OPEN=<link>` opens a link at launch, for a check by hand in the Simulator (`simctl openurl` asks first in a dialog), and `-resetServers` forgets the servers agreed to (the UI tests).

## The console and the Walkie-Talkie screen (P4.3a)

The console (`ConsoleView` on HollerKeyKit's `Console`) asks the server whether it serves this build (`oldest_app_build`), makes the guest, and makes a room with each key, as the page does: the room options (Ephemeral or Persistent, Floor control or Open PTT, a Room Secret made on the device and carried only in the link's fragment), Drop a Line, the callsign edited, randomized or burned, and the server chosen from the ones agreed to, or a new `https://` one added by hand. A room made there opens through `RoomOpener` as its link would.

The room screen (`RoomView` on `RoomScreen`) is the page's Walkie-Talkie screen, and a Call or a Meeting opens in it with a mute key in the talk key's place, as on the page, until `P4.3b`. Its status line, key label, member badges and count are `RoomWords`' (shared with `words.ts`, so the app says what the page says), and its key is `TalkKey`, a line-for-line port of `talk-key.ts`. The key is held to talk, slid 56 points up to latch, tapped on and off in Tap mode (kept per device), and with VoiceOver activated to latch or let go; Space or V held on a hardware keyboard talks, D deafens and M mutes in a Call (`TalkKeyReader` on `GCKeyboard`, RiverMind `b96252e`). Anything that takes the screen away (the app leaving the foreground, the socket dropping, the screen going) lets go of the key, even latched. The status panel, the key's box, the controls and the member strip keep one size; a screen wider than tall and at least 640 points wide puts the key and its controls in a column beside the status and the members.

Each key moment is felt (`Haptics`, Core Haptics, haptics only so the engine never touches the audio session): a sharp tap on keying up, a softer double on letting go, three buzzes on a busy or lost floor, a light pulse when someone else comes on the air. The radio cues are earcons.ts's recipes rendered in Swift (`Earcons`, sample for sample the page's: `earcons.json`), each rendered once off the main thread at launch (`RadioSounds`). In voice a cue plays through the voice engine's own output, where the voice processing keeps it out of what is sent; out of voice through a small engine of its own under the ambient session, which the one owner activates for it (`readyForCues`), and which stops once the last cue has played.

Voice is the `VoiceEngine` protocol. Since `P5.3` the app runs `NativeVoice` ([docs/voice.md](voice.md#the-apps-voice-session-as-built-p53)): the Rust MLS member and str0m transport, SFrame in Swift, Apple's Opus, and `EngineAudio` on `AVAudioEngine` with Apple's voice processing and a small jitter buffer for each person. A debug build given `HOLLERKEY_VOICE=silent` runs `SilentVoice`, which joins and sends nothing, so the UI tests (`WalkieTalkieUITests`) and checks by hand work the floor on a real server without audio: a channel made from the console keys up on a granted floor, and a second guest of the test's own on the air lights RX and makes the app's key busy. A debug build given `HOLLERKEY_VOICE_TONE=<Hz>` sends a pulsed tone in place of the Simulator's silent microphone.

## The audio session (P5.3)

One type owns the phone's audio session (`VoiceAudioSession`, with `SystemAudioSession` the only file that calls `AVAudioSession`; `ios/test.sh package` fails if another does, RiverMind `bebbdeb`): ambient from launch, play-and-record in voice chat mode in voice with the microphone, playback when listening only, and back to ambient, let go, on leaving. An interruption that begins stops sending and lets go of the talk key and the floor, and never leaves the room; one that ends with `shouldResume` goes on; one that lasts 30 s leaves voice and says why. A reset of the media services sets the session again and rebuilds the engine; a route that goes (AirPods out) moves the audio by itself. Until the app has background audio (`P5.4`), going to the background leaves voice and says so on return. The microphone is asked for at the first join; without it the app joins listening only and says how to allow it. What only a real iPhone can show (two phones in one room, a call mid-room, AirPods, the lock screen) is `P5.6a`'s and `P6.3`'s.

A debug build posts what the system would say of the session when handed `hollerkey-test://audio?event=<began|ended|resume|reset|gone>` (`SystemAudioSession.post`), so the Simulator, which never interrupts, drives the same path a phone call does.

**The voice diagnostics log** (`VoiceDiary`): every mode the owner sets, every interruption, reset and route change (its reason and the output's kind), each join, close code, rejoin and leave, and every sentence the person was shown, with times, the newest 300 kept in the app's own defaults. It is made from a fixed vocabulary, so it names no room, invite, callsign, reference or key (`D-3`); it leaves the device only when the person copies it from Settings. HollerKey keeps no access log and its voice service names nobody, so a failure only a real iPhone shows is read from here.

**Settings** (the console's gear) hold the voice quality preset (Low data 24 kbps, Standard 64, or 48 on a Walkie-Talkie channel, Studio 96, as the page's settings.ts) and the log with Copy and Clear. **A volume for each person**, 0 to 200%, is set by tapping them in the member strip, kept on the device by their public reference (the newest 200), and applied to their stream as it plays.

**The safety code** (`VoiceCode`, voice-code.ts word for word: `voice-code.json`, and `native.check.ts` checks the app and a page show the same four words) is worked out off the main actor for each epoch and shown from the room's Code key. When the group holds someone the room does not, the screen says so in the page's words, the talk key lets go, and the code opens.

## What the app sends

Every request and the `/ws` handshake name the build in a `HollerKey-Client: ios/<build>` header (`AppBuild.clientHeader`), which every copy of a build shares, so it identifies nobody; the server counts clients by kind with it and names the oldest build it serves in `GET /api/config` (`oldest_app_build`). Release builds talk to `https://` servers alone: plain HTTP to this Mac's loopback and the `hollerkey-test://` scheme are in `Debug-Info.plist` only, and `ios/release.sh` (`P5.6a`) checks the `.ipa` has neither.

## App Store answers

`ITSAppUsesNonExemptEncryption` is false: the app uses standard algorithms only (TLS, and MLS and SFrame on CryptoKit and RustCrypto), as RiverMind Poker's did. The privacy answers (no data collected) are `P7.1`'s.
