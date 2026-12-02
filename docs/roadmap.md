# Roadmap to HollerKey 1.0

This page explains where the project is going and why the phases come in this order. Status, steps and checkboxes live in [BUILD.md](../BUILD.md); this page changes only when the plan itself does.

## Where it is going

HollerKey 1.0 is a free, self-hosted, anonymous voice platform at hollerkey.com: walkie-talkie channels, direct and group calls, and moderated group meetings, in any current browser and in a native iPhone and iPad app. It is voice and audio only. There is no text chat, no account and no tracking, and every audio frame is end-to-end encrypted so that not even the server can listen. Anyone can run their own server from the same code.

## Target architecture

The stack is SvelteKit 3 · Svelte 5 · TypeScript 6 · Tailwind CSS 4 · PostgreSQL 18 + Drizzle ORM · Node 26 (`adapter-node` + `ws`) · mediasoup · Caddy, with Swift 6 / SwiftUI and Rust (`mls-rs`) on iPhone and iPad (D-7, D-11). It is the stack the owner's RiverMind Poker runs in production, and HollerKey's voice engine is carried over from that project's table voice.

| Layer | Choice | Why |
| --- | --- | --- |
| Web and room server | The SvelteKit app on Node through `adapter-node`, with a small custom server that adds `/api/*` and the `/ws` WebSocket (`hollerkey-web`). It is authoritative over rooms, invites, floor control and moderation. | One language and one process serve the pages, the API and the rooms, and the client shares its protocol types with the server directly. |
| Voice | A mediasoup forwarding server in its own Node service, `hollerkey-voice`, running one worker on UDP and TCP `3479` on `hollerkey.com` with a multi-worker pool ready on `VOICE_MEDIA_PORT + n` for self-hosters (D-8, Q-14). | Forwarding keeps people's addresses from each other and costs a phone one upload. As its own service it keeps conversations going through a deploy of the web server. |
| Encryption | Each client seals its Opus frames with SFrame (RFC 9605) under keys from an MLS group (RFC 9420) of the room's members: `ts-mls` in browsers, `mls-rs` in the app. An invite can carry a secret the server never sees, mixed in as an External PSK (D-2). | Two IETF standards and the browsers' own APIs. The server relays frames it cannot open, so the privacy claim holds even against the host, and people can check it aloud with a four-word safety code. |
| Storage | PostgreSQL 18 through Drizzle ORM and `drizzle-kit` SQL migrations, for persistent channels, revocable invites, guests and safety records. Ephemeral rooms write nothing (D-6). | It already runs on the host and is durable across restarts. A room that leaves no row cannot leak one. |
| Client | SvelteKit 3 with Svelte 5 and Tailwind CSS 4. The console and rooms render in the browser; the public pages render on the server. | A live voice room is an app, not a content site. Tailwind's theme is the site's own palette and sizes alone, and `pnpm art` generates the same tokens and art for the app (D-10). |
| iPhone and iPad | Swift 6 and SwiftUI, with the logic in the `HollerKeyKit` package, built straight onto the native audio engine with background audio, CallKit, headset button PTT, and the Action Button (D-11). | Skipping an interim web-view bridge saves throwaway work and goes straight to what makes a phone a walkie-talkie: encrypted audio with the screen locked. |
| Hosting | ubuntu-vm, with Caddy providing automatic HTTPS in front of two sandboxed systemd units, and a Docker Compose kit for anyone else's server (D-12). | It already runs the owner's other sites. Self-hosting is a promise of the product, so it is packaged and tested like the rest. |

## Why this order

1. **Foundation first (Phase 0).** A typed, tested, deployable repository and a live shell at hollerkey.com come before any feature, so every later step lands on working CI and a working deploy.
2. **Voice before rooms (Phase 1).** The encrypted voice engine is the product's reason to exist and its largest risk. It is carried over, generalised from poker tables to rooms and proven by measurement before anything is built on it.
3. **Live Walkie-Talkie first (Phase 2).** Floor control, synthesized radio earcons, the instant channel console, and the thumb-safe PTT room screen launch live E2EE voice on `hollerkey.com` as early as possible (D-18), validating real calls and `#k=` privacy before building the rest of the web suite.
4. **Native iPhone & iPad app and audio engine (Phases 4 and 5), ahead of the rest of the web suite (D-19).** The SwiftUI app, `HollerKeyMLS` (`mls-rs` + `str0m`), and Swift `SFrame` build straight onto the native audio engine without a throwaway `Voice.bundle` bridge (D-11), adding IPv6/NAT64, ICE-TCP fallback, background audio, CallKit, headset buttons, and Action Button PTT.
5. **Complete web platform, and the app's side of it (Phase 3).** Spoken codes, link policies, QR SVG display, safety controls, moderated meetings, full audio settings, accessibility, PWA, and public SSR pages complete the browser experience alongside the app's QR scanner, meeting sheets, Invite Sheet, presets, and settings.
6. **Visual craft, simplicity, and mode polish (Phase 5B, D-20).** Before real-device playtesting and App Store screenshots, fix responsive breakpoints, declutter the room screen into a calm 4-control thumb dock, build a purpose-built Speaker Stage for Group Calls & Meetings, wire Host Floor Controls, and close iOS usability parity (1-tap Speaker/AirPods route picker, passphrase input, in-room Dial, People grid, local Channel Dial nicknames).
7. **Self-hosting excellence, operations hardening, and one batched device check (Phases 6B & 6, D-20).** Pair the Docker Compose & Linux self-hosting kit with prebuilt multi-arch (`amd64`/`arm64`) GHCR images and a network/port `doctor` check, refresh the public site and screenshots, finish the security/crypto audit, and run one single batched owner real-device + playtest session (`P6.3`).
8. **Release (Phase 7).** Master-size App Store screenshots and API listing (`ios/appstore.mjs`), final docs and third-party notices audit, App Store release (D-15), and `v1.0.0`.

What comes after 1.0 (Phase 8 in BUILD.md) does not hold the release: dual-watch multi-channel scan, Apple `PushToTalk` with an optional self-hosted APNs relay, a native Android app, a macOS menu-bar key, proprietary BLE PTT fobs, a light theme, optional TURN-over-TLS on 443, and a Lock Screen Live Activity widget.
