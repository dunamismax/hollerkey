<div align="center">

<a href="https://hollerkey.com"><img src="web/static/favicon.svg" alt="" width="88" height="88"></a>

# HollerKey

**A free, self-hosted, anonymous, end-to-end encrypted walkie-talkie, voice call
and group meeting platform. Open a channel, share the link, and talk. Zero
sign-up, zero text chat, zero tracking, and no server that can hear a word you
say.**

## [Open a channel at hollerkey.com &rarr;](https://hollerkey.com)

[How it works](https://hollerkey.com/how-it-works) &middot;
[Security &amp; encryption](docs/voice.md) &middot;
[60-second self-hosting](docs/self-hosting.md) &middot;
[iPhone &amp; iPad app](docs/ios.md)

Free &middot; Open source (GPL-3.0) &middot; No accounts &middot; No ads, analytics or trackers

[![Test](https://github.com/dunamismax/hollerkey/actions/workflows/test.yml/badge.svg)](https://github.com/dunamismax/hollerkey/actions/workflows/test.yml)

<br>

<a href="https://hollerkey.com">
  <img src="docs/images/console.png" alt="The hollerkey.com console: compact callsign bar with Edit, Randomize and Burn identity, a 2x2 action grid for Walkie-Talkie, Drop a Line, Group Call and Group Meeting, a spoken channel code bar, and a local Channel Dial." width="900">
</a>

</div>

## Three voice modes, one encrypted engine

**[hollerkey.com](https://hollerkey.com) is live** in any current desktop or
mobile browser, and shares every room with the native **iPhone and iPad app**:

1. **Open a channel.** One tap on the console. You get an anonymous callsign
   like *Whiskey Robin 42*; rename it, or burn your identity and start fresh.
2. **Share the invite.** Copy the link (optionally locked with a `#k=` Room
   Secret the server never sees), show an on-device QR code, or read out a short
   spoken channel code (`XXXX-XXXX`).
3. **Talk.** Hold the key on a Walkie-Talkie channel, speak freely on a Group
   Call Speaker Stage, or moderate a Group Meeting with Raise Hand and a waiting
   lobby.

<table>
  <tr>
    <td width="33%" valign="top">
      <img src="docs/images/phone-join.png" alt="A Walkie-Talkie channel on a phone before joining: a single center Join voice key with an end-to-end encrypted caption, Listen only and Passphrase toggles, amber Invite button, and people in the room.">
      <p align="center"><sub>Join to talk, or listen only</sub></p>
    </td>
    <td width="33%" valign="top">
      <img src="docs/images/phone-transmit.png" alt="The same channel while transmitting: the key glows crimson and reads TX, the TX lamp is lit, the level meter moves, a countdown timer ticks down, and a calm 4-control thumb dock sits below.">
      <p align="center"><sub>Hold the key: you are on the air</sub></p>
    </td>
    <td width="33%" valign="top">
      <img src="docs/images/phone-receive.png" alt="The same channel on another phone: the RX lamp is lit, the status names who is on the air, and the active speaker's ring glows green.">
      <p align="center"><sub>Everyone else hears you, live</sub></p>
    </td>
  </tr>
</table>

### Built for voice alone

- **Walkie-Talkie (PTT):** Thumb-safe key with press-and-hold, slide-up-to-latch,
  or tap mode (`Space` / `V` on keyboard). Single-Speaker Floor Control is on by
  default with configurable turn timers (`15/30/60/120 s`), busy tone, host
  priority break-in, synthesized radio clicks and roger beeps, or 1-tap Open PTT.
- **Direct &amp; Group Calls:** Purpose-built live **Speaker Stage** sorting
  active speakers first, 48 kHz Opus with FEC + DTX, RNNoise WebAssembly noise
  suppression on web / Apple hardware voice processing on iOS, per-speaker
  0–200% gain, spatial stereo audio on web, deafen, listen-only, and 1-tap
  **"Drop a Line"** 1-on-1 calls.
- **Moderated Group Meetings:** Live Raise Hand speaker queue, room lock,
  knock-to-join waiting lobby, polite mute-all, mid-call mode switching, and
  kick/ban with instant MLS key rotation. Rooms hold up to 50 people.
- **Zero-account invites &amp; local Channel Dial:** Direct links, `#k=` Room
  Secret links, spoken passphrases, spoken channel codes, on-device QR codes
  (plus native iOS QR scanning), one-time/expiring/rotatable links, and device-local
  Saved Channel Presets (`CH 1–CH 8`) with local nicknames that never leave your
  device.
- **Ephemeral by default, persistent by choice:** Ephemeral rooms live strictly
  in RAM, write zero database rows, and vanish when empty. Persistent Channels
  survive restarts in PostgreSQL for families, crews, and teams.
- **Native iPhone &amp; iPad app:** Swift 6 &amp; SwiftUI with a native SFrame +
  Rust `mls-rs` + `str0m` audio engine (UDP, ICE-TCP fallback, IPv6/NAT64),
  screen-locked background audio, CallKit, 1-tap Speaker/AirPods route picker,
  headset button PTT, Action Button App Intents, Universal Links, and custom
  self-hosted server support.

<div align="center">
  <img src="docs/images/group-call.png" alt="A Group Call on desktop showing the live Speaker Stage with active speaker highlight, per-speaker tuning, the top Encrypted and Signal pill, and the 4-control dock." width="820">
  <p><sub>Group Call &amp; Meeting Speaker Stage: active speakers float to the front, with per-speaker volume and mute on tap.</sub></p>
</div>

## Nobody in the middle

Every word is encrypted on the device that speaks it and decrypted only on the
devices in the room. The server relays ciphertext it cannot open.

<div align="center">
  <img src="docs/images/channel.png" alt="A Walkie-Talkie channel on desktop with the unified Encrypted and Signal sheet open: four-word safety code, verified MLS leaves, and live cipher and network telemetry." width="820">
  <p><sub>Tap the top Encrypted · Signal pill to verify the four-word safety code aloud and inspect live cipher and transport telemetry.</sub></p>
</div>

- **Two open standards:** Each Opus frame is sealed with
  [SFrame](https://www.rfc-editor.org/rfc/rfc9605.html) (RFC 9605, `0x0004`
  `AES_128_GCM_SHA256_128`) under epoch keys from an
  [MLS](https://www.rfc-editor.org/rfc/rfc9420.html) group (RFC 9420, `0x0001`).
  Zero unencrypted fallback: any frame that cannot be sealed is dropped.
- **Forward secrecy &amp; post-compromise security:** Joining, leaving, or
  kicking rotates the group epoch immediately.
- **4-word safety code &amp; automatic stranger hold:** Every room derives four
  BIP-39 words from `epoch_authenticator`. If an unverified leaf ever enters the
  ratchet tree, outbound audio halts immediately and the safety sheet opens.
- **Optional Room Secret (External PSK):** Lock any room with a `#k=` URL
  fragment or spoken passphrase. It never leaves your device and binds into
  every MLS epoch so not even a rogue server can inject a listener.
- **Minimal metadata &amp; verifiable bundles:** The SFU strips `ssrc-audio-level`,
  records nothing, and logs only counts and error codes. Every release publishes
  the SHA-256 of every serving JS/WASM file at
  [hollerkey.com/voice-files.json](https://hollerkey.com/voice-files.json).

[docs/voice.md](docs/voice.md) has the full threat model, including what
HollerKey does *not* protect against.

### Measured, not assumed

Every claim is backed by automated suites and recorded measurements
([full figures](docs/voice.md#verification-and-measurements-p16)):

| Check | Result |
| --- | --- |
| Keyless listener at the SFU | Receives every frame and hears only noise; members decrypt only epochs they belonged to |
| `#k=` Room Secret &amp; passphrase | Absent from every HTTP request, WebSocket frame, console line, and server log |
| RFC 9605 SFrame test vectors | All 289 header vectors + `0x0004` frame vector pass in Node, Chromium, Firefox, WebKit, and Swift |
| Web &harr; iOS MLS interop | `ts-mls` and Rust `mls-rs` agree across 21,509 mixed group steps, open and PSK-locked |
| Native iOS Opus + SFrame budget | 200 × 20 ms 48 kHz frames at 64 kbps: combined p95 0.356 ms (1.8% of 20 ms frame budget) |
| Mouth-to-ear latency (clear network) | 65–80 ms transport; 80–170 ms with RNNoise and browser playback |
| 5% packet loss | Under 1% concealed audio (Opus FEC + DTX) |
| Voice service or worker restart | Clients auto-rejoin in ~1 s; web-only deploys never touch active calls |
| Single media worker capacity | ~600 forwarded audio streams per core on the live host |

### What it will never be

- No text chat, direct messages, file sharing, or video. Voice only.
- No accounts, sign-up walls, phone numbers, or social graphs.
- No recording, transcription, ads, analytics, or third-party trackers.
- No service you are forced to trust: self-host in 60 seconds.

## Self-host in 60 seconds

HollerKey publishes prebuilt multi-arch (`linux/amd64`, `linux/arm64`) images to
GitHub Container Registry — zero compilation on a 1 GB VPS, ARM cloud instance,
or Raspberry Pi 4/5. Open ports `80/tcp`, `443/tcp+udp`, and `3479/udp+tcp`:

```sh
git clone https://github.com/dunamismax/hollerkey.git
cd hollerkey/deploy/docker
cp .env.example .env
# Edit .env: set HOLLERKEY_DOMAIN and POSTGRES_PASSWORD (openssl rand -hex 24)
docker compose up -d
./doctor.sh
```

`./doctor.sh` verifies HTTPS headers, zero-access-log Caddy config, web &amp;
voice `/healthz`, PostgreSQL migrations, secret/voice-key isolation, and live
UDP + TCP `3479` STUN reachability, printing exact fixes if a firewall or router
port forward is missing. Pass `--build` to build locally from source instead.

See [docs/self-hosting.md](docs/self-hosting.md) for ARM/Raspberry Pi notes,
firewall troubleshooting, dynamic DNS, backups, and the bare-metal Linux systemd
+ Caddy setup used by `hollerkey.com`.

## How it is built

<div align="center">
  <img src="docs/images/design-kit.png" alt="HollerKey's hardware-radio design kit: tactile buttons, push-to-talk key states (hold, transmitting, receiving, busy), status lamps, level meters, and recessed LCD readouts." width="820">
  <p><sub>One tactile hardware-radio palette drawn in CSS and SVG; <code>pnpm art</code> generates both web assets and native SwiftUI tokens.</sub></p>
</div>

| Layer | Technology |
| --- | --- |
| Pages &amp; room server | SvelteKit 3, Svelte 5, strict TypeScript 6 on Node 26 (`hollerkey-web`: pages, `/api/*`, `/ws`) |
| Voice SFU | Standalone mediasoup service (`hollerkey-voice`) on UDP + TCP `3479`; web deploys never drop calls |
| Encryption | SFrame (RFC 9605) + MLS (RFC 9420): `ts-mls` in browsers, Rust `mls-rs` + `str0m` on iOS |
| Audio | 48 kHz mono Opus (FEC + DTX), RNNoise WASM &amp; spatial audio on web; Apple `VoiceProcessingIO` on iOS |
| Styling &amp; art | Tailwind CSS 4 dark hardware kit; `pnpm art` keeps web and SwiftUI tokens in sync |
| Database | PostgreSQL 18 + Drizzle ORM (guests &amp; Persistent Channels; ephemeral rooms write zero rows) |
| Native app | Swift 6 &amp; SwiftUI (`HollerKey` + `HollerKeyKit`), iOS/iPadOS 26.0+, CallKit, headset &amp; Action Button PTT |
| Hosting | Prebuilt multi-arch Docker Compose kit (`deploy/docker/`) or Linux systemd + Caddy + `nftables` (`deploy/`) |

```text
hollerkey/
├── web/        SvelteKit app, room server, and standalone voice SFU
├── ios/        Native iPhone & iPad app, HollerKeyKit, and Rust mls-rs/str0m crate
├── deploy/     systemd units, Caddy site, nftables rules, deploy script, and Docker Compose kit
├── docs/       voice design, protocol, design kit, iOS, self-hosting, roadmap
└── licenses/   GPL-3.0, App Store permission, and every third-party notice
```

## Local development

Requires Node `26.13.1` and pnpm `12.18.0` (`web/.node-version`, `web/package.json`):

```sh
cd web
pnpm install --frozen-lockfile
pnpm build
```

Run the room server, voice SFU, and Vite dev server in three terminals from `web/`:

```sh
PORT=8000 ORIGIN=http://127.0.0.1:8000 HOLLERKEY_SECRET_FILE=../artifacts/secret \
  HOLLERKEY_VOICE_URL=http://127.0.0.1:4325 pnpm start

HOLLERKEY_SECRET_FILE=../artifacts/secret VOICE_ORIGINS=http://localhost:5173 \
  VOICE_MEDIA_PORT=0 VOICE_LISTEN_IPS=127.0.0.1 node build/voice/voice.js

pnpm dev
```

Automated verification suites:

```sh
(cd web && pnpm check && pnpm lint && pnpm test && pnpm build)
(cd web && pnpm e2e)
(cd web && pnpm voice:check && pnpm voice:mls && pnpm voice:transport)
ios/test.sh
```

- [CONTRIBUTING.md](CONTRIBUTING.md) — setup, commands, PostgreSQL, iOS builds, and deploys
- [AGENTS.md](AGENTS.md) — invariants, architecture rules, and testing conventions
- [BUILD.md](BUILD.md) — remaining pre-1.0 checklist and release status
- [docs/voice.md](docs/voice.md) — threat model, SFrame + MLS + PSK design, and benchmarks
- [docs/protocol.md](docs/protocol.md) — room protocol v1, HTTP API, floor control, and voice signalling
- [docs/design.md](docs/design.md) — hardware console visual kit, tokens, and earcons
- [docs/ios.md](docs/ios.md) — native iPhone &amp; iPad audio engine, CallKit, and privacy details

Found a bug, a security issue, or have an idea? Open an issue on
[GitHub](https://github.com/dunamismax/hollerkey/issues) or
[Codeberg](https://codeberg.org/dunamismax/hollerkey/issues).

## License

HollerKey is licensed under the **GNU General Public License, version 3 or
later** ([LICENSE](LICENSE)), with an additional section 7 permission to
distribute the iPhone and iPad app via the App Store
([licenses/App-Store-permission.txt](licenses/App-Store-permission.txt)).
Third-party notices live in [`licenses/`](licenses/), and every package bundled
into the web client is listed in `licenses/browser-packages.txt` and served at
[hollerkey.com/third-party-notices.txt](https://hollerkey.com/third-party-notices.txt).
