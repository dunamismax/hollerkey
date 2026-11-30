# HollerKey build tracker

What is left to do before and after 1.0, and where it stands. Start with **Now**, then read [AGENTS.md](AGENTS.md) for how to work. The [phase overview](#phase-overview) gives the order, and every open step has its acceptance criteria.

**Finished work is not kept here.** Once a step or phase is done and recorded, it moves word for word to `docs/build-history.md`, with older handoffs. Agents do not read that file: what still applies stays here, in [AGENTS.md](AGENTS.md), and in `docs/` (see [How to keep this file](#how-to-keep-this-file)).

**Jump to:** [Now](#now) · [The 1.0 product](#the-10-product) · [How to keep this file](#how-to-keep-this-file) · [Settled decisions](#settled-decisions) · [Open questions](#open-questions) · [Phase overview](#phase-overview) · [Phase 0](#phase-0--foundation-scaffold-and-live-infrastructure) · [Phase 1](#phase-1--port-and-scale-the-e2ee-voice-stack) · [Phase 2](#phase-2--rooms-anonymous-invites-and-walkie-talkie--meeting-control-plane) · [Phase 3](#phase-3--dedicated-web-frontend) · [Phase 4](#phase-4--native-iphone-and-ipad-app--foundation-and-cross-play) · [Phase 5](#phase-5--native-iosipados-audio-engine--background-lock-screen-and-hardware-ptt) · [Phase 6](#phase-6--self-hosting-package-operations-and-hardening) · [Phase 7](#phase-7--app-store-and-10-release) · [Release checklist](#10-release-checklist) · [Phase 8](#phase-8--after-10-not-gating) · [Handoff log](#handoff-log)

## Now

| | |
| --- | --- |
| **Current phase** | [Phase 0 · Foundation, scaffold, and live infrastructure](#phase-0--foundation-scaffold-and-live-infrastructure). |
| **Next step** | **P0.3 · Anonymous guest session, room protocol v1, and Node server skeleton** (its dependency `P0.2` is done), then **P0.5** (hardware-inspired design kit, which needs only `P0.1`) and **P0.4** (`hollerkey.com` hosting on `ubuntu-vm`, an owner gate). First, once the owner approves a push: push `main`, check the CI run, and finish `P0.1`. |
| **In progress** | None. `P0.1` is built and passes locally; its last criterion (a green CI run) waits on the first push. |
| **Background run** | None. |
| **Blockers** | The first `git push origin main` waits on the owner's approval (`Q-3`), and with it CI's first run. None otherwise for Phases 0–3 locally. Prerequisites to settle with the owner before live voice deploy / App Store: **Q-1** (public media port `3479` UDP+TCP forwarded on router → Windows host → `ubuntu-vm`, since `rivermind-poker-voice` owns `3478`), **Q-2** (confirm `127.0.0.1:4324` and `4325` free on `ubuntu-vm`), and **Q-3** (App Store bundle ID, display name, territory rules, and whether RiverMind's standing push/deploy/TestFlight approvals apply). Standing conditions inherited from this Mac and `ubuntu-vm`: (1) `pnpm install --frozen-lockfile` fetches mediasoup's worker binary from GitHub; (2) the iOS Simulator microphone emits silence on this Mac, so simulator voice tests inject a `#if DEBUG` tone; (3) `ssh root@ubuntu-vm` may pause at a Tailscale SSH browser check. |
| **Live site** | `https://hollerkey.com` DNS is bought and configured; not yet deployed (awaits `P0.4`). |
| **`main`** | `P0.1` (`d453c02`) and `P0.2` (`dd91b19`) are committed locally and **not pushed**; `origin/main` is at `3cb0a10` (the foundation docs). |
| **Last updated** | 2026-11-30 (`P0.1` built, `P0.2` done) |

## The 1.0 product

HollerKey 1.0 is the best self-hosted, anonymous, end-to-end encrypted voice communication app on the internet — live at [hollerkey.com](https://hollerkey.com), turnkey to self-host anywhere, and shipping as a native iPhone and iPad app on the App Store alongside a full desktop and mobile web client.

There is **no text chat, no sign-up, no phone number, and no tracking**. Someone opens HollerKey, taps once to start a **Walkie-Talkie channel** (press-and-hold or latch PTT, optional half-duplex floor control, authentic synthesized radio clicks and Roger Beeps, haptics), a **Direct or Group Call** (full-duplex with RNNoise, per-speaker volume, spatial audio, deafen, listen-only), or a **Group Meeting** (Raise Hand speaker queue, room lock, knock-to-join waiting lobby, host moderation), and invites anyone via a link (`/r/<code>`, optionally zero-knowledge locked with `#k=<secret>`), a short spoken channel code, a QR code, or a one-time expiring link. Everyone verifies the 4-word safety code aloud if they want proof against any intermediary. Rooms are ephemeral by default (zero database rows, burn-on-empty) or persistent when a group wants a saved channel dial. On iPhone and iPad, HollerKey runs a native audio engine that stays connected with the screen locked, integrates with CallKit and Bluetooth headsets, and keys up from the Action Button — sharing every room seamlessly with people in any browser.

The [1.0 release checklist](#10-release-checklist) defines "done" precisely.

## How to keep this file

1. **Orient.** Read **Now**, then [AGENTS.md](AGENTS.md). Run `git status --short --branch` and `git log -5 --oneline`. Preserve unrelated work in the tree.
2. **Choose.** The owner’s current request comes first. Otherwise take **Next step**, or the first unchecked step in the current phase whose dependencies are checked. Phase entry conditions apply to every step under that heading.
3. **Claim.** Put the step ID, a one-line goal, and today’s date under **In progress** in **Now**. Claim one step at a time.
4. **Build and verify.** Indented checkboxes under each step are its **Done when** criteria. Verify every one through the real entry point (browser, server, voice SFU, iOS Simulator, or live site) as well as automated tests. Follow the two-tier testing gate in [AGENTS.md](AGENTS.md#4-git).
5. **Record.** Tick each verified criterion, then tick the step. Add an `Evidence:` line with the commit hash and the checks actually run (1–2 sentences; link longer write-ups in `docs/`). For partial work, leave the step unchecked and add a `Remaining:` line stating what is left and why.
6. **Move finished work out.** Once a ticked step's record is complete (`CI:` and, where applicable, `Deployed:` lines), cut the whole step from here and paste it under the marker line at the top of `docs/build-history.md` under a dated heading. Do not read `docs/build-history.md` during normal work. Durable facts, conventions, and pitfalls go in `AGENTS.md` or `docs/`, never only in a moved record.
7. **Advance.** Update **Now** (next step, in progress, blockers, live site, `main`, date). When a phase's exit criteria are all ticked, tick the phase in the [phase overview](#phase-overview) and advance **Current phase**.
8. **Hand off.** Prepend a concise entry to the [handoff log](#handoff-log). Keep the newest three entries here and move older ones to `docs/build-history.md`.

**Changing the plan.** You may split a step (`P1.4` → `P1.4a`, `P1.4b`), add a step discovered to be necessary, or reword a criterion that proved wrong; explain why in the handoff log. Never delete an unfinished step, lower acceptance criteria, reorder phases, or alter a settled decision without owner approval — raise an open question instead.

**Step format.** `- [ ] **P<phase>.<step> · Title** · Depends on: <step IDs or none>` optionally followed by `· **Owner gate:** <action>`. Indented checkboxes list verification criteria; below them go `Evidence:`, `CI:`, `Deployed:`, and (if partial) `Remaining:`.

**Ticking.** Tick a box only when the work is committed, the tests pass, and the behavior has been verified through its real entry point. Never delete a ticked item (move finished steps to `docs/build-history.md`).

## Settled decisions

Build on these; change one only with the owner’s explicit approval.

| ID | Decision |
| --- | --- |
| D-1 | **Voice and audio only, forever.** HollerKey has zero text chat, zero message logs, zero file sharing, and zero video. All human interaction happens through live audio, non-verbal status indicators (speaking, keying, muted, deafened, hand raised, listening), and optional synthesized audio cues. |
| D-2 | **End-to-end encrypted with no unencrypted fallback.** Ported from RiverMind Poker's table voice: every Opus frame is sealed with SFrame (RFC 9605 `0x0004`, `AES_128_GCM_SHA256_128`) under epoch base keys from an MLS group (RFC 9420 `0x0001`, `MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519`). Every room computes a 4-word BIP-39 safety code (60 × 10,000 chained PBKDF2-SHA256 rounds over `epoch_authenticator`, salt `"HollerKey room safety code 1"`). Any unverified leaf in the ratchet tree holds outbound encryption immediately. Optional `#k=<secret>` URL fragments or spoken passphrases bind an RFC 9420 External PSK that never leaves the client. The SFU strips `ssrc-audio-level` and never records, transcribes, or buffers audio. |
| D-3 | **Anonymous by default, zero accounts, zero tracking.** No email, phone number, password, or sign-up. Guests receive a signed ephemeral session cookie (`hk_session`, HMAC-SHA256, `HttpOnly`, `SameSite=Lax`, `Secure` outside loopback) on web and a per-server non-synchronizable Keychain token on iOS/iPadOS, an auto-generated customizable callsign, and one-tap **Burn Identity** (`DELETE /api/guest`). Zero third-party analytics, ads, or crash SDKs. |
| D-4 | **Three voice modes on one engine.** Every room supports (1) **Walkie-Talkie (PTT)** with hold/latch/toggle key, optional half-duplex Floor Control (single active speaker, max transmission timer, priority break-in, busy tone) or Open PTT, and local synthesized radio earcons & haptics; (2) **Direct / Group Call (Full-Duplex)** with RNNoise, VAD, per-speaker 0–200% gain, spatial stereo panning, deafen, listen-only, and selectable Opus bitrates; and (3) **Group Meeting (Moderated)** with Raise Hand queue, room lock, knock-to-join waiting lobby, polite mute-all/request-unmute, mid-call mode switching, and kick/ban with instant MLS removal and epoch rotation. |
| D-5 | **Anonymous invite and discovery suite.** Guests join rooms without accounts via: (1) Direct Invite Link (`https://hollerkey.com/r/<code>` + optional `#k=<secret>`, `noindex`, leak-free OG metadata, iOS Universal Links); (2) Short Spoken Channel Code (`XXXX-XXXX`, rate-limited constant-time lookup); (3) On-device QR code display & scanner; (4) One-time, time-expiring, max-use, and host-rotatable links; (5) 1-tap **"Drop a Line"** instant 1-on-1 ephemeral call; and (6) Device-local Saved Channel Presets (`CH 1–CH 8`, never cloud-synced). |
| D-6 | **Ephemeral by default, persistent by choice.** Default rooms are **Ephemeral (Burn-on-Empty)**: held strictly in RAM, writing zero rows to PostgreSQL, and destroyed the moment the last member disconnects. Users may opt into a **Persistent Channel** (stored in PostgreSQL) that survives server restarts with stable/rotatable invite links for families and recurring groups. |
| D-7 | **Infrastructure stack ported from RiverMind Poker.** SvelteKit 3 · Svelte 5 · strict TypeScript 6 · Tailwind CSS 4 · PostgreSQL 18 + Drizzle ORM · Node 26 (`adapter-node` + `ws`) · mediasoup SFU · Caddy. No Python in the serving or build stack. Exact dependency pins (`saveExact`, `--frozen-lockfile`, `--locked`) matching `ubuntu-vm`'s web platform contract. |
| D-8 | **Separate standalone voice service.** `hollerkey-voice` runs as its own sandboxed systemd unit (`web/voice/server.ts`, bundled independently into `build/voice/` with `mediasoup-worker`) so web deploys never cut active conversations. Scales with a multi-worker mediasoup pool (room-pinned across CPU cores) over one multiplexed UDP+TCP port (`Q-1`) and holds only the derived `voice-key`, never the session secret. |
| D-9 | **High-quality audio processing.** 48 kHz mono Opus (FEC + DTX, selectable 24/48/64/96 kbps), RNNoise WebAssembly noise suppression (explicit 1-channel input, requiring `'wasm-unsafe-eval'` in `script-src` for this alone), Chromium 10 ms loopback AEC, per-speaker gain (0–200%), spatial stereo panner, and native Apple Voice Processing on iOS. |
| D-10 | **One clean, tactile, hardware-inspired look.** Drawn in CSS and hand-drawn SVG on a tokenized Tailwind CSS 4 dark radio palette, with `pnpm art` generating both web assets and native SwiftUI tokens/art so platforms never drift. Thumb-safe `100svh` mobile layout where primary PTT/Mute controls never move under a finger; no looping `transform` animations. |
| D-11 | **Native iPhone and iPad app with two-stage audio cutover.** Swift 6, SwiftUI, `HollerKeyKit` SPM package, iOS 26.0+, iPhone and iPad (`TARGETED_DEVICE_FAMILY = "1,2"`). **Phase 4** ships immediate Web ↔ iOS/iPadOS E2EE cross-play using RiverMind's proven `Voice.bundle` bridge (`hollerkey-voice://app/`). **Phase 5** completes the full native audio engine — native WebRTC + `libmediasoupclient` + Swift `SFrame.swift` + Rust `mls-rs` XCFramework + `AVAudioSession` background audio + `CallKit` + Action Button App Intents — and retires `Voice.bundle` once native matches or beats every latency, CPU, and E2EE check. |
| D-12 | **Self-hosted first.** Deployed at `https://hollerkey.com` on `ubuntu-vm` with `deploy/update.sh`, AND ships a turnkey Docker Compose / Linux self-hosting kit (`deploy/docker/`, `docs/self-hosting.md`). The iOS/iPadOS app defaults to `https://hollerkey.com` and lets users connect to any self-hosted `https://` HollerKey server. |
| D-13 | **License.** GPL-3.0-or-later (`LICENSE`) with the owner's section 7 App Store additional permission (`licenses/App-Store-permission.txt`). App ships only owner code and permissively licensed libraries; every upstream notice from `rivermind-poker` and new dependencies is preserved in `licenses/`. |
| D-14 | **Technical decisions, downloads, and installs are pre-approved.** Agents download, install, and pin official toolchains, SDKs, crates, npm packages, Swift packages, and WebRTC/mediasoup binaries as needed, recording licenses in `licenses/` and summarizing additions in the handoff. |
| D-15 | **Owner gates.** Tagging releases, publishing release notes, changing settled decisions, deleting unfinished steps, lowering acceptance criteria, reordering phases, or anything touching money/real identity always require explicit owner approval. Standing push/deploy/App Store upload permissions await `Q-3`. |
| D-16 | **Measure over assume.** Latency, packet-loss concealment, CPU/RAM capacity, and cryptographic isolation (keyless SFU tap proof + RFC 9605 + MLS WG vectors + 20,000-step `ts-mls`/`mls-rs` parity) are verified by automated suites and recorded measurements, never assumed. |

## Open questions

Use each default until the owner decides otherwise. **Needed by** names the step that relies on the answer.

| ID | Question | Default until decided | Needed by |
| --- | --- | --- | --- |
| Q-1 | **Public media port on the home network / `ubuntu-vm`:** `rivermind-poker-voice` already binds UDP and TCP `3478`. Which public port should `hollerkey-voice` bind and have forwarded (router → Windows host → `ubuntu-vm` + `ufw`)? | **UDP + TCP `3479`** (with `inet hollerkey_voice` nftables table capping TCP at 32 connections per IPv4 / IPv6 `/64`). Owner must confirm router + Windows host forwarding before live voice smoke tests. | P0.4, P1.4, P3.6 |
| Q-2 | **Loopback ports on `ubuntu-vm`:** `4320` is `rivermind-poker-web`, `4322` is `fieldcadence`, `4323` is `rivermind-poker-voice`. Confirm `4324` (`hollerkey-web`) and `4325` (`hollerkey-voice`) are unused on `ubuntu-vm`. | `127.0.0.1:4324` (`hollerkey-web`) and `127.0.0.1:4325` (`hollerkey-voice`), verified with `ss -tlnp` on `ubuntu-vm` during `P0.4`. | P0.4 |
| Q-3 | **App Store identity, territories, and standing deploy/publish approvals:** Confirm bundle ID (`com.hollerkey.app`), App Store display name (`HollerKey`), whether France is omitted to avoid the custom-encryption declaration (as on RiverMind Q-19), and whether RiverMind's standing approvals (auto push & deploy on `main`, auto TestFlight/App Store uploads, App Store Connect record creation) carry over to HollerKey. | Bundle ID `com.hollerkey.app`, name `HollerKey`, individual developer account (`D9QMP3LP8H`), omit France unless declaration filed; ask owner before first live deploy and App Store upload until standing approval is confirmed. | P0.4, P4.1, P4.7, P7.1 |
| Q-4 | **TURN-over-TLS on TCP 443** for strict corporate/cellular firewalls that block both UDP and TCP `3479`? | Not in 1.0 unless real-network testing in `P6.3` shows frequent `4504` unreachable failures; mediasoup single-port UDP+TCP covers nearly all networks, and TURN can be added cleanly in `P6.3` or Phase 8. | P6.3 |
| Q-5 | **Room participant ceiling & SFrame KID layout:** RiverMind used `senderBits: 6` (max 64 leaves, 9 seats). How large should HollerKey group meetings scale in 1.0? | `LAYOUT = { epochBits: 4, senderBits: 8 }` (256 leaf indices in the same 2-byte KID), targeting up to **32–50 total participants** per room (up to **16 simultaneous active producers** + listen-only audience) backed by a multi-worker mediasoup pool sized on `ubuntu-vm` in `P1.6` / `P6.4`. | P1.1, P1.4, P2.1 |
| Q-6 | **Apple `PushToTalk` (`PTChannelManager`) framework vs zero-APNs `AVAudioSession` + `CallKit`:** Apple's `PushToTalk` framework gives a system lock-screen PTT banner, but waking a terminated app requires APNs push notifications (adding Apple push infrastructure). | Ship **zero-APNs** `AVAudioSession` (`UIBackgroundModes: ["audio"]`) + `CallKit` + Live Activity + Action Button in Phase 5 so HollerKey stays 100% self-hosted with zero Apple push dependency. Keep `PushToTalk` framework + optional self-hosted APNs relay in Phase 8 (`P8.4`) unless the owner asks for it sooner. | P5.4, P5.5 |
| Q-7 | **Custom self-hosted server trust model in the iOS app:** When a user opens an invite link pointing to a third-party HollerKey domain or enters a custom server URL, how should the app confirm it? | Default to `https://hollerkey.com`. Allow adding any `https://` server in Settings; when opening a link for an unfamiliar server, show a clear confirmation sheet naming the server domain before connecting or creating a session there. | P4.2 |
| Q-8 | **Support and privacy contact channel** for `/privacy`, `/support`, and App Store listing? | Public issue trackers on GitHub (`https://github.com/dunamismax/hollerkey/issues`) and Codeberg (`https://codeberg.org/dunamismax/hollerkey/issues`), with open reports reviewed within 7 days (matching RiverMind Q-19). | P3.5, P7.1 |
| Q-9 | **Persistent channel inactivity retention:** How long should an unused Persistent Channel remain in PostgreSQL before automatic cleanup? | 30 days of zero joins/activity, shown clearly when creating a Persistent Channel (Ephemeral rooms keep 0 rows and expire immediately on empty). | P0.2, P2.1 |
| Q-10 | **Light theme alongside dark hardware console?** | Dark-only for 1.0 (high-contrast calm radio console); light theme deferred to Phase 8 (`P8.8`). | P0.5 |

## Phase overview

- [ ] **Phase 0 · Foundation, scaffold, and live infrastructure.** Repository bootstrap, PostgreSQL/Drizzle schema, anonymous guest & room server skeleton, `hollerkey.com` live hosting on `ubuntu-vm`, and the hardware-inspired visual kit.
- [ ] **Phase 1 · Port and scale the E2EE voice stack.** SFrame (RFC 9605), MLS (RFC 9420) + zero-knowledge `#k=` External PSK, 4-word BIP-39 safety code, multi-worker mediasoup SFU (`hollerkey-voice`), RNNoise & spatial playback pipeline, and full cryptographic/tap/measurement verification.
- [ ] **Phase 2 · Rooms, anonymous invites, and walkie-talkie / meeting control plane.** Ephemeral and persistent rooms, complete zero-account invite suite (links, spoken codes, QR, one-time/expiring, Drop a Line), walkie-talkie floor control & synthesized earcons, meeting moderation (Raise Hand, lock, waiting lobby, kick), safety controls, and concurrency/restart tests.
- [ ] **Phase 3 · Dedicated web frontend.** Best-in-class dark hardware console, thumb-safe Walkie-Talkie PTT screen, Full-Duplex Group Call & Meeting screen, invite/QR/safety verification flows, accessibility, keyboard control, PWA manifest, SSR public pages, and live web launch on `hollerkey.com`.
- [ ] **Phase 4 · Native iPhone and iPad app — foundation and cross-play.** Swift 6 + SwiftUI app (`HollerKey` + `HollerKeyKit`), custom self-hosted server support, Universal Links, QR scanner, Core Haptics, `Voice.bundle` cross-play, iPad/landscape/hardware keyboard support, and first TestFlight cellular check.
- [ ] **Phase 5 · Native iOS/iPadOS audio engine — background, Lock Screen, and hardware PTT.** Rust `mls-rs` XCFramework (with External PSK), full Swift SFrame `KeyStore`, native WebRTC + `libmediasoupclient`, `AVAudioSession` background audio, `CallKit`, Live Activity, Action Button App Intents, benchmark, and cutover retiring `Voice.bundle`.
- [ ] **Phase 6 · Self-hosting package, operations, and hardening.** Turnkey Docker/Compose self-hosting kit, observability and verified backups, real-device cellular/NAT64/Android verification, multi-worker load test, security & crypto audit, and first-time user playtest.
- [ ] **Phase 7 · App Store and 1.0 release.** App Store screenshots, privacy labels, final docs and license audit, `v1.0.0` release, and App Store publication.
- Phase 8 · After 1.0 (not gating). Dual-watch multi-channel scan, Apple Watch companion, CarPlay, Apple `PushToTalk` framework, macOS menu bar PTT, dedicated hardware PTT buttons, Android native app, Light Theme, and federated multi-region relays.

---

## Phase 0 · Foundation, scaffold, and live infrastructure

**Goal:** Stand up a clean, strictly typed, tested, deployable HollerKey repository and live `hollerkey.com` shell matching RiverMind Poker's engineering quality before porting voice. Source reference: `/Users/sawyer/github/rivermind-poker`.

**Exit criteria**
- [ ] Every step `P0.1`–`P0.5` is ticked.
- [ ] CI passes on `main` (typecheck, lint, unit + DB tests, build, Playwright across Chromium/Firefox/WebKit).
- [ ] `https://hollerkey.com` answers `/healthz` with the deployed commit over HTTPS behind Caddy on `ubuntu-vm`.

- [ ] **P0.1 · Repository scaffold, licenses, and CI** · Depends on: none
  - [x] Initialize `web/` on the exact pinned toolchain from `AGENTS.md` (Node `26.13.1`, pnpm `12.18.0`, SvelteKit `3.4.0`, Svelte `5.58.1`, `adapter-node` `6.0.5`, Tailwind CSS `4.3.5`, TypeScript `6.0.3`, Vite `8.3.8`, Vitest `5.1.1`, Playwright `1.65.1`, Drizzle `0.45.4`/`0.31.11`, `pg` `8.23.1`, `ws` `8.23.0`, `mediasoup` `3.32.2`, `mediasoup-client` `3.26.0`, `ts-mls` `1.6.4`, `@sapphi-red/web-noise-suppressor` `0.4.1`). Copy `web/patches/ts-mls@1.6.4.patch` and configure `pnpm-workspace.yaml` (`saveExact`, `engineStrict`, `allowBuilds`, `patchedDependencies`).
  - [x] Port `vite.config.ts` (strict hash CSP with `'wasm-unsafe-eval'`, `announcerWithoutInlineStyle`, `assetsInlineLimit`), `vite.server.config.ts` (zero-`node_modules` `build/start.js`; `build/migrate.js` joins it with the migrator in `P0.2`), `scripts/check-inline-code.js`, `eslint.config.js`, `prettier.config.js`, and `playwright.config.ts` (the live, visual and voice-check configs arrive with what they test: `P0.4`, `P0.5`, `P1.6`).
  - [x] Add `LICENSE` (GPL-3.0-or-later), `licenses/` (`App-Store-permission.txt`, `RFC9605.txt`, `ts-mls.txt`, `python-mnemonic.txt`, `web-noise-suppressor.txt`), `.gitignore` (excluding `artifacts/`, `web/build/`, `Voice.bundle`, `*.xcframework`, `.env`), `CONTRIBUTING.md`, `docs/roadmap.md`, and `docs/build-history.md` with its marker line.
  - [ ] Add `.github/workflows/test.yml` running `pnpm check`, `pnpm lint`, Vitest with `postgres:18`, `pnpm build`, and Playwright (Chromium/Firefox/WebKit, desktop & phone). Verify `pnpm check && pnpm lint && pnpm test && pnpm build` pass locally.
  - Evidence: `d453c02`. `web/` installs from the lockfile on Node 26.13.1 and pnpm 12.18.0 with every version in the criterion pinned, mediasoup's worker fetched and the `ts-mls` patch applied (`pnpm install --frozen-lockfile`). `pnpm check`, `pnpm lint`, `pnpm test` (8 tests) and `pnpm build` pass; the build writes `build/start.js` and ends with `check-inline-code.js` ("1 page(s) keep the CSP"). `pnpm e2e` passes in all six projects (18 tests: the site's headers and policy, `/healthz`, immutable asset caching, the shell with no policy violation, no overflow and no axe finding), and the shell was opened in a browser from `node build/start.js`. `LICENSE` is byte for byte gnu.org's GPL-3.0 text.
  - Remaining: the workflow has never run, since nothing has been pushed. The last criterion and the step are ticked once the first push's run is green (the push waits on the owner, `Q-3`).

- [x] **P0.2 · PostgreSQL 18 and Drizzle schema** · Depends on: P0.1
  - [x] Define `web/src/lib/server/db/schema.ts`, `pool.ts` (`createPool` with `error` listener logging code only), `migrate.ts` (advisory lock), `time.ts` (`epochOf`), and per-worker test-database template cloning (`HOLLERKEY_TEST_DATABASE_URL` guard requiring `test` in DB name).
  - [x] Tables (unqualified for `app` schema): `guests` (`id`, `callsign`, `created_at`, `last_seen_at`, `deleted_at`), `rooms` (persistent channels only: `id`, `name`, `mode`, `options` jsonb, `host_token_hash`, `locked`, `status`, `created_at`, `last_active_at`, `expires_at`), `room_invites` (`id`, `room_id`, `code_hash`, `spoken_code_hash`, `kind` [`permanent|expiring|one_time|max_uses`], `max_uses`, `uses`, `expires_at`, `revoked_at`, `created_at`), `guest_relations` (`guest_id`, `target_id`, `kind` [`mute|block`]), `voice_reports` (`reporter_id`, `target_id`, `room_id`, `reporter_network`, `created_at`), `voice_suspensions` (`guest_id`, `until`, `created_at`).
  - [x] Generate `web/drizzle/0000_initial.sql`, verify zero `"public".` prefixes, bundle `scripts/db-migrate.ts` as `build/migrate.js` (`vite.server.config.ts`), and verify `pnpm db:migrate` and parallel Vitest `*.db.spec.ts` runs pass cleanly.
  - Evidence: `dd91b19`. The six tables are as listed, with two additions the rules needed: an identity `id` on `voice_reports` and one report per reporter, target and room (`uq_voice_reports_reporter_id_target_id_room_id`). A callsign is not unique. With `HOLLERKEY_TEST_DATABASE_URL` on local PostgreSQL 18, `pnpm test` passes 26 tests in 6 files, the database files in parallel on per-worker clones that the run drops afterwards: migrate on an empty database and again, two migrations at once (the advisory lock), `SET ROLE`, tables following `search_path` into another schema, every check, unique and cascade, `epochOf` to the microsecond, a pool living through ended connections, and `/healthz` at 503 while the database is away. Without the variable they skip, and with `CI` set they fail. A copy of `build/` and `drizzle/` with no `node_modules` ran `node build/migrate.js` ("Applied 0000_initial.", then "The database is up to date."), as did `pnpm db:migrate`. Full local gate passed after it (check, lint, tests with the database, build, Playwright in `chromium` and `chromium-phone`).
  - CI: not run yet (first push waits on the owner).

- [ ] **P0.3 · Anonymous guest session, room protocol v1, and Node server skeleton** · Depends on: P0.2
  - [ ] Port anonymous session auth (`hk_session` HMAC-SHA256 cookie, `publicRef = SHA-256("ref:" + guestId).slice(0,16)`, radio/nature callsign generator, editable callsign with length/safety filter, `DELETE /api/guest` immediate burn/erasure, `networkOf` IPv4 + IPv6 `/64`).
  - [ ] Build `web/server/index.ts`, `app.ts`, and `api.ts`: `/healthz` (with `REVISION` and DB check), `/api/*` ahead of SvelteKit with strict `originAllowed()`, `/ws` with `15_000 ms` heartbeat pings and `64 KiB` max text frame, `/.well-known/apple-app-site-association` (matching `/r/*` when `HOLLERKEY_APPLE_APP_IDS` is set), `/voice-files.json`, and `HOLLERKEY_CANDIDATE=1` read-only mode.
  - [ ] Define `web/src/lib/protocol-v1.ts` (all HTTP DTOs and `/ws` room protocol v1 messages) and document it in `docs/protocol.md`.
  - [ ] Verify session lifecycle, CORS/origin rejection, candidate mode, burn-identity erasure, and `/healthz` with Vitest and Playwright against the built server.

- [ ] **P0.4 · Live `hollerkey.com` hosting on `ubuntu-vm`** · Depends on: P0.3 · **Owner gate:** confirm `Q-1` (router/host forwarding for UDP+TCP `3479`), `Q-2` (ports `4324`/`4325`), and first deploy to `hollerkey.com` (or standing approval per `Q-3`)
  - [ ] Port `deploy/setup-database.sh`, `deploy/hollerkey-web.service`, `deploy/hollerkey-voice.service`, `deploy/hollerkey.com.caddy` (matching `/ws` and `/voice` by path alone, never adding CSP to pages/assets, rate-limit zones), `deploy/voice-firewall.nft` (`inet hollerkey_voice`, 32 TCP conn cap per IPv4 / IPv6 `/64` on port `3479`), `deploy/update.sh`, `deploy/smoke.sh`, and `deploy/ci-status.py`.
  - [ ] Provision `hollerkey` and `hollerkey_test` on `ubuntu-vm` PostgreSQL 18 via `setup-database.sh`; verify existing sites (`rivermindpoker.com`, `fieldcadence.app`) remain untouched.
  - [ ] Deploy the Phase 0 shell to `https://hollerkey.com` via `deploy/update.sh` and verify HTTPS, HSTS, `www.hollerkey.com` 301 redirect, `/healthz` matching commit SHA, `web-live`, and `smoke.sh`.

- [ ] **P0.5 · Hardware-inspired visual kit and art generator** · Depends on: P0.1
  - [ ] Write `docs/design.md` defining HollerKey's dark precision-radio aesthetic: matte charcoal/slate chassis, warm amber/signal-green/transmit-crimson LEDs, monospaced telemetry, tactile beveled PTT key, WCAG 2.2 AA contrast tokens (`theme.spec.ts` asserts contrast ratios), and zero-movement-under-finger layout rules.
  - [ ] Build `web/src/styles/theme.css`, `kit.css`, `sprites.css`, and `web/scripts/art/` (`ui.js`, `icons.js`, `swift.js` stub ready for Phase 4) generating hand-drawn radio/audio/lock/PTT/signal SVGs, app icons, favicons, and PWA icons (`pnpm art`).
  - [ ] Add `/style` design-kit preview page and `pnpm visual` / `pnpm visual:compare` Playwright screenshot harness; verify `art.spec.ts`, `theme.spec.ts`, and `pnpm visual`.

---

## Phase 1 · Port and scale the E2EE voice stack

**Goal:** Extract RiverMind Poker's complete end-to-end encrypted voice engine into HollerKey, generalize it from poker tables to scalable voice rooms, add zero-knowledge `#k=` External PSK support, and verify every cryptographic, privacy, latency, and capacity claim by measurement.

**Exit criteria**
- [ ] Every step `P1.1`–`P1.6` is ticked.
- [ ] `pnpm voice:check` passes in Chromium, Firefox, and WebKit (macOS) and in CI Linux Docker, including the keyless SFU tap proof.
- [ ] `docs/voice.md` documents the full threat model, SFrame/MLS/PSK wire spec, and measured latency, packet-loss, RNNoise, and multi-worker capacity benchmarks.

- [ ] **P1.1 · SFrame (RFC 9605 `0x0004`) engine and worker** · Depends on: P0.1
  - [ ] Port `sframe.ts`, `sframe-transform.ts`, `sframe-client.ts`, `sframe.worker.ts`, and `scripts/sframe-vectors.ts` (`sframe-vectors.json`) from `rivermind-poker`.
  - [ ] Upgrade KID layout to `LAYOUT = { epochBits: 4, senderBits: 8 }` (256 leaf indices, 16 epoch slots, 2-byte minimal big-endian KID, per `Q-5`) while preserving 100% RFC 9605 §4.3 minimal header checks, non-extractable single-usage WebCrypto keys, 128-counter anti-replay window, sender-leaf binding (`wrong-sender`), 250 ms key-wait queue, 2,000 ms epoch grace, and zero unencrypted fallback.
  - [ ] Verify all 289 RFC 9605 Appendix C.1 header vectors + C.3 `0x0004` frame vector in Node and in Chromium, Firefox, and WebKit workers. Start `docs/voice.md`.

- [ ] **P1.2 · MLS (RFC 9420 `0x0001`) group manager, Delivery Service, and 4-word Safety Code** · Depends on: P1.1
  - [ ] Port `group.ts`, `delivery.ts`, `group-keys.ts`, `mls-vectors/` (pinned SHA-256 `source.json` loader), `voice-code.ts`, and `voice-words.json` (BIP-39 2,048-word list).
  - [ ] Generalize credentials from `<seat>:<player>` to `<member>:<publicRef>`, set external sender to `"hollerkey-voice"`, and set safety code salt to `"HollerKey room safety code 1"` (keeping 60 × 10,000 chained PBKDF2-SHA256 rounds so Firefox's WebCrypto queue never glitches live audio).
  - [ ] Preserve strict member commit/proposal filtering, `EpochKeys` stranger-hold guard (`DEPARTURE_GRACE_MS = 3000 ms`, `0 ms` for uninvited leaves), `commitRank` backoff (`1000 ms`), and never calling `resync: true` on external joins.
  - [ ] Verify all 395+ MLS working group test vectors pass under `ts-mls@1.6.4` + patch, plus Vitest tests for churn, races, stranger hold, and safety code stability.

- [ ] **P1.3 · Zero-knowledge `#k=` Room Secret (RFC 9420 External PSK)** · Depends on: P1.2
  - [ ] Design and implement `web/src/lib/voice/psk.ts`: accepts a high-entropy URL fragment secret (`#k=<base64url>`, ≥128 bits) or a user-typed/spoken passphrase (stretched via chunked PBKDF2 to avoid WebCrypto stalls), derives a room-bound External PSK (`psk_id = "hollerkey-room-psk-v1:" || roomId`, 32-byte `psk_secret`), and binds it into MLS group creation and every External Commit / member commit via RFC 9420 §8.4 External PSK.
  - [ ] Verify that a peer or compromised server lacking `#k=` cannot decrypt any SFrame payload or compute a matching 4-word safety code, and that `#k=` never appears in any HTTP request, WebSocket payload, or server log.

- [ ] **P1.4 · Standalone multi-worker mediasoup voice service (`hollerkey-voice`)** · Depends on: P0.3, P1.2
  - [ ] Port `web/voice/server.ts`, `web/vite.voice.config.ts`, `web/scripts/voice-files.js`, and `web/src/lib/server/voice/*` (`media.ts`, `service.ts`, `tokens.ts`, `members.ts`, `address.ts`, `origins.ts`, `limits.ts`, `log.ts`) and `web/src/lib/voice/signalling.ts` (HollerKey voice signalling v1, using RFC-compliant MLS framing from day one).
  - [ ] Expand `Media` from a single mediasoup worker to a **multi-worker pool** (`VOICE_WORKERS`, defaulting to `min(availableParallelism, 4)`), pinning each room to the least-loaded worker over shared UDP+TCP port (`3479` in prod, `0` in tests), with per-worker crash replacement (`1012` reconnect) and graceful dynamic IP updates (`AddressWatch` → `media.reset`).
  - [ ] Enforce `ssrc-audio-level` stripping/refusal, derived `voice-key` separation, 60 s single-use tokens, `/members` signed sync with exponential retry (`1s → 30s`), strict `VOICE_ORIGINS` (allowing `https://hollerkey.com` and `hollerkey-voice://app`, rejecting `"null"`), log redaction (tested by `service.spec.ts`), and standalone `build/voice/` bundling sharing zero chunks with `build/start.js`.

- [ ] **P1.5 · Browser audio pipeline (RNNoise, spatial playback, Chromium AEC, VAD, bitrates)** · Depends on: P1.4
  - [ ] Port `microphone.ts`, `denoise.ts` (RNNoise WASM with explicit 1-channel config and stalled-context fallback), `playback.ts` (per-speaker 0–200% `GainNode`, toggleable `StereoPannerNode`, local post-decryption `AnalyserNode` speaking rings, Chromium `navigator.userAgentData` 10 ms loopback AEC, `setSinkId` output picker, `elements` fallback), `room.ts` (`VoiceRoom` / `VoiceSession` ICE restart & backoff recovery + `4504` unreachable), and `settings.ts`.
  - [ ] Add client-side **Voice Activity Detection (VAD) / Noise Gate** with configurable sensitivity (for clean open-mic calls) and selectable Opus presets: **Low-Bandwidth (24 kbps)**, **Standard (48/64 kbps)**, and **Studio (96 kbps)**, all with FEC + DTX + `zeroRtpOnPause: true`.

- [ ] **P1.6 · Voice verification, keyless tap proof, and benchmark suite** · Depends on: P1.3, P1.5
  - [ ] Port `web/voice/check/` (`sframe.check.ts`, `room.check.ts`, `tap-server.ts` + `tap.check.ts`, `recovery.check.ts` + `relay.ts`, `denoise.check.ts`, `psk.check.ts`), `pnpm voice:check`, `scripts/voice-check-linux.sh`, `pnpm voice:measure` (`delay`, `loss`, `denoise`), and `pnpm voice:load` (multi-worker capacity sizing).
  - [ ] Run `pnpm voice:check` across Chromium, Firefox, and WebKit (and in Linux Docker), confirming keyless SFU tap receives only sealed noise (≤4 dB tone prominence vs >50 dB plaintext) and that `#k=` PSK isolation holds.
  - [ ] Run `pnpm voice:measure` and `pnpm voice:load` (including on `ubuntu-vm` once P0.4 is up) and record exact latency, packet-loss concealment, RNNoise gain, and multi-worker room/people caps in `docs/voice.md`.

---

## Phase 2 · Rooms, anonymous invites, and walkie-talkie / meeting control plane

**Goal:** Build the complete server-side and client-state engine for anonymous rooms, all invite methods, walkie-talkie floor control, radio audio cues, group meeting moderation, and safety controls — completely verified before building the full UI.

**Exit criteria**
- [ ] Every step `P2.1`–`P2.6` is ticked.
- [ ] All three room modes (Walkie-Talkie PTT, Full-Duplex Call, Group Meeting), all anonymous invite methods, floor control, moderation, and safety controls pass Vitest (with PostgreSQL) and Playwright tests.

- [ ] **P2.1 · Room lifecycle: Ephemeral and Persistent rooms + "Drop a Line"** · Depends on: P0.3, P1.4
  - [ ] Implement `web/src/lib/server/room/` (`room.ts`, `runner.ts`, `store.ts`, `rooms.ts`) supporting three room modes (`walkie_talkie`, `call`, `meeting`) and two persistence modes: **Ephemeral** (in-memory only, zero DB rows, destroyed on empty) and **Persistent** (PostgreSQL-backed, restored cleanly across `hollerkey-web` restarts, auto-expiring after `Q-9`'s 30 days of inactivity).
  - [ ] Implement 1-tap **"Drop a Line"** (`POST /api/rooms/quick`): creates an ephemeral 2-person direct call room with a single-use invite link and standby ringing state until the peer joins.
  - [ ] Wire `RoomRunner` listener → `httpVoiceLink` so every membership, mute-block, kick, or speaking-suspension change pushes signed `/members` to `hollerkey-voice`.

- [ ] **P2.2 · Anonymous invite and discovery suite** · Depends on: P2.1
  - [ ] Implement invite creation, lookup, admission, rotation, and revocation (`web/src/lib/server/api/invites.ts`):
    - **Direct Invite Link** (`/r/<code>`, 96-bit base64url token, constant-time lookup, `noindex` + generic leak-free OG metadata).
    - **Short Spoken Channel Code** (`XXXX-XXXX` from an unambiguous Crockford/radio alphabet without `0/O/1/I/L`, heavily rate-limited per guest & IP/64).
    - **Link policies:** permanent (for persistent channels), time-expiring (15 min / 1 h / 24 h), one-time (consumed on first join), and max-uses.
    - **Host link rotation/revocation:** invalidates old link immediately without disconnecting current room members.
  - [ ] Add client-side deterministic **QR Code SVG generator** (zero external calls, zero network leaks, encodes full URL including `#k=` fragment when active) and **QR scanner module** (web camera `BarcodeDetector` / pure-JS decoder fallback, requesting camera permission only while scanner modal is open).

- [ ] **P2.3 · Walkie-Talkie floor control and synthesized radio earcons** · Depends on: P2.1
  - [ ] Implement server-authoritative **Floor Control** (`web/src/lib/server/room/floor.ts`) for Walkie-Talkie rooms (toggleable between **Single-Speaker Floor Control** and **Open PTT**):
    - `/ws` messages: `floor.claim`, `floor.release`, `floor.break_in` (host/priority option); broadcasts `floor.state` (`holder`, `since`, `maxMs`).
    - Hard server-enforced transmission timer (configurable 15 s / 30 s / 60 s / 120 s, default 60 s) and automatic release on socket disconnect, pong timeout, or leave so a channel never sticks locked.
    - Client gates outbound producer resume on granted floor when Floor Control is active (zero audio leaks during busy state).
  - [ ] Build `web/src/lib/voice/earcons.ts`: pure Web Audio API local synthesizer for crisp, toggleable radio cues (mic key-down click, classic Roger Beep on key-up, channel-busy double beep, member join/leave tones, Raise Hand chime, knock alert) — zero audio files over the network, zero latency.

- [ ] **P2.4 · Group meeting and host moderation controls** · Depends on: P2.1, P2.3
  - [ ] Implement **Raise Hand** (`hand.raise`, `hand.lower`, ordered FIFO speaker queue visible to all members, host `hand.dismiss`).
  - [ ] Implement **Host Controls** (optional host role created with room via signed host token, transferable to another member):
    - **Room Lock** (blocks all new joins cleanly with `room_locked`).
    - **Knock / Waiting Lobby** (anonymous joiners wait in a pre-MLS lobby; host sees callsign only and clicks Admit or Decline; declined guests never enter the MLS group or receive voice tokens).
    - **Mute All / Request Unmute** (polite mute directive and unmute prompt — client NEVER auto-unmutes a user's microphone without their own gesture).
    - **Mid-call Mode Switch** (toggle Walkie-Talkie ↔ Full-Duplex Call ↔ Meeting live without dropping MLS).
    - **Kick / Ban from Room** (evicts `/ws`, pushes `/members` removal, triggers immediate MLS `Remove` + epoch rotation so the kicked peer cannot decrypt a single subsequent frame, blocks rejoin for room lifetime).

- [ ] **P2.5 · Safety controls, burn identity, and device-local Saved Channel Presets** · Depends on: P2.1, P0.3
  - [ ] Port local per-person **Mute** and **Block** (`guest_relations`): blocking stops audio both ways at the SFU consumer layer without evicting anyone from the room.
  - [ ] Port multi-network voice abuse reporting (`POST /api/reports`): 3 distinct reporters across 3 distinct rooms from 3 distinct IPv4 / IPv6 `/64` networks within 24 h trigger a 24 h speaking suspension (`voice_suspensions`), enforced by `hollerkey-voice` refusing `produce` while allowing listening.
  - [ ] Build device-local **Saved Channel Presets** store (`CH 1`–`CH 8`, persisted only in `localStorage` on web / Keychain on iOS — never uploaded to the server) storing channel URL, optional `#k=` fragment, friendly label, and mode icon for instant radio-dial switching.

- [ ] **P2.6 · Control-plane contract, race, and restart tests** · Depends on: P2.2, P2.3, P2.4, P2.5
  - [ ] Write Vitest unit + PostgreSQL DB tests covering all room modes, floor-control contention/disconnect recovery, knock lobby before MLS admission, kick + MLS removal, invite expiry/one-time/revocation, burn identity, and ephemeral zero-row guarantee.
  - [ ] Add randomized concurrency test (`races.spec.ts`) hammering concurrent joins, floor claims, kicks, mode switches, and leaves; verify zero deadlocks or leaked rooms.
  - [ ] Verify PostgreSQL restart survival for persistent rooms and clean memory cleanup for ephemeral rooms in Playwright against a restartable test server.

---

## Phase 3 · Dedicated web frontend

**Goal:** Build an extraordinary, distraction-free, dark hardware-inspired web frontend for desktop and mobile browsers — making HollerKey effortless to use with one thumb in a browser or at a desk with a keyboard — and launch it live on `https://hollerkey.com`.

**Exit criteria**
- [ ] Every step `P3.1`–`P3.6` is ticked.
- [ ] Playwright passes across Chromium, Firefox, and WebKit (desktop & phone), `@axe-core/playwright` finds zero serious or critical issues, `pnpm visual` baseline is recorded, and `https://hollerkey.com` passes `pnpm e2e:live` including live E2EE voice.

- [ ] **P3.1 · Landing and Instant Channel Console (`/`)** · Depends on: P0.5, P2.2, P2.5
  - [ ] Zero-friction dark radio console home screen: immediate one-tap actions for **New Walkie-Talkie**, **Start Group Call**, **Start Group Meeting**, **Drop a Line (1-on-1)**, and **Join by Spoken Code / QR**.
  - [ ] Display editable anonymous callsign pill (with one-tap randomize & Burn Identity), device-local **Saved Channel Presets dial (`CH 1–CH 8`)**, and clear room-creation drawer (Ephemeral vs Persistent, Floor Control vs Open PTT, optional `#k=` Room Secret lock, Waiting Lobby toggle, Host Controls toggle).
  - [ ] Verify instant guest creation and room entry in <2 clicks with zero accounts or modals blocking the user.

- [ ] **P3.2 · Walkie-Talkie Screen (PTT-first console, `/r/[code]`)** · Depends on: P3.1, P1.5, P2.3
  - [ ] Precision hardware-inspired PTT interface fitting `100svh` on phones with zero scroll and zero layout shift under a finger:
    - Giant tactile **KEY / HOLD TO TALK** button supporting press-and-hold, swipe-up/slide-to-latch hands-free lock, and tap-to-toggle mode.
    - High-contrast **TX / RX / STANDBY / BUSY** status LEDs, active speaker callout banner, live audio VU meter / waveform ring (glow/color only, never shifting layout), remaining floor-timer ring when Floor Control is active, and quick **Deafen**, **Listen-Only**, **Earcons**, and **Switch Mode** controls.
    - Hardware keyboard **Space** and **`V`** hold-to-talk (with key-down/key-up handling, ignored while typing a callsign or spoken code).
    - Audio-only member strip showing callsigns, speaking rings, muted/deafened/listening badges, and per-person tap menu (volume, local mute, block, report).

- [ ] **P3.3 · Full-Duplex Group Call and Moderated Meeting Screen** · Depends on: P3.2, P2.4
  - [ ] Adaptive member grid/list for 2 to 50 participants (highlighting active speakers at top on large calls) with smooth speaking rings, network quality lamps (`good`/`fair`/`poor`), per-speaker 0–200% volume sliders, spatial stereo panner toggle, local mute/block, and instant **Mute / Deafen / Listen-Only / Raise Hand** footer bar.
  - [ ] **Meeting controls:** ordered Raise Hand queue drawer, **Host Controls** sheet (Room Lock, Knock-to-Join admission notifications with Admit/Decline, Mute All / Request Unmute, Floor-Control ↔ Open-Mic mode switch, Kick/Ban, Rotate Invite Link).
  - [ ] **Live Audio Telemetry drawer:** shows active SFrame cipher suite (`AES_128_GCM_SHA256_128`), MLS epoch, `#k=` PSK lock badge, Opus bitrate, RTT, jitter, packet loss, and UDP/TCP transport mode.

- [ ] **P3.4 · Invite, Verification, and Audio Settings Flows** · Depends on: P3.3
  - [ ] **Invite Sheet:** Copy Link (with/without `#k=` Room Secret toggle), large scannable on-device QR code, readable Short Spoken Code (`XXXX-XXXX`), generate One-Time / Expiring / Max-Use link, and Rotate Link button; native Web Share API button on mobile browsers.
  - [ ] **Safety Verification Sheet:** prominent 4-word BIP-39 Room Safety Code with "Read aloud to verify" guidance, live MLS member leaf list, `#k=` PSK status, and auto-opening **Stranger Warning** banner whenever an unverified leaf holds encryption.
  - [ ] **Settings (`/settings` and in-room drawer):** microphone & output speaker (`setSinkId`) selector with live local loopback mic check (VU meter), RNNoise toggle, VAD sensitivity slider, Opus bitrate selector (24/48/64/96 kbps), radio earcons volume/toggles, PTT latch/hold preference, spatial audio toggle, keyboard shortcuts, and **Burn Identity** confirmation.

- [ ] **P3.5 · Accessibility, Keyboard Control, PWA, and Public SSR Pages** · Depends on: P3.4
  - [ ] Full keyboard navigation (`Space`/`V` PTT, `M` mute, `D` deafen, `H` raise hand, `I` invite, `Escape` closes drawers and restores focus via `giveKeys`), WCAG 2.2 AA verified by `@axe-core/playwright` (`a11y.e2e.ts`), and visually hidden ARIA live regions announcing speaker/floor/join/leave/safety events (`spokenEvent`).
  - [ ] Installable Web App (`manifest.webmanifest`, icons from `pnpm art`, offline notice page) for Android and desktop users.
  - [ ] Server-rendered (`export const ssr = true`) public pages in `PUBLIC_PAGES` + `/sitemap.xml`: `/how-it-works`, `/security` (plain-English explanation of SFrame, MLS, `#k=` PSK, `/voice-files.json`, and zero-recording architecture), `/privacy` (held in sync with code by `policies.spec.ts`), `/terms`, `/self-host`, and `/support`, with OpenGraph social cards and strict CSP verified by `check-inline-code.js`.

- [ ] **P3.6 · Full web verification and live launch on `hollerkey.com`** · Depends on: P0.4, P1.6, P2.6, P3.5 · **Owner gate:** live launch deploy (unless standing approval granted in `Q-3`)
  - [ ] Run full local gate (`pnpm check`, `pnpm lint`, Vitest with DB, `pnpm build`, Playwright across Chromium/Firefox/WebKit desktop & phone, `pnpm voice:check`, `pnpm visual`).
  - [ ] Deploy to `https://hollerkey.com` via `deploy/update.sh`, verify `hollerkey-voice` on public media port `3479` (UDP & TCP), verify `voice-firewall.nft` and `SystemCallFilter=@system-service` under live UDP+TCP calls + worker SIGKILL, and pass `pnpm e2e:live` (including live E2EE voice and keyless verification).

---

## Phase 4 · Native iPhone and iPad app — foundation and cross-play

**Goal:** Ship a beautiful, native Swift 6 / SwiftUI iPhone and iPad app (`HollerKey` + `HollerKeyKit`) that shares every room, invite, and E2EE voice channel with web users, supports custom self-hosted servers, and reaches TestFlight quickly using the proven `Voice.bundle` bridge (before Phase 5 replaces the bridge with the native background-audio engine).

**Exit criteria**
- [ ] Every step `P4.1`–`P4.7` is ticked.
- [ ] A person in the iPhone/iPad app, one in desktop Chromium/Firefox, and one in mobile Safari share a Walkie-Talkie channel and a Group Meeting on `hollerkey.com`, match 4-word safety codes, and pass keyless SFU tap verification.
- [ ] CI's `ios` job passes (`HollerKeyKit` tests, XCUITest on Simulator, Swift/TypeScript protocol and display parity checks).

- [ ] **P4.1 · Xcode project, `HollerKeyKit`, protocol & art generation, and CI `ios` job** · Depends on: P0.5, P3.1
  - [ ] Create `ios/HollerKey.xcodeproj` (iOS 26.0+, `TARGETED_DEVICE_FAMILY = "1,2"`, folder-synchronized groups, `SWIFT_VERSION = 6.0`, `SWIFT_DEFAULT_ACTOR_ISOLATION = MainActor`, `SWIFT_TREAT_WARNINGS_AS_ERRORS = YES`, no hardcoded team) with `HollerKey` and `HollerKeyUITests` targets, plus `ios/HollerKeyKit/Package.swift` (`swift-tools-version: 6.2`, iOS 26 + macOS 26 for fast `swift test`, zero third-party deps).
  - [ ] Port `web/scripts/protocol-swift.ts` (`pnpm protocol:swift`) generating `ProtocolV1.swift` and `VoiceSignalling.swift` with open string unions and `unknown` cases; port `pnpm art` Swift generator (`Tokens.swift`, `ArtLibrary.swift`, `Assets.xcassets`) and `pnpm ios:fixtures` (`protocol.json`, `display.json`, `art.json`, `session.json`).
  - [ ] Add `ios/test.sh` and CI's macOS `ios` job (with Homebrew PostgreSQL 18 for restart tests); write `docs/ios.md`.

- [ ] **P4.2 · Multi-server `APIClient`, Keychain sessions, `RoomConnection`, Universal Links, and QR scanner** · Depends on: P4.1, P2.2
  - [ ] Implement `APIClient` (ephemeral `URLSession`, `HollerKey-Client: ios/<build>`, per-server Keychain `hk_session`, automatic 401 guest re-creation, never retrying 429) supporting `https://hollerkey.com` by default plus user-added `https://` self-hosted servers (`Q-7`, confirmation prompt before joining an unfamiliar server; plain HTTP loopback strictly `#if DEBUG`).
  - [ ] Implement `RoomConnection` (`URLSessionWebSocketTask`, `NWPathMonitor`, clean queue drain before close, automatic rejoin) matching the web client's socket state machine with parity fixture tests.
  - [ ] Wire Universal Links (`applinks:hollerkey.com` in `HollerKey.entitlements`, `.onOpenURL` parsing `/r/<code>` AND `#k=<secret>`), native `AVCaptureSession` / `DataScannerViewController` QR code scanner, and `InviteCard` floating overlay when opening an invite while already in a room.

- [ ] **P4.3 · Native SwiftUI screens, Core Haptics, and synthesized radio earcons** · Depends on: P4.2, P3.4
  - [ ] Build native SwiftUI views using generated `Look` tokens and iOS 26 Liquid Glass where appropriate:
    - Home Console (New Walkie-Talkie / Call / Meeting / Drop a Line, Spoken Code entry, QR Scanner button, Saved Channel Presets dial, Server selector, Callsign & Burn Identity).
    - Walkie-Talkie Screen (giant tactile PTT key with press-and-hold + slide-to-latch, distinct `CHHapticEngine` Core Haptics on key-down, key-up, busy-reject, and incoming RX-start, TX/RX/BUSY lamps, VU meter, member strip).
    - Group Call & Meeting Screen (roster with speaking rings, per-speaker 0–200% sliders, spatial toggle, Raise Hand queue, Host Controls sheet, telemetry drawer).
    - Invite Sheet (Share Sheet, AirDrop, Copy Link, native CoreImage QR code, Spoken Code, One-Time/Expiring generator, `#k=` secret lock), Safety Code Sheet (4 BIP-39 words, stranger alert), and Audio/Server Settings.
  - [ ] Implement off-main-thread synthesized radio earcons (`RadioSounds.swift` using `AVAudioEngine` / PCM buffers, never blocking frame rendering on launch).

- [ ] **P4.4 · Port `Voice.bundle` bridge and cross-play verification (`ios/voice-crossplay.sh`)** · Depends on: P4.3, P1.6
  - [ ] Port `web/voice/app/` (`bridge.svelte.ts`, `vite.config.ts` → `ios/HollerKey/Voice.bundle`, `hollerkey-voice://app/`) and `ios/HollerKey/VoicePage.swift` + `HollerKeyKit/Voice/AppVoice.swift` (lazy 1×1 `WKWebView`, strict CSP, `AVAudioSession` `.playAndRecord` / `.voiceChat` / `.defaultToSpeaker` / `.allowBluetoothHFP`, clean leave on background & call interruption with one-tap rejoin banner until Phase 5 lands).
  - [ ] Port `ios/voice-crossplay.sh` testing all modes between iOS Simulator and Chromium/Firefox/WebKit through the keyless SFU tap listener: `call`, `ptt` (floor control + earcons), `psk` (`#k=` zero-knowledge verification), `unreachable` (`4504`), `controls` (worker SIGKILL + mute/deafen/volume/listen-only), `network` (relay outage + ICE restart), and `full` (`4503`).

- [ ] **P4.5 · iPad, Landscape, Split View, and Hardware Keyboard PTT** · Depends on: P4.4
  - [ ] Adaptive size-class layouts for sideways iPhone, iPad portrait/landscape, Split View, and Stage Manager (side-by-side PTT/controls column + member stage, driven strictly by geometry, never device ID). Verify with `LayoutUITests` and `xcrun simctl io screenshot`.
  - [ ] Implement real hardware-keyboard **hold-to-talk** (`Space` and `V` using `UIResponder` `pressesBegan`/`pressesEnded`, overcoming SwiftUI `.keyboardShortcut`'s lack of key-up) alongside `M` (mute), `D` (deafen), and `H` (raise hand).

- [ ] **P4.6 · Build compatibility, session recordings, accessibility, and frame timing** · Depends on: P4.5
  - [ ] Add `AppBuild.number`, `OLDEST_APP_BUILD` in `/api/config`, and `app-sessions/build-<n>.json` replay tests (`app-sessions.spec.ts`) so future server deploys never break older installed app builds.
  - [ ] Verify VoiceOver labels, hit targets, Reduce Motion compliance, and startup frame timing (zero >16 ms main-thread audio stalls on entering a room).

- [ ] **P4.7 · First TestFlight build and real-device cellular check** · Depends on: P4.6, P3.6 · **Owner gate:** real iPhone/iPad cellular check (and TestFlight upload unless standing approval granted in `Q-3`)
  - [ ] Port `ios/release.sh` with manual signing (`CODE_SIGN_STYLE=Manual`, zero `-allowProvisioningUpdates`, `.ipa` verification checks, `xcrun altool` upload with API key).
  - [ ] Upload Build 1 to TestFlight; verify on the owner's real iPhone on cellular + a desktop browser on Wi-Fi: Walkie-Talkie PTT, Full-Duplex Call, `#k=` PSK invite link from Messages (Universal Link), QR scan, matching 4-word safety code, AirPods/Bluetooth HFP routing, UDP vs TCP `3479` transport, and IPv6/NAT64 connectivity.

---

## Phase 5 · Native iOS/iPadOS audio engine — background, Lock Screen, and hardware PTT

**Goal:** Elevate HollerKey on iPhone and iPad from a great foreground app into the ultimate mobile walkie-talkie and calling device — running end-to-end encrypted WebRTC + SFrame + `mls-rs` completely natively so conversations stay live with the screen locked, in the background, over Bluetooth headsets, through CallKit, and via the iPhone Action Button.

**Exit criteria**
- [ ] Every step `P5.1`–`P5.6` is ticked.
- [ ] Native iOS audio matches or beats `Voice.bundle` on measured mouth-to-ear latency, CPU, and packet-loss concealment, passes every `ios/voice-crossplay.sh` mode (including keyless tap proof), and keeps voice alive when the screen locks or apps switch.
- [ ] `Voice.bundle` and `web/voice/app/` are retired and removed cleanly.

- [ ] **P5.1 · Rust `mls-rs` XCFramework (`ios/mls/`) with External PSK and `ts-mls` interop** · Depends on: P1.3, P4.1
  - [ ] Port `ios/mls/` (`Cargo.toml` pinned `mls-rs = "=0.58.0"`, `mls-rs-crypto-rustcrypto = "=0.24.0"`, `rust-toolchain.toml = "1.99.1"`, `src/lib.rs`, `src/ffi.rs`, `src/bin/peer.rs`, `build-apple.sh`, `swift/` `HollerKeyMLS`) from `rivermind-poker`.
  - [ ] Generalize credentials to `<member>:<publicRef>` and `"hollerkey-voice"`, and implement RFC 9420 External PSK (`#k=` Room Secret) matching `web/src/lib/voice/psk.ts` byte-for-byte.
  - [ ] Port `pnpm voice:mls` (`web/scripts/mls-native.ts`) and run 20,000+ mixed `ts-mls` + `mls-rs` group steps (with joins, leaves, races, and `#k=` PSK rooms), verifying identical epoch, ratchet tree, pending removals, `epoch_authenticator`, 4-word safety code, and SFrame base key at every step. Add `pnpm voice:mls` + `ios/mls/build-apple.sh` + `HollerKeyMLS` `swift test` to CI.

- [ ] **P5.2 · Complete Native Swift SFrame (`0x0004`) Engine (`HollerKeyKit/Voice/SFrame.swift`)** · Depends on: P1.1, P5.1
  - [ ] Port `SFrame.swift` from `rivermind-poker` and build out the complete `SFrameKeyStore`: `LAYOUT = { epochBits: 4, senderBits: 8 }` (256 leaves), HKDF-SHA256 per-KID key/salt derivation, strictly monotonic send counters claimed atomically, 128-counter anti-replay window updated post-auth, sender-leaf binding (`wrong-sender`), 250 ms key-wait buffer, 2,000 ms epoch grace, `hold(true)` stranger guard, and refusal counters — with zero unencrypted fallback.
  - [ ] Verify all 289 RFC 9605 Appendix C.1 header vectors + C.3 `0x0004` frame vector plus cross-language ciphertext interop fixtures generated from TypeScript `sframe.ts` in `swift test`.

- [ ] **P5.3 · Native WebRTC + `libmediasoupclient` bridge on iOS/iPadOS** · Depends on: P5.2
  - [ ] Integrate pinned official WebRTC XCFramework + `libmediasoupclient` (with licenses recorded in `licenses/`), speaking HollerKey voice signalling v1 directly over Swift `URLSessionWebSocketTask`.
  - [ ] Wire WebRTC's `FrameEncryptorInterface` / `FrameDecryptorInterface` directly to `SFrameKeyStore` so no plaintext Opus frame can ever leave or enter the media pipeline; refuse to create any producer/consumer without an attached SFrame transform.
  - [ ] Configure native Apple Voice Processing (`kAudioUnitSubType_VoiceProcessingIO` hardware AEC/NS/AGC), optional native RNNoise toggle, per-speaker gain (0–200%), stereo spatial panning, local post-decryption speaking-energy metering, selectable Opus bitrates (24/48/64/96 kbps), and ICE restart / worker-crash recovery matching `room.ts`.

- [ ] **P5.4 · Background audio, Lock Screen continuity, and CallKit** · Depends on: P5.3
  - [ ] Enable `UIBackgroundModes: ["audio"]` in Release `Info.plist` and keep `RoomConnection` + native WebRTC alive while backgrounded or screen-locked (with the system orange mic indicator visible when transmitting/open-mic, and low-power standby when unkeyed in Walkie-Talkie mode).
  - [ ] Integrate **CallKit** (`CXProvider` / `CXCallController`) for Full-Duplex Calls and Group Meetings so calls appear on the Lock Screen, survive app switching, handle Bluetooth/AirPods mute & end gestures, and yield cleanly to incoming cellular/FaceTime calls with automatic resume or clean rejoin.
  - [ ] Handle `AVAudioSession.routeChangeNotification` cleanly across speakerphone, earpiece, AirPods/Bluetooth HFP, wired headsets, and CarPlay audio output.

- [ ] **P5.5 · Hardware Walkie-Talkie ergonomics (Action Button & Live Activity)** · Depends on: P5.4
  - [ ] Add **App Intents** so users can bind the iPhone **Action Button** (or Siri Shortcuts) to toggle Walkie-Talkie transmission, latch/unlatch PTT, mute/deafen, or jump directly into a Saved Channel Preset (`CH 1–CH 8`).
  - [ ] Add a **Lock Screen / Dynamic Island Live Activity** (`ActivityKit`) showing active channel badge, E2EE lock state, TX/RX/STANDBY indicator, and active speaker callsign — zero text messages, interactive mute/key controls where supported.

- [ ] **P5.6 · Native vs `Voice.bundle` benchmark, cutover, and cleanup** · Depends on: P5.5 · **Owner gate:** real-device verification on owner's iPhone & iPad
  - [ ] Measure native engine vs `Voice.bundle` on mouth-to-ear latency, CPU %, battery drain, packet-loss concealment, Wi-Fi ↔ 5G cellular handoff, and screen-locked background continuity; record full comparison table in `docs/voice.md`.
  - [ ] Run every mode of `ios/voice-crossplay.sh` (`call`, `ptt`, `psk`, `unreachable`, `controls`, `network`, `full`) against Chromium, Firefox, and WebKit through the keyless SFU tap listener and verify 100% pass.
  - [ ] Once native matches or beats `Voice.bundle` on every metric, cut over cleanly and remove `web/voice/app/`, `VoicePage.swift`, `Voice.bundle`, `pnpm voice:bundle`, and `hollerkey-voice://app` from `VOICE_ORIGINS`.

---

## Phase 6 · Self-hosting package, operations, and hardening

**Goal:** Make HollerKey effortless for anyone to self-host, harden `hollerkey.com` for production load, verify real-world mobile networks, and complete a full security & cryptographic audit.

**Exit criteria**
- [ ] Every step `P6.1`–`P6.6` is ticked.
- [ ] Turnkey self-hosting verified from scratch; backups verified by restore; load test, cellular/NAT64 checks, security audit, and real-user playtest all recorded.

- [ ] **P6.1 · Turnkey self-hosting kit (`deploy/docker/` and `docs/self-hosting.md`)** · Depends on: P3.6
  - [ ] Build multi-stage `deploy/docker/Dockerfile` (web + standalone voice images), `deploy/docker/compose.yaml` (web, voice with UDP+TCP media port, PostgreSQL 18, Caddy automatic TLS), `.env.example`, and `deploy/docker/Caddyfile.example`.
  - [ ] Write `docs/self-hosting.md` covering both Docker Compose (5-minute VPS setup) and bare-metal Linux systemd + Caddy + `nftables`, firewall ports, dynamic DNS, backup/restore, and connecting the iOS app to a custom self-hosted domain.
  - [ ] Perform a clean end-to-end bring-up from scratch in a fresh container/VM and verify a browser-to-browser and iOS-to-browser E2EE call against the self-hosted instance.

- [ ] **P6.2 · Observability and verified backups** · Depends on: P0.4, P3.6
  - [ ] Monitor `https://hollerkey.com` and `/healthz` (web + voice) with the owner's status service or host alert check. Expose privacy-preserving aggregate counts (active rooms, participants, connection failures — never room IDs, never who spoke, never IPs) via a host CLI command.
  - [ ] Integrate nightly PostgreSQL backups with `ubuntu-vm`'s backup setup and perform + document a full restore onto a scratch database.

- [ ] **P6.3 · Real-world mobile networks, NAT64, Android Chrome, and `Q-4` decision** · Depends on: P5.6 · **Needs owner:** real iPhone/iPad on cellular (and Android phone if available)
  - [ ] Test live `hollerkey.com` across home Wi-Fi, 5G/LTE cellular, macOS Internet Sharing NAT64 (IPv6-only, matching App Review), and Android Chrome (installed PWA + browser).
  - [ ] Record UDP vs TCP `3479` connection rates, Wi-Fi ↔ cellular handoff time, background lock-screen stability, and whether strict firewalls warrant adding TURN-over-TLS on TCP 443 (`Q-4`).

- [ ] **P6.4 · Multi-worker load test and zero-disruption deploy check** · Depends on: P3.6, P6.2
  - [ ] Run a scripted load test on `ubuntu-vm` (100+ simulated participants across 20+ rooms — mix of Walkie-Talkie channels and 16-person meetings) measuring p95 `/ws` floor/control round-trips (<150 ms), multi-worker CPU/RAM, and uplink bandwidth; record exact breaking points and set live `VOICE_WORKERS`, `VOICE_MAX_ROOMS`, and `VOICE_MAX_PEOPLE`.
  - [ ] Run a live `deploy/update.sh` during an active voice conversation and verify zero audio interruption when `build/voice/` is unchanged, and clean <3 s auto-rejoin when `build/voice/` changes.

- [ ] **P6.5 · Security and cryptography review** · Depends on: P5.6, P6.1
  - [ ] Run `pnpm audit` and `cargo audit`; review all HTTP headers, CSP, `Permissions-Policy`, cookie flags, `nftables` TCP limits, Caddy/app/voice rate limits, and systemd sandbox scores (`systemd-analyze security`).
  - [ ] Re-verify: (1) keyless SFU tap sees only sealed noise and no `ssrc-audio-level`; (2) `#k=` Room Secret never leaves client and blocks server-injected peers; (3) unverified MLS leaf triggers stranger-hold immediately; (4) ephemeral rooms leave zero PostgreSQL rows; (5) kicked/banned peer receives zero decryptable frames after epoch rotation; (6) `/privacy` and App Store privacy answers match code (`policies.spec.ts`). Fix or document every finding.

- [ ] **P6.6 · First-time playtest** · Depends on: P5.6, P6.3 · **Needs owner:** one or two friends
  - [ ] Real users new to HollerKey test on iPhone, iPad, desktop, and mobile web: creating a Walkie-Talkie channel, joining by link / spoken code / QR, using PTT floor control and Roger Beeps, switching to a full-duplex group call, locking their iPhone mid-call, raising a hand in a meeting, and verifying the 4-word safety code aloud. Record where anyone hesitates and fix reproducible blockers.

---

## Phase 7 · App Store and 1.0 release

**Goal:** Polish documentation, App Store presentation, and licensing, then ship HollerKey 1.0 on the web (`hollerkey.com`), Docker/Linux self-hosting, and the Apple App Store.

**Exit criteria**
- [ ] Every item in the [1.0 release checklist](#10-release-checklist) is ticked.

- [ ] **P7.1 · App Store assets, screenshots, privacy labels, and compliance** · Depends on: P5.6, P6.5
  - [ ] Build `ios/screenshots.sh` capturing crisp iPhone and iPad App Store screenshots (Walkie-Talkie PTT console, Group Call with speaking rings, Safety Code verification, QR/Invite sheet, iPad Split View).
  - [ ] Complete App Store Connect metadata, App Privacy answers ("Data Not Linked to You" / zero tracking, held to `docs/ios.md` and `/privacy`), support URL (`Q-8`), encryption compliance (`ITSAppUsesNonExemptEncryption`, territory list per `Q-3`), and TestFlight release candidate build.

- [ ] **P7.2 · Documentation, licenses, and release polish** · Depends on: P6.1, P6.5, P7.1
  - [ ] Audit `README.md`, `AGENTS.md`, `CONTRIBUTING.md`, `docs/*.md`, and write `CHANGELOG.md`. Set version `1.0.0` in `web/package.json` and `HollerKey.xcodeproj`.
  - [ ] Audit `licenses/` against every shipped npm package, Rust crate, Swift/C++ framework (WebRTC, `libmediasoupclient`), art asset, and wordlist, including `App-Store-permission.txt` and `rivermind-poker` lineage credits.

- [ ] **P7.3 · 1.0 release** · Depends on: P6.6, P7.2 · **Owner gate:** `v1.0.0` tag, release notes, and App Store release
  - [ ] Verify every item in the 1.0 release checklist and a green CI run on `main`.
  - [ ] With owner approval, tag `v1.0.0`, push to GitHub, publish release notes, verify live `https://hollerkey.com` (`smoke.sh` + `pnpm e2e:live`), and submit/release HollerKey 1.0 on the App Store.

---

## 1.0 release checklist

- [ ] Voice and audio only — zero text chat anywhere in web or iOS (D-1).
- [ ] End-to-end encrypted with SFrame (RFC 9605 `0x0004`) + MLS (RFC 9420 `0x0001`) + optional zero-knowledge `#k=` External PSK + 4-word BIP-39 safety code + automatic stranger hold + zero unencrypted fallback, proven by automated keyless SFU tap checks (D-2).
- [ ] Completely anonymous with zero accounts, customizable callsigns, one-tap Burn Identity, and zero third-party tracking (D-3).
- [ ] Walkie-Talkie (PTT hold/latch/toggle, floor control + open PTT, synthesized radio earcons & haptics), Direct/Group Calls (RNNoise, VAD, per-speaker volume, spatial audio, deafen, listen-only, bitrate presets), and Moderated Meetings (Raise Hand, lock, waiting lobby, mute-all, kick with MLS rotation) all work end-to-end (D-4).
- [ ] Direct invite links (`/r/<code>` + optional `#k=`), short spoken codes, on-device QR codes, one-time/expiring/revocable links, "Drop a Line" 1-on-1 calls, and device-local Saved Channel Presets all work across web and iOS (D-5).
- [ ] Ephemeral rooms leave zero DB rows; Persistent Channels survive restarts in PostgreSQL 18 (D-6).
- [ ] Works across current Chromium, Firefox, and Safari (WebKit) on desktop and phone, passes WCAG 2.2 AA (`@axe-core/playwright`), and installs as a PWA.
- [ ] Native iPhone and iPad app runs the native WebRTC + `libmediasoupclient` + Swift SFrame + Rust `mls-rs` engine with background/lock-screen audio, CallKit, Action Button PTT, Universal Links, and custom self-hosted server support, released on the App Store (D-11, D-12).
- [ ] Turnkey Docker Compose and Linux self-hosting package verified from scratch (`docs/self-hosting.md`).
- [ ] `hollerkey.com` is live on `ubuntu-vm` with monitoring, verified PostgreSQL backup restore, load-test results, cellular/NAT64 verification, security audit, and first-time playtest on record.
- [ ] CI passes completely. `v1.0.0` tagged and released with owner approval.

---

## Phase 8 · After 1.0 (not gating)

Ideas that make HollerKey even stronger after 1.0 ships, without delaying the 1.0 release:

- [ ] **P8.1 · Dual-Watch / Multi-Channel Scan** · Depends on: P7.3
  - Monitor 2–4 Saved Channel Presets simultaneously (like a dual-watch handheld transceiver) with a designated Priority Channel that breaks in over secondary channels, plus instant transmit-target switching.
- [ ] **P8.2 · Apple Watch Companion PTT** · Depends on: P7.3
  - Standalone/companion watchOS walkie-talkie wrist key for Saved Channel Presets with Digital Crown channel selection and haptic incoming-transmission tap.
- [ ] **P8.3 · CarPlay Hands-Free Walkie-Talkie** · Depends on: P7.3
  - CarPlay Audio / Communication interface for safe eyes-free channel selection and steering-wheel / screen PTT while driving (e.g., road-trip convoys and field crews).
- [ ] **P8.4 · Apple `PushToTalk` Framework (`PTChannelManager`) + Optional Self-Hosted APNs Relay** · Depends on: P7.3 · Per `Q-6`
  - Optional system lock-screen PTT banner that wakes even a force-terminated iOS app via a self-hosted, zero-payload-metadata APNs wakeup relay (strictly opt-in for self-hosters who configure Apple push keys).
- [ ] **P8.5 · Native Android App** · Depends on: P7.3
  - Kotlin + Jetpack Compose app sharing the Rust `mls-rs` crate (via JNI/UniFFI), native WebRTC/mediasoup, Android foreground service background audio, hardware volume-button PTT, and custom self-hosted server support.
- [ ] **P8.6 · macOS Menu-Bar Walkie-Talkie & Global Hotkey** · Depends on: P7.3
  - Lightweight SwiftUI menu-bar companion sharing `HollerKeyKit` + `HollerKeyMLS` with a system-wide Push-to-Talk hotkey for teams working across apps.
- [ ] **P8.7 · Dedicated Hardware PTT Buttons (Bluetooth HID / BLE / USB)** · Depends on: P7.3
  - Support off-the-shelf Bluetooth LE PTT fobs, wired headset media buttons, and USB foot-pedals/hand-mics for hands-free field and desk operation.
- [ ] **P8.8 · Light Theme** · Depends on: P7.3 · Per `Q-10`
  - High-contrast daylight/outdoor theme (matching high-visibility field radio displays in direct sunlight) across web and iOS.
- [ ] **P8.9 · TURN-over-TLS (TCP 443) & Multi-Region SFU Relay Mesh** · Depends on: P7.3 · Per `Q-4`
  - Optional coturn/TURN-over-443 integration for ultra-restrictive firewalls and optional multi-region mediasoup relays for global low-latency group meetings while keeping end-to-end SFrame+MLS unbroken.

---

## Handoff log

Newest first. Keep three entries here and move older ones to `docs/build-history.md` at its marker line. Each entry gives the date, step IDs, what changed, checks run, and the next concrete action.

**2026-11-30 · The repository scaffold and the database (`P0.1` built, `P0.2` done).** The owner asked for the build to start. **Built** (`d453c02`, `P0.1`): `web/` on the pinned toolchain, ported from `rivermind-poker` and renamed throughout: `vite.config.ts` with the hash CSP, `vite.server.config.ts`, the inline-code check, ESLint, Prettier, `playwright.config.ts`, a small Node server (`server/app.ts`: pages, the site's headers, `/healthz`, `/ws` closing with 1013 until `P0.3`), a Phase 0 shell page, and the Playwright harness (`e2e/server.ts`, `fixtures.ts`, `site.e2e.ts`, one server per worker from port 8900). Also `LICENSE`, `licenses/` (the App Store permission as a draft for the owner to confirm before `P4.7`), `.gitignore`, `CONTRIBUTING.md`, `docs/roadmap.md`, `docs/build-history.md` and `.github/workflows/test.yml` (the `web` job; the `ios` job comes with `P4.1`). **Built** (`dd91b19`, `P0.2`): `db/schema.ts`, `pool.ts`, `migrate.ts`, `time.ts`, the per-worker test databases, `drizzle/0000_initial.sql` and `scripts/db-migrate.ts`, bundled as `build/migrate.js`. **Plan changes:** `build/migrate.js` moved from `P0.1`'s criterion to `P0.2`'s, since it bundles the migrator `P0.2` writes; `P0.1` ports `playwright.config.ts` alone, and the live, visual and voice-check configs arrive with the tests they run (`P0.4`, `P0.5`, `P1.6`), so no config sits untested. **Decided:** callsigns are not unique in the database; `guest_relations` has only the three listed columns; `voice_reports` gained an identity key and one report per reporter, target and room; the migrator reads `DB_OWNER_ROLE` alone. **Added** (D-14): the npm packages pinned in `web/package.json`, all named in `AGENTS.md` section 14 or dev tooling at RiverMind's versions; nothing new ships to a browser yet, so `licenses/` holds only the carried-over notices. A local `hollerkey_test` database was created on this Mac's PostgreSQL 18. **Checks:** the full local gate passed at `dd91b19` (load average about 5.5): `pnpm check`, `pnpm lint`, `pnpm test` with the database (26 tests), `pnpm build`, Playwright in `chromium` and `chromium-phone`; all six projects passed at `d453c02`. **Not done:** nothing is pushed, so CI has not run and `P0.1` is not ticked. **Next:** with the owner's approval, push `main`, read the CI run, fix forward if it fails, then tick `P0.1`; then **P0.3**.

**2026-11-30 · Initial clone and foundation docs (`README.md`, `AGENTS.md`, `BUILD.md`).** Cloned `https://github.com/dunamismax/hollerkey.git` (empty repo) into `/Users/sawyer/github/hollerkey` and audited `/Users/sawyer/github/rivermind-poker` (its `README.md`, `AGENTS.md`, `BUILD.md`, `docs/voice.md`, `docs/ios.md`, `docs/roadmap.md`, `web/` voice/signalling/API/DB stack, `ios/` SwiftUI/`Voice.bundle`/`mls-rs` Rust crate, and `deploy/` systemd/Caddy/nftables/PostgreSQL scripts). Authored HollerKey's complete `README.md`, `AGENTS.md`, and `BUILD.md` covering Phases 0–7 (plus Phase 8 post-1.0), preserving every hard-won RiverMind voice/crypto/testing/deploy invariant while generalizing to an anonymous, voice-only, self-hosted walkie-talkie, calling, and group meeting platform for `hollerkey.com` (and any self-hosted server). Highlighted key infrastructure items to confirm with the owner (`Q-1` port `3479` forwarding so `rivermind-poker-voice`'s `3478` stays untouched, `Q-2` loopback ports `4324`/`4325`, and `Q-3` App Store identity & standing deploy approvals). **Checks:** verified `/Users/sawyer/github/hollerkey` clone and cross-checked all versions, protocols, paths, decisions (`D-1`–`D-16`), open questions (`Q-1`–`Q-10`), and step dependencies (`P0.1`–`P8.9`) across all three docs. **Next:** owner review of `Q-1`–`Q-3` (optional — `P0.1`–`P0.3` and `P0.5` need none of them), commit the initial docs, and start **P0.1** (repository scaffold, licenses, and CI).
