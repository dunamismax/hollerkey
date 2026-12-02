# Changelog

All notable changes to HollerKey are documented in this file.

## [1.0.0] - 2026-12-02

First public release of **HollerKey** — a free, self-hosted, anonymous, end-to-end encrypted walkie-talkie, voice call, and group audio meeting platform on web (`https://hollerkey.com`), Docker/Linux self-hosting, and native iPhone & iPad.

### End-to-End Encrypted Voice Engine
- **SFrame (RFC 9605 `0x0004`, `AES_128_GCM_SHA256_128`)** frame encryption under epoch base keys from **MLS (RFC 9420 `0x0001`, `MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519`)**, with zero unencrypted fallback.
- Cross-platform interoperability verified between browser `ts-mls` and native iOS Rust `mls-rs` across 21,509 mixed group steps, plus all 289 RFC 9605 header vectors and keyless SFU tap proofs.
- **4-word BIP-39 safety code** derived via chunked PBKDF2-SHA256 (60 × 10,000 rounds) over `epoch_authenticator`, with automatic outbound encryption hold and safety sheet alert if an unverified leaf enters the ratchet tree.
- **Zero-knowledge Room Secret (External PSK)** via `#k=` URL fragment or spoken passphrase, never sent to any server.
- **Standalone mediasoup SFU (`hollerkey-voice`)** stripping `ssrc-audio-level`, logging zero identifiers, running over UDP + TCP `3479` (with multi-worker pool support for self-hosters), and keeping active calls alive across web-only deploys (`drops=0`).
- **Audio processing:** 48 kHz mono Opus (FEC + DTX, 24/48/64/96 kbps presets), RNNoise WebAssembly noise suppression + Chromium 10 ms loopback AEC + spatial stereo audio on web, and Apple hardware `VoiceProcessingIO` on iPhone and iPad.

### Three Voice Modes & Anonymous Invites
- **Walkie-Talkie (PTT):** Thumb-safe hardware talk key with press-and-hold, slide-up-to-latch, tap mode, and `Space`/`V` keyboard PTT; Single-Speaker Floor Control (configurable `15/30/60/120 s` timer, busy tone, host priority break-in) or Open PTT; locally synthesized radio clicks, Roger Beeps, and Core Haptics.
- **Direct & Group Calls:** Purpose-built live **Speaker Stage** sorting active speakers to the front, per-speaker volume (`0–200%`), local mute-here, deafen, listen-only, and 1-tap **"Drop a Line"** 1-on-1 calls.
- **Moderated Group Meetings:** Raise Hand speaker queue, room lock, knock-to-join waiting lobby, polite mute-all/request-unmute, live mode switching, host succession, and kick/ban with instant MLS epoch rotation (up to 50 people per room).
- **Zero-account anonymous suite:** Signed ephemeral sessions (`hk_session`), customizable callsigns, one-tap **Burn Identity**, ephemeral Burn-on-Empty rooms (zero PostgreSQL rows), opt-in Persistent Channels (PostgreSQL 18 + Drizzle ORM), direct `#k=` links, short spoken codes (`XXXX-XXXX`), on-device QR SVG display (+ native iOS QR scanning), expiring/max-use/rotatable invites, and device-local **Channel Dial** (`CH 1–CH 8`) with local nicknames.

### Native iPhone & iPad App (iOS / iPadOS 26.0+)
- Written in **Swift 6 & SwiftUI** (`HollerKey` + `HollerKeyKit`) linked directly to the **Rust `mls-rs` + `str0m` XCFramework** (`HollerKeyMLS`) with dual-stack IPv4/IPv6, NAT64, and ICE-TCP fallback.
- **Background & lock-screen audio** (`UIBackgroundModes: ["audio"]`), privacy-safe **CallKit** integration (`includesCallsInRecents = false`), 1-tap **Speaker / Earpiece / AirPods / Bluetooth** route picker, wired & AirPods **headset button PTT**, **Action Button & Siri Shortcuts** App Intents, iPad Split View & Stage Manager layouts, Universal Links, and custom self-hosted `https://` server support.
- Deterministic Opus + SFrame frame-budget verified at p95 `0.356 ms` (1.8% of the 20 ms frame budget).

### Web Craft, Accessibility, Security & Self-Hosting
- Hardware-inspired dark radio design kit on Tailwind CSS 4 with generated web & SwiftUI art (`pnpm art`), strict CSP (`check-inline-code.js`), `Permissions-Policy: camera=()` on web, WCAG 2.2 AA compliance (`@axe-core/playwright`), offline-notice PWA service worker, and verifiable `/voice-files.json` bundle hashes.
- **60-second self-hosting (`deploy/docker/`):** Prebuilt multi-arch (`linux/amd64`, `linux/arm64`) GHCR Docker Compose stack, one-command `./doctor.sh` diagnostic (HTTPS headers, migrations, key isolation, and live UDP + TCP `3479` STUN Binding reachability), and bare-metal Linux systemd + Caddy + `nftables` deployment kit.
- Licensed under **GPL-3.0-or-later** with section 7 App Store permission (`licenses/App-Store-permission.txt`) and complete third-party notices (`licenses/`, `/third-party-notices.txt`).
