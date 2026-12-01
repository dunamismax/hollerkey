<div align="center">

<a href="https://hollerkey.com"><img src="web/static/favicon.svg" alt="" width="88" height="88"></a>

# HollerKey

**A free, anonymous, end-to-end encrypted walkie-talkie for the internet.
Open a channel, share the link, hold the key and talk. There is no sign-up,
no text chat, and no server that can hear a word you say.**

## [Open a channel at hollerkey.com &rarr;](https://hollerkey.com)

[How the encryption works](docs/voice.md) &middot;
[Where the build stands](#where-it-stands) &middot;
[Run it yourself](#run-it-yourself)

Free &middot; Open source &middot; No accounts &middot; No ads, analytics or trackers

[![Test](https://github.com/dunamismax/hollerkey/actions/workflows/test.yml/badge.svg)](https://github.com/dunamismax/hollerkey/actions/workflows/test.yml)

<br>

<a href="https://hollerkey.com">
  <img src="docs/images/console.png" alt="The hollerkey.com console: a generated callsign with Edit, Randomize and Burn identity, and one button each for a new Walkie-Talkie channel, a 1-on-1 line, a group call and a group meeting." width="900">
</a>

</div>

## Hold the key and talk

**[hollerkey.com](https://hollerkey.com) is live, and the Walkie-Talkie works
today** in any current desktop or phone browser. Nothing to install, nothing to
sign up for:

1. **Open a channel.** One tap on the console. You get a callsign like
   *Whiskey Robin 42*; change it, or burn it and take another.
2. **Share the link.** Anyone who opens it is in the room. Add a Room Secret
   and the link carries a key the server never sees.
3. **Hold the key.** One person talks at a time, like a real radio. Everyone
   else hears you, live, with a roger beep when you let go.

<table>
  <tr>
    <td width="33%" valign="top">
      <img src="docs/images/phone-join.png" alt="A Walkie-Talkie channel on a phone before joining: a large Join voice key, Join voice and Listen only buttons, a passphrase field, and three people in the room.">
      <p align="center"><sub>Join to talk, or listen only</sub></p>
    </td>
    <td width="33%" valign="top">
      <img src="docs/images/phone-transmit.png" alt="The same channel while transmitting: the key glows red and reads TX, on the air, the TX lamp is lit, a level meter moves and a timer counts down from 60 seconds.">
      <p align="center"><sub>Hold the key: you are on the air</sub></p>
    </td>
    <td width="33%" valign="top">
      <img src="docs/images/phone-receive.png" alt="The same channel on another phone: the RX lamp is lit, the status reads Whiskey Robin 42 is on the air, and the speaker's ring is green in the member list.">
      <p align="center"><sub>Everyone else hears you, live</sub></p>
    </td>
  </tr>
</table>

What the Walkie-Talkie does today:

- **A key built for a thumb.** Hold to talk, slide up to latch, or switch to
  tap mode. On a keyboard, hold `Space` or `V`. The key never moves under your
  finger, whatever happens in the room.
- **Floor control.** One speaker at a time, with a 60-second timer so a stuck
  key never blocks a channel, and a busy tone if you key up over someone. Or
  choose Open PTT and let anyone talk.
- **Radio sounds.** The key-down click, the roger beep, the busy tone and the
  join and leave chimes are made on your device. Turn them off with one button.
- **Clear audio.** 48 kHz Opus with RNNoise noise suppression, and forward
  error correction that hides a lost packet.
- **Rooms for up to 50.** Deafen, listen only, and a reading of your signal.
- **Gone when you leave.** A channel lives in memory and vanishes when the last
  person leaves. It never touches the database. Pick a Persistent Channel when
  a family or a team wants one that stays.

## Nobody in the middle

Every word is encrypted on the device that speaks it and decrypted only on the
devices in the room. The server passes along frames it cannot open.

<div align="center">
  <img src="docs/images/channel.png" alt="A Walkie-Talkie channel on a desktop with the safety code open: four words, fly hidden pact pause, and the note that everyone in the room sees the same four words." width="820">
  <p><sub>Read the four words aloud. If everyone sees the same ones, nobody is listening in.</sub></p>
</div>

- **Two open standards.** Each audio frame is sealed with
  [SFrame](https://www.rfc-editor.org/rfc/rfc9605.html) (RFC 9605) under keys
  from an [MLS](https://www.rfc-editor.org/rfc/rfc9420.html) group (RFC 9420)
  made of the people in the room. There is no unencrypted fallback: a frame
  that cannot be sealed is dropped.
- **A new key whenever the room changes.** Someone who leaves cannot hear what
  is said after. Someone who arrives cannot hear what was said before.
- **A safety code you check by voice.** Every room shows four words, the same
  on every screen in the same group. If a device that is not in the room ever
  holds the encryption, every microphone is held until it is gone.
- **An optional Room Secret.** Lock a room with a `#k=` link or a spoken
  passphrase. Browsers never send it, so not even a server that cheats can
  join the conversation.
- **A server that learns as little as it can.** It sees who is in a room and
  when each person sends audio, never what they say. Audio levels stay on your
  device, and nothing is recorded, transcribed or stored.
- **No identity to leak.** No email, phone number, password or contact list.
  No third-party analytics, ads or crash reporting.

[docs/voice.md](docs/voice.md) has the threat model, including what HollerKey
does *not* protect against, and the design in full.

### Measured, not assumed

Every claim is held to a check or a recorded measurement
([the full figures](docs/voice.md#verification-and-measurements-p16)):

| What | Result |
| --- | --- |
| A listener at the server with no key | Gets every frame and hears only noise; each person opens exactly the epochs they were in the room for |
| The Room Secret | Found in no request, socket frame, console line or server log |
| RFC 9605 test vectors | All 289 header vectors and the `0x0004` frame vector pass in Node, three browser engines and Swift |
| Browser and app in one group | `ts-mls` and `mls-rs` agree across 21,509 group steps, open rooms and locked ones |
| Mouth to ear, on a clear network | 65 to 80 ms for the call itself; 80 to 170 ms with noise suppression and playback, by browser |
| 5% of packets lost on the way to a listener | Under 1% of the audio has to be covered up |
| The voice service restarts, or a media worker dies | People are talking again in about a second |
| One media worker | Forwards about 600 audio streams on the live host |

## Where it stands

**Pre-1.0. The Walkie-Talkie is live on the web; the iPhone and iPad app is
being built now.** Calls and meetings already run on the same encrypted
engine, with their full screens still to come.

| Phase | What | Status |
| --- | --- | --- |
| 0 | Foundation: repository, database, anonymous sessions, hosting, the design kit | Done |
| 1 | The encrypted voice stack: SFrame, MLS, the Room Secret, safety codes, the media service, noise suppression, and the checks above | Done |
| 2 | Live Walkie-Talkie on hollerkey.com: rooms, floor control, radio sounds, the console and the push-to-talk screen | Done |
| 4 | iPhone and iPad app: the SwiftUI app, `HollerKeyKit`, MLS in Rust and SFrame in Swift | **In progress** |
| 5 | The app's native audio engine: background audio, CallKit, headset and Action Button push-to-talk, TestFlight | Next |
| 3 | The rest of the web suite: spoken channel codes, QR codes, one-time links, group call and meeting screens, moderation, saved channels, settings | After the app |
| 6 | Self-hosting kit for Docker and Linux, backups, load checks and a security audit | |
| 7 | App Store release and `v1.0.0` | |

Phases 4 and 5 run ahead of Phase 3 on purpose: the app comes first.
[BUILD.md](BUILD.md) tracks every step, and
[docs/roadmap.md](docs/roadmap.md) explains the order.

### What it will never be

- No text chat, direct messages or message history. Voice only.
- No accounts, login walls or social graph.
- No recording, transcription or telemetry on the server.
- No service you are forced to trust: run your own from this repository.

## How it is built

<div align="center">
  <img src="docs/images/design-kit.png" alt="Part of the HollerKey design kit: buttons, the four states of the push-to-talk key (hold to talk, transmitting, receiving, busy), status lamps, level meters and readouts." width="820">
  <p><sub>One hardware-radio look, drawn in CSS and SVG. The same generator makes the web's art and the app's.</sub></p>
</div>

| Layer | Technology |
| --- | --- |
| Pages and room server | SvelteKit 3, Svelte 5 and strict TypeScript 6 on Node 26. One server (`hollerkey-web`) answers the pages, `/api/*` and the room protocol on `/ws` |
| Voice | A separate service (`hollerkey-voice`) running mediasoup on one UDP and TCP port. A deploy of the site never cuts a conversation |
| Encryption | SFrame over Opus frames, keyed by MLS: `ts-mls` in browsers, `mls-rs` (Rust) in the app, with an optional External PSK |
| Audio | 48 kHz Opus with FEC and DTX, RNNoise in WebAssembly, Web Audio playback; Apple's voice processing on iPhone and iPad |
| Styling and art | Tailwind CSS 4 on the kit's own palette; `pnpm art` generates the SVG for the web and the tokens and assets for Swift |
| Database | PostgreSQL 18 with Drizzle ORM, for guests and Persistent Channels. An ephemeral room writes no rows |
| iPhone and iPad | Swift 6 and SwiftUI, with the logic in the `HollerKeyKit` package |
| Hosting | Linux, Caddy for HTTPS, two sandboxed systemd units and an `nftables` connection cap |

```text
hollerkey/
├── web/        the SvelteKit app, the room server and the voice service
├── ios/        the iPhone and iPad app, HollerKeyKit and the Rust MLS member
├── deploy/     systemd units, the Caddy site, firewall rules and the deploy script
├── docs/       voice design, protocol, design kit, iOS, roadmap
└── licenses/   every third-party notice
```

## Run it yourself

You need Node `26.13.1` and pnpm `12.18.0` (`web/.node-version` and
`web/package.json` pin them). Build once:

```sh
cd web
pnpm install --frozen-lockfile
pnpm build
```

Then start three things, each in its own terminal, from `web/`:

```sh
# 1. The site and the room server. It makes the secret file on first start.
PORT=8000 ORIGIN=http://127.0.0.1:8000 HOLLERKEY_SECRET_FILE=../artifacts/secret \
  HOLLERKEY_VOICE_URL=http://127.0.0.1:4325 pnpm start
```

```sh
# 2. The voice service, sharing that secret.
HOLLERKEY_SECRET_FILE=../artifacts/secret VOICE_ORIGINS=http://localhost:5173 \
  VOICE_MEDIA_PORT=0 VOICE_LISTEN_IPS=127.0.0.1 node build/voice/voice.js
```

```sh
# 3. The pages, with /api, /ws and /voice forwarded to the two above.
pnpm dev
```

Open `http://localhost:5173` in two browser windows, start a Walkie-Talkie in
one, open its link in the other, and talk. Firefox also needs your machine's
LAN address in `VOICE_LISTEN_IPS`. Set `DATABASE_URL` to a migrated PostgreSQL
18 database to keep guests and Persistent Channels across restarts.

On a real server, Caddy takes the place of step 3: `deploy/` holds the systemd
units, the Caddy site and the deploy script that run hollerkey.com, and
`deploy/docker/` a Docker Compose kit that brings up the site, voice,
PostgreSQL and HTTPS on one machine. [docs/self-hosting.md](docs/self-hosting.md)
has both.

## Working on the project

The local checks, which CI runs too:

```sh
(cd web && pnpm check && pnpm lint && pnpm test && pnpm build)
(cd web && pnpm e2e)
(cd web && pnpm voice:check && pnpm voice:mls)
ios/test.sh
```

The database tests need `HOLLERKEY_TEST_DATABASE_URL`, pointing at a
disposable PostgreSQL 18 database whose name contains `test`.

- [CONTRIBUTING.md](CONTRIBUTING.md) -- setup, every command, the tests, the
  database and deploying; start here
- [AGENTS.md](AGENTS.md) -- the conventions and invariants every change must
  keep (written for AI agents, useful for humans too)
- [BUILD.md](BUILD.md) -- the phases, steps, decisions and where work stands
- [docs/voice.md](docs/voice.md) -- threat model, encryption design and
  measurements
- [docs/protocol.md](docs/protocol.md) -- the room protocol, the HTTP API and
  voice signalling
- [docs/design.md](docs/design.md) -- the design kit, tokens, sounds and layout
  rules
- [docs/ios.md](docs/ios.md) -- the iPhone and iPad app

Found a bug, a security problem or have an idea? Open an issue on
[GitHub](https://github.com/dunamismax/hollerkey/issues) or
[Codeberg](https://codeberg.org/dunamismax/hollerkey/issues). The source is
mirrored on both.

## Origins and license

HollerKey's voice engine comes from the owner's
[RiverMind Poker](https://github.com/dunamismax/rivermind-poker), where it
carries the voice at the poker tables. HollerKey takes that engine, turns
tables into rooms of up to 50, and builds a voice-first product around it.

HollerKey is licensed under the **GNU General Public License, version 3 or
later**. See [LICENSE](LICENSE). The owner grants an additional permission
under section 7 to distribute the iPhone and iPad app through the App Store
([licenses/App-Store-permission.txt](licenses/App-Store-permission.txt)).
Third-party notices are kept in [`licenses/`](licenses/): the RFC 9605 test
vectors (IETF Trust), `ts-mls` (MIT), `mls-rs` (Apache-2.0 or MIT), `str0m`
(MIT or Apache-2.0), the BIP-39
English word list (MIT), RNNoise through `@sapphi-red/web-noise-suppressor`
(MIT, Apache-2.0 and BSD-3-Clause), mediasoup (ISC) and the `uqr` QR code
encoder (MIT).
