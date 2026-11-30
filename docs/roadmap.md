# Roadmap to HollerKey 1.0

This page explains where the project is going and why the phases come in this order. Status, steps and checkboxes live in [BUILD.md](../BUILD.md); this page changes only when the plan itself does.

## Where it is going

HollerKey 1.0 is a free, self-hosted, anonymous voice platform at hollerkey.com: walkie-talkie channels, direct and group calls, and moderated group meetings, in any current browser and in a native iPhone and iPad app. It is voice and audio only. There is no text chat, no account and no tracking, and every audio frame is end-to-end encrypted so that not even the server can listen. Anyone can run their own server from the same code.

## Target architecture

The stack is SvelteKit 3 · Svelte 5 · TypeScript 6 · Tailwind CSS 4 · PostgreSQL 18 + Drizzle ORM · Node 26 (`adapter-node` + `ws`) · mediasoup · Caddy, with Swift 6 / SwiftUI and Rust (`mls-rs`) on iPhone and iPad (D-7, D-11). It is the stack the owner's RiverMind Poker runs in production, and HollerKey's voice engine is carried over from that project's table voice.

| Layer | Choice | Why |
| --- | --- | --- |
| Web and room server | The SvelteKit app on Node through `adapter-node`, with a small custom server that adds `/api/*` and the `/ws` WebSocket (`hollerkey-web`). It is authoritative over rooms, invites, floor control and moderation. | One language and one process serve the pages, the API and the rooms, and the client shares its protocol types with the server directly. |
| Voice | A mediasoup forwarding server in its own Node service, `hollerkey-voice`, with a pool of workers on one UDP and TCP port (D-8). | Forwarding keeps people's addresses from each other and costs a phone one upload. As its own service it keeps conversations going through a deploy of the web server. |
| Encryption | Each client seals its Opus frames with SFrame (RFC 9605) under keys from an MLS group (RFC 9420) of the room's members: `ts-mls` in browsers, `mls-rs` in the app. An invite can carry a secret the server never sees, mixed in as an External PSK (D-2). | Two IETF standards and the browsers' own APIs. The server relays frames it cannot open, so the privacy claim holds even against the host, and people can check it aloud with a four-word safety code. |
| Storage | PostgreSQL 18 through Drizzle ORM and `drizzle-kit` SQL migrations, for persistent channels, revocable invites, guests and safety records. Ephemeral rooms write nothing (D-6). | It already runs on the host and is durable across restarts. A room that leaves no row cannot leak one. |
| Client | SvelteKit 3 with Svelte 5 and Tailwind CSS 4. The console and rooms render in the browser; the public pages render on the server. | A live voice room is an app, not a content site. Tailwind's theme is the site's own palette and sizes alone, and `pnpm art` generates the same tokens and art for the app (D-10). |
| iPhone and iPad | Swift 6 and SwiftUI, with the logic in the `HollerKeyKit` package. It ships first on a web voice page inside the app, then on a native WebRTC engine with background audio, CallKit and the Action Button (D-11). | The bridge is proven and gets cross-play to people early. The native engine is what makes a phone a walkie-talkie: audio with the screen locked. |
| Hosting | ubuntu-vm, with Caddy providing automatic HTTPS in front of two sandboxed systemd units, and a Docker Compose kit for anyone else's server (D-12). | It already runs the owner's other sites. Self-hosting is a promise of the product, so it is packaged and tested like the rest. |

## Why this order

1. **Foundation first (Phase 0).** A typed, tested, deployable repository and a live shell at hollerkey.com come before any feature, so every later step lands on working CI and a working deploy.
2. **Voice before rooms (Phase 1).** The encrypted voice engine is the product's reason to exist and its largest risk. It is carried over, generalised from poker tables to rooms and proven by measurement before anything is built on it.
3. **The control plane before the screens (Phase 2).** Rooms, invites, floor control, moderation and safety are server rules. Getting them right under tests, races and restarts is far cheaper than debugging them through a user interface.
4. **The web client before the app (Phase 3).** The browser is the fastest place to shape the walkie-talkie, call and meeting screens, and it gives the app a finished protocol and look to match. The site launches here.
5. **The app on the bridge, then native (Phases 4 and 5).** The proven voice page inside the app reaches TestFlight and cross-play quickly. The native engine follows, and replaces the bridge only when it matches or beats it on every measurement.
6. **Self-hosting and hardening (Phase 6).** The Docker kit, backups, real networks, the load test and the security review need the whole product in place to be meaningful.
7. **Release (Phase 7).** The App Store listing, the documentation and license audit, and 1.0.

What comes after 1.0 (Phase 8 in BUILD.md) does not hold the release: watching several channels at once, Apple Watch, CarPlay, a macOS menu-bar key, hardware buttons, an Android app and a light theme.
