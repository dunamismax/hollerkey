# HollerKey

**Anonymous, self-hosted, end-to-end encrypted walkie-talkie, voice calling, and group audio meetings over the internet.** At [hollerkey.com](https://hollerkey.com) you open a channel, share a link, a spoken code, or a QR code, and talk live from any desktop browser, mobile browser, or the native iPhone and iPad app. There is no sign-up, no phone number, no text chat, and no server that can hear a word you say.

HollerKey extracts and generalizes the battle-tested end-to-end encrypted voice infrastructure built for [RiverMind Poker](https://github.com/dunamismax/rivermind-poker) — SFrame (RFC 9605) media encryption under MLS (RFC 9420) group keys over a zero-knowledge mediasoup SFU — into a dedicated voice communication platform built from the ground up for walkie-talkie push-to-talk, crystal-clear direct and group calls, and structured voice meetings.

[![Test](https://github.com/dunamismax/hollerkey/actions/workflows/test.yml/badge.svg)](https://github.com/dunamismax/hollerkey/actions/workflows/test.yml)

| | |
| --- | --- |
| **Live** | [hollerkey.com](https://hollerkey.com) |
| **Progress** | [BUILD.md](BUILD.md), starting at **Now** |
| **Working manual** | [AGENTS.md](AGENTS.md): conventions, invariants, commands, and toolchain |
| **Source** | [GitHub](https://github.com/dunamismax/hollerkey) · [Codeberg](https://codeberg.org/dunamismax/hollerkey) |

## Status

**Phase 1 · The E2EE voice stack. Pre-1.0; `hollerkey.com` is live with a placeholder page.** Phase 0 is done: the repository scaffold (`P0.1`), the database (`P0.2`), anonymous guest sessions with the room server's skeleton (`P0.3`), live hosting on `ubuntu-vm` with fix-forward deploys (`P0.4`), and the hardware radio design kit (`P0.5`, [docs/design.md](docs/design.md)). Nobody can talk on it yet.

The entire cryptographic, media-relay, audio-processing, and deployment foundation is proven in production inside RiverMind Poker (`rivermind-poker`): RFC 9605 SFrame in a dedicated encoded-transform worker, RFC 9420 MLS group key agreement (`ts-mls` on the web and `mls-rs` in Rust for native iOS/iPadOS, verified byte-for-byte across 20,000 mixed-group steps), RNNoise WebAssembly noise suppression, Chromium echo-cancellation loopback, single-port UDP/TCP mediasoup forwarding, 4-word BIP-39 safety codes, anonymous signed guest sessions, and fix-forward zero-disruption deployment on `ubuntu-vm`.

**Now:** Port and scale the E2EE voice stack (Phase 1), starting with SFrame (`P1.1`).

**Next:** Finish the live Walkie-Talkie on the web (Phase 2), then the native SwiftUI iPhone and iPad app (Phase 4) and its native iOS/iPadOS background-audio and hardware-PTT engine (Phase 5), then the rest of the web suite and the app's side of it: invites, meetings, safety and settings (Phase 3), the turnkey self-hosting kit and hardening (Phase 6), and the 1.0 App Store and web release (Phase 7).

## What HollerKey is

- **Voice and audio only, forever.** No text messages, no chat history, no file attachments, no video feeds. Every control is built for fast, eyes-free or one-thumb voice communication.
- **End-to-end encrypted with no unencrypted fallback.** Every Opus audio frame is sealed with SFrame (RFC 9605 `AES_128_GCM_SHA256_128`) under keys derived from an MLS (RFC 9420 `MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519`) group of the room's members. The media server relays ciphertext it cannot decrypt, strips RTP audio-level headers so it cannot tell who is speaking, and never records, transcribes, or buffers audio.
- **Optional zero-knowledge room secret.** Any invite link can carry a `#k=<secret>` fragment (or spoken passphrase) that browsers never send to the server, mixed into the MLS group as an RFC 9420 External PSK so not even a compromised server can admit an uninvited listener.
- **Verifiable by voice.** Every room epoch derives a 4-word BIP-39 safety code from the MLS epoch authenticator. Read four words aloud to verify zero man-in-the-middle; if an unauthorized leaf ever appears in the ratchet tree, outbound audio halts automatically.
- **Completely anonymous.** No accounts, no emails, no phone numbers, no contact syncing, no passwords. Guests get an ephemeral signed session, an editable callsign, and a one-tap **Burn Identity** reset.
- **Self-hosted, zero tracking.** Runs on your own Linux server or Docker host with automatic HTTPS through Caddy. No ads, no analytics, no crash-reporting SDKs, and the iPhone/iPad app can connect to `hollerkey.com` or any self-hosted HollerKey server.

### What it is not

- No text chat, DMs, or message logs — ever.
- No user accounts, login walls, or persistent social graph in 1.0.
- No unencrypted fallback, server-side recording, AI transcription, or third-party telemetry.
- No proprietary SaaS relay required: everything runs on infrastructure you control.

## Core capabilities

- **Walkie-Talkie (Push-to-Talk):** Giant tactile hardware-inspired Transmit key (hold-to-talk, slide-to-latch, or tap-toggle), optional half-duplex **Floor Control** (one speaker at a time with transmission timer and priority break-in) or **Open PTT**, synthesized local radio audio cues (key-down click, Roger Beep, channel-busy tone, join/leave chimes), tactile iOS Core Haptics, Space/`V` hardware keyboard PTT, iOS Action Button shortcuts, and native background/lock-screen audio.
- **Direct & Group Calls (Full-Duplex):** Open-mic voice with RNNoise noise suppression, echo cancellation, voice activity detection (VAD), per-speaker 0–200% volume sliders, local mute and block, toggleable spatial stereo panning, instant deafen, listen-only mode, live VU meters, network quality lamps, and selectable Opus bitrates (24 / 48 / 64 / 96 kbps).
- **Group Meetings (Moderated Stage):** Ordered Raise Hand queue, room lock, knock-to-join waiting lobby (host approval before MLS admission), polite Mute All / Request Unmute, mid-call toggle between Walkie-Talkie and Open Discussion, kick/ban with immediate MLS key rotation, and host link rotation.
- **Anonymous Invites & Discovery:** Direct invite links (`https://hollerkey.com/r/<code>` with `noindex` and leak-free link previews, opening natively via iOS Universal Links), short spoken channel codes (`XXXX-XXXX`), on-device QR code generator and scanner, one-time / expiring / max-use links, instant 1-tap **"Drop a Line"** 1-on-1 call, and device-local Saved Channel Presets (`CH 1–CH 8`).
- **Ephemeral or Persistent Rooms:** Ephemeral ("Burn-on-Empty") rooms keep zero database rows and vanish from memory the moment the last person leaves. Persistent channels survive server restarts in PostgreSQL for families, teams, and recurring groups.

## Roadmap

[BUILD.md](BUILD.md) has every phase, step, acceptance criterion, decision, and open question.

| Phase | What | Status |
| --- | --- | --- |
| 0 | Foundation: repo scaffold, Drizzle schema, anonymous room server, `hollerkey.com` hosting, tactile design kit | Done |
| 1 | E2EE voice stack: SFrame, MLS + `#k=` External PSK, multi-worker mediasoup SFU, RNNoise & playback, verification suite | Next |
| 2 | Rooms & control plane: ephemeral/persistent rooms, invite suite, walkie-talkie floor control, meetings, safety controls | |
| 3 | Dedicated web frontend: instant console, PTT screen, group call/meeting screen, invites/verification, accessibility, PWA, live launch | |
| 4 | Native iPhone & iPad app: SwiftUI + `HollerKeyKit`, Universal Links, QR scanner, haptics, `Voice.bundle` cross-play, TestFlight | |
| 5 | Native iOS/iPadOS audio engine: `mls-rs` XCFramework, Swift SFrame, native WebRTC/mediasoup, background audio, CallKit, Action Button | |
| 6 | Self-hosting & hardening: Docker/Compose kit, observability, backups, cellular/NAT64 checks, multi-worker load test, security audit | |
| 7 | App Store & 1.0 release: screenshots, privacy labels, documentation, license audit, `v1.0.0` | |
| 8 | After 1.0 (not gating): dual-watch channel scan, Apple Watch, CarPlay, macOS menu bar, Android app, hardware PTT | |

## How it works

| Layer | Technology |
| --- | --- |
| Pages and assets | SvelteKit 3, Svelte 5, and strict TypeScript 6 on Node 26 through `adapter-node` |
| Styling and art | Tailwind CSS 4 on a tokenized dark hardware palette; CSS and hand-drawn SVG generated by `pnpm art` (shared with iOS) |
| Room server and API | TypeScript in the Node server (`hollerkey-web`), serving `/api/*`, `/ws` (room control protocol v1), and Universal Links |
| Voice and media SFU | Standalone Node service (`hollerkey-voice`) running a multi-worker mediasoup pool on a single UDP+TCP media port; survives web deploys |
| End-to-end encryption | SFrame (RFC 9605 `0x0004`) over Opus payloads, keyed from MLS (RFC 9420 `0x0001`, `ts-mls` on web, `mls-rs` in Rust on native iOS) with optional External PSK (`#k=`) |
| Audio processing | 48 kHz Opus with FEC & DTX, RNNoise WebAssembly noise suppression, Web Audio per-speaker gain & spatial panner, Chromium loopback AEC, native Apple Voice Processing on iOS |
| Database | PostgreSQL 18 with Drizzle ORM SQL migrations (used for persistent channels, revocable invites, guests, and safety; zero rows for ephemeral rooms) |
| Native iPhone & iPad app | Swift 6 and SwiftUI (`HollerKey` + `HollerKeyKit` SPM package + `HollerKeyMLS` Rust XCFramework), supporting `hollerkey.com` and custom self-hosted servers |
| Hosting | Self-hosted on Linux with Caddy (auto-HTTPS), sandboxed systemd units, and `nftables` TCP connection caps, plus a turnkey Docker Compose package |

## Run locally

The web and room server runs today; the voice service arrives with Phase 1 (`P1.4`). Run HollerKey locally with Node `26.13.1` (`web/.node-version`) and pnpm `12.18.0`:

```sh
cd web
pnpm install --frozen-lockfile && pnpm build
```

Start the standalone voice service in one terminal and the web/room server in another:

```sh
# Terminal 1: voice SFU
VOICE_PORT=4325 VOICE_MEDIA_PORT=0 VOICE_ORIGINS=http://127.0.0.1:8000 \
  node build/voice/voice.js

# Terminal 2: web & room server
PORT=8000 ORIGIN=http://127.0.0.1:8000 \
  HOLLERKEY_VOICE_URL=http://127.0.0.1:4325 \
  HOLLERKEY_VOICE_PROXY=http://127.0.0.1:4325 \
  HOLLERKEY_VOICE_OFFER=1 pnpm start
```

Open `http://127.0.0.1:8000` to start a walkie-talkie channel or group call. Set `DATABASE_URL` to a migrated PostgreSQL 18 database to persist channels and revocable invites across server restarts.

## Repository layout

Target layout established across Phases 0–6:

```text
hollerkey/
├── AGENTS.md, BUILD.md, CONTRIBUTING.md   Working manual, build tracker, development guide
├── web/                    SvelteKit app, Node room server, and standalone voice service
│   ├── src/routes/         Console (/), room view (/r/[code]), /settings, public info pages
│   ├── src/lib/room/       Walkie-talkie, group call, meeting, invite, and radio-cue UI
│   ├── src/lib/voice/      SFrame (RFC 9605), MLS (RFC 9420), External PSK, safety code,
│   │                       RNNoise, microphone, playback, signalling v1, MLS test vectors
│   ├── src/lib/server/     Room engine, anonymous sessions, invites, safety, Drizzle DB,
│   │                       voice service internals, CSP
│   ├── server/             Node server entry: SvelteKit handler + /ws + /api + /healthz
│   ├── voice/              Standalone voice service entry, check/measure suites, iOS bridge
│   ├── drizzle/            PostgreSQL SQL migrations
│   ├── patches/            RFC 9420 interop patch for ts-mls@1.6.4
│   ├── scripts/            Art generator, Swift protocol generator, voice-files manifest, load test
│   └── e2e/                Playwright suites (Chromium, Firefox, WebKit, visual, live)
├── ios/                    Native iPhone & iPad app
│   ├── HollerKey/          SwiftUI screens, haptics, radio earcons, CallKit, Action Button
│   ├── HollerKeyKit/       Swift 6 package: protocol, API, room socket, SFrame, native audio, look
│   ├── HollerKeyUITests/   XCUITest suites (walkie-talkie, meetings, invites, cross-play)
│   ├── mls/                Rust crate on mls-rs (0.58.0) with C FFI, XCFramework build, Swift wrapper
│   └── *.sh                test.sh, voice-crossplay.sh, screenshots.sh, release.sh
├── deploy/                 systemd units, Caddy site, nftables rules, DB setup, update.sh, Docker kit
├── docs/                   Voice cryptography, protocol, design kit, iOS, self-hosting, build history
├── licenses/               GPL-3.0, App Store section 7 permission, and all third-party notices
└── artifacts/              Generated measurements, captures, and test outputs (ignored by Git)
```

## Develop

Once scaffolded, the local verification gates (and CI jobs) are:

```sh
(cd web && pnpm check && pnpm lint && pnpm test && pnpm build)
(cd web && pnpm e2e)
(cd web && pnpm voice:check && pnpm voice:mls)
ios/test.sh
ios/voice-crossplay.sh
```

Database tests require `HOLLERKEY_TEST_DATABASE_URL` pointing to a disposable PostgreSQL 18 database whose name contains `test`. See [AGENTS.md](AGENTS.md) for the two-tier testing workflow, browser-engine gotchas, and all commands.

| Area | Start here |
| --- | --- |
| Working rules, invariants, and commands | [AGENTS.md](AGENTS.md) |
| Build phases, decisions, and open questions | [BUILD.md](BUILD.md) |
| Development setup and deployment guide | [CONTRIBUTING.md](CONTRIBUTING.md) |
| Voice E2EE threat model, MLS/SFrame spec, and benchmarks | `docs/voice.md` (created in `P1.1`) |
| Room & voice signalling protocol | [docs/protocol.md](docs/protocol.md) |
| Visual tokens, hardware console art, and layout rules | `docs/design.md` (created in `P0.5`) |
| Native iPhone/iPad architecture and App Store checklist | `docs/ios.md` (created in `P4.1`) |
| Self-hosting on Linux or Docker | `docs/self-hosting.md` (created in `P6.1`) |

## Feedback

Bug reports, security findings, and ideas are welcome as issues on [GitHub](https://github.com/dunamismax/hollerkey/issues) or [Codeberg](https://codeberg.org/dunamismax/hollerkey/issues).

## Origins and license

HollerKey's end-to-end encrypted voice engine, MLS/SFrame interop layer, mediasoup media service, anonymous invite architecture, and deployment tooling derive directly from the owner's [RiverMind Poker](https://github.com/dunamismax/rivermind-poker) project (its "table voice" system).

HollerKey is licensed under the **GNU General Public License, version 3 or later (GPL-3.0-or-later)**, with the owner's additional permission under section 7 to distribute the iPhone and iPad app through the Apple App Store (`licenses/App-Store-permission.txt`). All third-party notices carried over from RiverMind Poker and any newly added dependencies are preserved in `licenses/`: RFC 9605 SFrame test vectors (IETF Trust), `ts-mls` (MIT), `mls-rs` (Apache-2.0 / MIT), BIP-39 English word list via `python-mnemonic` (MIT), RNNoise WebAssembly via `@sapphi-red/web-noise-suppressor` (MIT / Apache-2.0 / BSD-3-Clause), and the mediasoup SFU and its worker (ISC; `licenses/mediasoup.txt`).
