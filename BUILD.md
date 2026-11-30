# HollerKey build tracker

What is left to do before and after 1.0, and where it stands. Start with **Now**, then read [AGENTS.md](AGENTS.md) for how to work. The [phase overview](#phase-overview) gives the order, and every open step has its acceptance criteria.

**Finished work is not kept here.** Once a step or phase is done and recorded, it moves word for word to `docs/build-history.md`, with older handoffs. Agents do not read that file: what still applies stays here, in [AGENTS.md](AGENTS.md), and in `docs/` (see [How to keep this file](#how-to-keep-this-file)).

**Jump to:** [Now](#now) · [The 1.0 product](#the-10-product) · [How to keep this file](#how-to-keep-this-file) · [Settled decisions](#settled-decisions) · [Open questions](#open-questions) · [Phase overview](#phase-overview) · [Phase 1](#phase-1--port-and-scale-the-e2ee-voice-stack) · [Phase 2](#phase-2--rooms-anonymous-invites-and-walkie-talkie--meeting-control-plane) · [Phase 3](#phase-3--dedicated-web-frontend) · [Phase 4](#phase-4--native-iphone-and-ipad-app--foundation-and-cross-play) · [Phase 5](#phase-5--native-iosipados-audio-engine--background-lock-screen-and-hardware-ptt) · [Phase 6](#phase-6--self-hosting-package-operations-and-hardening) · [Phase 7](#phase-7--app-store-and-10-release) · [Release checklist](#10-release-checklist) · [Phase 8](#phase-8--after-10-not-gating) · [Handoff log](#handoff-log)

## Now

| | |
| --- | --- |
| **Current phase** | [Phase 1 · Port and scale the E2EE voice stack](#phase-1--port-and-scale-the-e2ee-voice-stack). Phase 0 closed on 2026-11-30 (in `docs/build-history.md`). |
| **Next step** | **P1.3 · Zero-knowledge `#k=` Room Secret** or **P1.4 · the voice service** (both ready). `P1.0`, `P1.1` and `P1.2` are done; they move to `docs/build-history.md` once their `CI:` lines are green. |
| **In progress** | None. (`P1.0`'s last criterion, a text-only push's CI time, is measured on the tracker commit; see its `Remaining:` line.) |
| **Background run** | None. |
| **Blockers** | None. **Checks waiting for the owner:** none yet (list them here as steps reach them, D-17). Standing conditions inherited from this Mac and `ubuntu-vm`: (1) `pnpm install --frozen-lockfile` fetches mediasoup's worker binary from GitHub; (2) the iOS Simulator microphone emits silence on this Mac, so simulator voice tests inject a `#if DEBUG` tone; (3) `ssh root@ubuntu-vm` may pause at a Tailscale SSH browser check; (4) `sawyer` on `ubuntu-vm` has no passwordless `sudo`, so host work runs as `ssh root@ubuntu-vm`. |
| **Live site** | `https://hollerkey.com` serves the Phase 0 shell and `/style` from `hollerkey-web` at `75cc673` (deployed 2026-11-30); `smoke.sh` and `pnpm e2e:live` pass. `hollerkey-voice` is installed but not started until `P1.4`; `ufw` allows `3479` and the `inet hollerkey_voice` cap is loaded. Routine deploys are the coordinating session's (AGENTS.md section 4). |
| **`main`** | `P1.0` (`b463eb8`, CI green), `P1.1` (`9534bd1`) and `P1.2` (`6f71009`) are pushed; CI run 46474133892 was running at hand-off. **Waiting for the coordinator:** deploy `main` (nothing user-facing since `75cc673`). |
| **Last updated** | 2026-11-30 (`P1.0`, `P1.1`, `P1.2` done; build run 2) |

## The 1.0 product

HollerKey 1.0 is the best self-hosted, anonymous, end-to-end encrypted voice communication app on the internet — live at [hollerkey.com](https://hollerkey.com), turnkey to self-host anywhere, and shipping as a native iPhone and iPad app on the App Store alongside a full desktop and mobile web client.

There is **no text chat, no sign-up, no phone number, and no tracking**. Someone opens HollerKey, taps once to start a **Walkie-Talkie channel** (press-and-hold or latch PTT, optional half-duplex floor control, authentic synthesized radio clicks and Roger Beeps, haptics), a **Direct or Group Call** (full-duplex with RNNoise, per-speaker volume, spatial audio, deafen, listen-only), or a **Group Meeting** (Raise Hand speaker queue, room lock, knock-to-join waiting lobby, host moderation), and invites anyone via a link (`/r/<code>`, optionally zero-knowledge locked with `#k=<secret>`), a short spoken channel code, a QR code, or a one-time expiring link. Everyone verifies the 4-word safety code aloud if they want proof against any intermediary. Rooms are ephemeral by default (zero database rows, burn-on-empty) or persistent when a group wants a saved channel dial. On iPhone and iPad, HollerKey runs a native audio engine that stays connected with the screen locked, integrates with CallKit and Bluetooth headsets, and keys up from the Action Button — sharing every room seamlessly with people in any browser.

The [1.0 release checklist](#10-release-checklist) defines "done" precisely.

## How to keep this file

1. **Orient.** Read **Now**, then [AGENTS.md](AGENTS.md). Run `git status --short --branch`, `git log -5 --oneline` and `scripts/upstream-check.sh` ([docs/upstream.md](docs/upstream.md)). Preserve unrelated work in the tree.
2. **Choose.** The owner’s current request comes first. Otherwise take **Next step**, or the first unchecked step in the current phase whose dependencies are checked. Phase entry conditions apply to every step under that heading.
3. **Claim.** Put the step ID, a one-line goal, and today’s date under **In progress** in **Now**. Claim one step at a time. When it is done and recorded, claim the next ready step in the same session (D-17).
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
| D-13 | **License.** GPL-3.0-or-later (`LICENSE`) with the owner's section 7 App Store additional permission (`licenses/App-Store-permission.txt`, confirmed as written by the owner on 2026-11-30). App ships only owner code and permissively licensed libraries; every upstream notice from `rivermind-poker` and new dependencies is preserved in `licenses/`. |
| D-14 | **Technical decisions, downloads, and installs are pre-approved.** Agents download, install, and pin official toolchains, SDKs, crates, npm packages, Swift packages, and WebRTC/mediasoup binaries as needed, recording licenses in `licenses/` and summarizing additions in the handoff. |
| D-15 | **Owner gates and standing approvals.** These always need the owner's explicit approval, in the conversation at hand: tagging releases, publishing release notes, the public App Store release, changing settled decisions, deleting unfinished steps, lowering acceptance criteria, reordering phases, and anything touching money or real identity. The owner confirmed on 2026-11-30 that this list is complete. **Standing approvals (owner, 2026-11-30):** (1) push `main` to `origin` once the local gate passes; (2) deploy `main` to `hollerkey.com` with `deploy/update.sh` once the full local gate passes; CI need not have finished (`update.sh` runs the suites when it hasn't passed), and routine deploys are the coordinating session's, not a build run's, except for a step that can only be verified on the host (owner's request, 2026-11-30); (3) administer `ubuntu-vm` over SSH for HollerKey (database roles, systemd units, the Caddy site through `caddy-apply`, the `ufw` rule), under the host's web platform contract, recording every host change here; (4) upload builds to TestFlight with `ios/release.sh` once the full gate with `ios/test.sh` passes; (5) create HollerKey's App Store Connect app record, bundle ID, distribution certificate and provisioning profile through the App Store Connect API. Agents never type the owner's Apple password or a verification code, and never accept an Apple agreement for the owner. |
| D-16 | **Measure over assume.** Latency, packet-loss concealment, CPU/RAM capacity, and cryptographic isolation (keyless SFU tap proof + RFC 9605 + MLS WG vectors + 20,000-step `ts-mls`/`mls-rs` parity) are verified by automated suites and recorded measurements, never assumed. |
| D-17 | **Sessions keep going, and the owner's checks are batched (owner, 2026-11-30).** A session finishes a step (tests, commit, push, record), then claims the next ready step, and stops only at an owner gate (D-15), a real blocker, or when its context has grown long enough that a fresh session would work better. When a step needs the owner in person (a real-device check, a playtest), the agent finishes everything else in the step, lists the check under **Blockers** in **Now** as one short instruction the owner can follow, leaves that criterion unticked with a `Remaining:` line, and moves to other ready steps. Only work that truly depends on the check's result waits. The owner can test on an iPhone, AirPods or a Bluetooth headset, and an Android phone, and has no iPad: iPad work is verified in the Simulator. |

## Open questions

**None is open.** The owner answered all ten on 2026-11-30. They stay here because steps refer to them by ID. Treat each answer as settled, like a `D-n`: change one only with the owner's approval. Add a new row, with a default, when a new question comes up.

| ID | Question | Answer (owner, 2026-11-30) | Used by |
| --- | --- | --- | --- |
| Q-1 | **Public media port on the home network / `ubuntu-vm`:** `rivermind-poker-voice` already binds UDP and TCP `3478`. Which public port does `hollerkey-voice` bind? | **UDP + TCP `3479`**, with the `inet hollerkey_voice` nftables table capping TCP at 32 connections per IPv4 / IPv6 `/64`. The owner has **already forwarded** it from the router through the Windows host to `ubuntu-vm`. `P0.4` opens it in `ufw` on the VM. | P0.4, P1.4, P3.6 |
| Q-2 | **Loopback ports on `ubuntu-vm`:** `4320` is `rivermind-poker-web`, `4322` is `fieldcadence`, `4323` is `rivermind-poker-voice`. | `127.0.0.1:4324` (`hollerkey-web`) and `127.0.0.1:4325` (`hollerkey-voice`). Agents verify both are free with `ss -tlnp` during `P0.4`, and may provision the host themselves (D-15). | P0.4 |
| Q-3 | **App Store identity, territories, and standing deploy/publish approvals.** | Bundle ID `com.hollerkey.app`, display name `HollerKey`, the owner's individual developer account (team `D9QMP3LP8H`, so the app id is `D9QMP3LP8H.com.hollerkey.app`). **France is omitted** from the territories, so no French encryption declaration is filed. Standing approvals for deploys, TestFlight uploads and App Store Connect records are in D-15. The public App Store release still asks the owner. | P0.4, P4.1, P4.7, P7.1 |
| Q-4 | **TURN-over-TLS on TCP 443** for strict corporate/cellular firewalls that block both UDP and TCP `3479`? | **Only if testing shows the need.** Not in 1.0 unless real-network testing in `P6.3` shows frequent `4504` unreachable failures; otherwise it stays in Phase 8 (`P8.9`). | P6.3 |
| Q-5 | **Room participant ceiling & SFrame KID layout.** | **Up to 50 people in a room**: `LAYOUT = { epochBits: 4, senderBits: 8 }` (256 leaf indices in a 2-byte KID), up to **16 simultaneous active producers** plus a listen-only audience, on a multi-worker mediasoup pool sized on `ubuntu-vm` in `P1.6` / `P6.4`. | P1.1, P1.4, P2.1 |
| Q-6 | **Apple `PushToTalk` (`PTChannelManager`) framework vs zero-APNs `AVAudioSession` + `CallKit`.** | **No Apple push in 1.0.** `AVAudioSession` (`UIBackgroundModes: ["audio"]`) + `CallKit` + Live Activity + Action Button in Phase 5, so HollerKey stays wholly self-hosted. The `PushToTalk` framework with an optional self-hosted APNs relay stays in Phase 8 (`P8.4`). | P5.4, P5.5 |
| Q-7 | **Custom self-hosted server trust model in the iOS app.** | **Confirm first.** The app defaults to `https://hollerkey.com` and lets any `https://` server be added in Settings. Opening a link for a server it has not used shows a sheet naming the server's domain, and it connects or makes a session there only after the person agrees. | P4.2 |
| Q-8 | **Support and privacy contact channel** for `/privacy`, `/support`, and the App Store listing. | **The public issue trackers** on GitHub (`https://github.com/dunamismax/hollerkey/issues`) and Codeberg (`https://codeberg.org/dunamismax/hollerkey/issues`), with open reports reviewed within 7 days. No email address is published. | P3.5, P7.1 |
| Q-9 | **Persistent channel inactivity retention.** | **30 days** with no joins, shown clearly when a Persistent Channel is made; each join moves it on. Ephemeral rooms keep no rows. | P0.2, P2.1 |
| Q-10 | **Light theme alongside the dark hardware console?** | **Dark only for 1.0.** The light theme stays in Phase 8 (`P8.8`). | P0.5 |
| Q-11 | **How long does an anonymous identity last?** (asked after `P0.3` built it) | **180 days.** The session cookie lasts 180 days and renews on each visit; a guest not seen for 181 days is erased. Burn Identity erases one at once. | P0.3 |
| Q-12 | **Should `protocol-v1.ts` define every room message before Phase 2?** (asked after `P0.3`) | **No.** It holds only what the server answers; each Phase 2 step adds its messages with the code and tests that serve them. | P2.1–P2.5 |
| Q-13 | **What watches `hollerkey.com` and `/healthz`?** | **The same check that watches `rivermindpoker.com`** on `ubuntu-vm`, per the host's web platform contract. | P6.2 |

## Phase overview

- [x] **Phase 0 · Foundation, scaffold, and live infrastructure.** Repository bootstrap, PostgreSQL/Drizzle schema, anonymous guest & room server skeleton, `hollerkey.com` live hosting on `ubuntu-vm`, and the hardware-inspired visual kit.
- [ ] **Phase 1 · Port and scale the E2EE voice stack.** SFrame (RFC 9605), MLS (RFC 9420) + zero-knowledge `#k=` External PSK, 4-word BIP-39 safety code, multi-worker mediasoup SFU (`hollerkey-voice`), RNNoise & spatial playback pipeline, and full cryptographic/tap/measurement verification.
- [ ] **Phase 2 · Rooms, anonymous invites, and walkie-talkie / meeting control plane.** Ephemeral and persistent rooms, complete zero-account invite suite (links, spoken codes, QR, one-time/expiring, Drop a Line), walkie-talkie floor control & synthesized earcons, meeting moderation (Raise Hand, lock, waiting lobby, kick), safety controls, and concurrency/restart tests.
- [ ] **Phase 3 · Dedicated web frontend.** Best-in-class dark hardware console, thumb-safe Walkie-Talkie PTT screen, Full-Duplex Group Call & Meeting screen, invite/QR/safety verification flows, accessibility, keyboard control, PWA manifest, SSR public pages, and live web launch on `hollerkey.com`.
- [ ] **Phase 4 · Native iPhone and iPad app — foundation and cross-play.** Swift 6 + SwiftUI app (`HollerKey` + `HollerKeyKit`), custom self-hosted server support, Universal Links, QR scanner, Core Haptics, `Voice.bundle` cross-play, iPad/landscape/hardware keyboard support, and first TestFlight cellular check.
- [ ] **Phase 5 · Native iOS/iPadOS audio engine — background, Lock Screen, and hardware PTT.** Rust `mls-rs` XCFramework (with External PSK), full Swift SFrame `KeyStore`, native WebRTC + `libmediasoupclient`, `AVAudioSession` background audio, `CallKit`, Live Activity, Action Button App Intents, benchmark, and cutover retiring `Voice.bundle`.
- [ ] **Phase 6 · Self-hosting package, operations, and hardening.** Turnkey Docker/Compose self-hosting kit, observability and verified backups, real-device cellular/NAT64/Android verification, multi-worker load test, security & crypto audit, and first-time user playtest.
- [ ] **Phase 7 · App Store and 1.0 release.** App Store screenshots, privacy labels, final docs and license audit, `v1.0.0` release, and App Store publication.
- Phase 8 · After 1.0 (not gating). Dual-watch multi-channel scan, Apple Watch companion, CarPlay, Apple `PushToTalk` framework, macOS menu bar PTT, dedicated hardware PTT buttons, Android native app, Light Theme, and federated multi-region relays.

---

## Phase 1 · Port and scale the E2EE voice stack

**Goal:** Extract RiverMind Poker's complete end-to-end encrypted voice engine into HollerKey, generalize it from poker tables to scalable voice rooms, add zero-knowledge `#k=` External PSK support, and verify every cryptographic, privacy, latency, and capacity claim by measurement.

**Exit criteria**
- [ ] Every step `P1.0`–`P1.6` is ticked.
- [ ] `pnpm voice:check` passes in Chromium, Firefox, and WebKit (macOS) and in CI Linux Docker, including the keyless SFU tap proof.
- [ ] `docs/voice.md` documents the full threat model, SFrame/MLS/PSK wire spec, and measured latency, packet-loss, RNNoise, and multi-worker capacity benchmarks.

- [ ] **P1.0 · CI fast enough for a deploy to rely on** · Depends on: P0.4 · Added 2026-11-30 (the owner, through the coordinating session: "I want the same ci speed up strategies implemented in hollerkey"), mirroring RiverMind's P6A.17, ahead of P1.1
  - Found (2026-11-30): CI's one `web` job runs install, check, lint, Vitest, the build, Playwright's install of all three browsers and `pnpm e2e` in all six projects, one after another, on every push, a `BUILD.md`-only commit included: 2 min 22 s to 7 min 56 s (runs 46470063598 and 46468017254), of which Playwright's install took 40 s to 6 min 35 s. `deploy/ci-status.py` waits on that whole job, so a deploy right after a push runs Vitest on the host. Voice (P1.6) and iOS (P4.1) jobs would only lengthen it.
  - [x] The `web` job is split. A quick job (`quick`) runs what a deploy would otherwise repeat (install, check, lint, Vitest with the database, the build) and finishes in minutes. Playwright runs beside it in one job per engine (`e2e (chromium)`, `e2e (firefox)`, `e2e (webkit)`, desktop and phone each), each installing only its browser; `voice` and `ios` arrive as jobs of their own (P1.6, P4.1). `deploy/ci-status.py` names `changes` and `quick`, so a deploy can skip its suites once those have passed, whatever the browsers are still doing.
  - [x] A push runs only the jobs its changes call for: a first job (`changes`, `scripts/ci-changes.sh`) reads the diff. A commit that touches only `BUILD.md`, `docs/`, `AGENTS.md` or other text runs nothing heavy. A skipped `quick` counts as passed for `ci-status.py` when the nearest earlier commit with a run passed (the code is the same), and never when `changes` itself failed. The rules have their own test (`scripts/ci-changes.test.sh`, in `quick`), and `ci-status.py` its Vitest spec against a fake GitHub API.
  - [x] Deploys do not wait for CI (already D-15 as amended in `ce2d56c`): `AGENTS.md` sections 4 and 10, `CONTRIBUTING.md` and `update.sh`'s header say how the jobs and the check work now.
  - [ ] Measured: wall time of a full push's CI before and after, the quick job's time, and a text-only push's time. Recorded here.
  Evidence: `b463eb8` (the split, `scripts/ci-changes.sh` and its test, `ci-status.py` with skipped jobs, `web/scripts/ci-status.spec.ts`), and `699d536` (the RiverMind sync check, `docs/upstream.md`, asked for with this step). Checked: `scripts/ci-changes.test.sh` (21 cases), the spec (8, against a fake API), `shellcheck -S warning`, the full local gate (Vitest 151 with the database, Playwright Chromium desktop and phone 28), and `ci-status.py b463eb8` against GitHub: `changes, quick passed`. **Measured:** before, the one `web` job took 2 min 22 s to 7 min 56 s and a deploy waited on all of it; after, a full push (run 46473244702, every job since `.github/` changed) took 2 min 26 s wall, with `quick` done 60 s after the push (its steps 33 s), and the browser jobs beside it (Chromium 62 s, Firefox 79 s, WebKit 2 min 15 s, of which WebKit's install 70 s).
  CI: green (run 46473244702).
  Remaining: a text-only push's time, measured on this record's own commit.

- [x] **P1.1 · SFrame (RFC 9605 `0x0004`) engine and worker** · Depends on: P0.1
  - [x] Port `sframe.ts`, `sframe-transform.ts`, `sframe-client.ts`, `sframe.worker.ts`, and `scripts/sframe-vectors.ts` (`sframe-vectors.json`) from `rivermind-poker`.
  - [x] Upgrade KID layout to `LAYOUT = { epochBits: 4, senderBits: 8 }` (256 leaf indices, 16 epoch slots, 2-byte minimal big-endian KID, per `Q-5`) while preserving 100% RFC 9605 §4.3 minimal header checks, non-extractable single-usage WebCrypto keys, 128-counter anti-replay window, sender-leaf binding (`wrong-sender`), 250 ms key-wait queue, retiring an epoch (the hook `EpochKeys` uses for its 2,000 ms grace, which lands with it in P1.2), and zero unencrypted fallback.
  - [x] Verify all 289 RFC 9605 Appendix C.1 header vectors + C.3 `0x0004` frame vector in Node and in Chromium, Firefox, and WebKit workers. Start `docs/voice.md`.
  Evidence: `9534bd1`. `sframe-vectors.json` regenerated from RFC 9605's text (SHA-256 `444ae64d…`) matches RiverMind's; Vitest `sframe.spec.ts` 32 (the vectors, figure 9's key ids on its own layout, every key id of `{4, 8}` in two bytes with no leading zero, the refusals); `pnpm voice:check` 30 in Chromium, Firefox and WebKit on macOS (vectors, non-extractable keys, calls through the worker with every refusal, an epoch change, unsealed audio refused, and the cost of a 16-speaker room: 0.23 to 0.90% of a core, in `docs/voice.md`); CI's new `voice` job runs it on Linux. The check page and config were ported without the voice service, which P1.4 adds.
  CI: pending (run 46474133892).

- [x] **P1.2 · MLS (RFC 9420 `0x0001`) group manager, Delivery Service, and 4-word Safety Code** · Depends on: P1.1
  - [x] Port `group.ts`, `delivery.ts`, `group-keys.ts`, `mls-vectors/` (pinned SHA-256 `source.json` loader), `voice-code.ts`, and `voice-words.json` (BIP-39 2,048-word list).
  - [x] Generalize credentials from `<seat>:<player>` to `<member>:<publicRef>`, set external sender to `"hollerkey-voice"`, and set safety code salt to `"HollerKey room safety code 1"` (keeping 60 × 10,000 chained PBKDF2-SHA256 rounds so Firefox's WebCrypto queue never glitches live audio).
  - [x] Preserve strict member commit/proposal filtering, `EpochKeys` stranger-hold guard (`DEPARTURE_GRACE_MS = 3000 ms`, `0 ms` for uninvited leaves), the 2,000 ms grace (`GRACE_MS`) for frames under the epoch before (moved here from P1.1, where `KeyStore.retire` is its hook), `commitRank` (its `1000 ms` turn, `COMMIT_TURN_MS`, lives in the client's `room.ts`, ported at P1.5), and never calling `resync: true` on external joins.
  - [x] Verify all 395+ MLS working group test vectors pass under `ts-mls@1.6.4` + patch, plus Vitest tests for churn, races, stranger hold, and safety code stability.
  Evidence: `6f71009`. Vitest: the working group's vectors at `89134d5` (411 checks, SHA-256 pinned, fetched), `group.spec.ts` 30 (a new 50-member room, Q-5, about 9 s; the seeded random walk; every refused commit), `group-keys.spec.ts` 16 (the safety code `virus stomach entry slice` for 32 bytes of 7, the member check, the grace windows), `mls-design.spec.ts` 7; all 647 Vitest tests with the database. `pnpm voice:check`: the safety code matches on Chromium, Firefox and WebKit, and a join and a leave in a call keyed from the group cost no frame (concealed 0 at the pages' own pace; 25 to 27 ms with the listener 60 ms behind, WebKit 0). `docs/voice.md` gains the group key and the vectors. The `ts-mls` pin and patch were already in place from P0.1.
  CI: pending (run 46474133892).

- [ ] **P1.3 · Zero-knowledge `#k=` Room Secret (RFC 9420 External PSK)** · Depends on: P1.2
  - [ ] Design and implement `web/src/lib/voice/psk.ts`: accepts a high-entropy URL fragment secret (`#k=<base64url>`, ≥128 bits) or a user-typed/spoken passphrase (stretched via chunked PBKDF2 to avoid WebCrypto stalls), derives a room-bound External PSK (`psk_id = "hollerkey-room-psk-v1:" || roomId`, 32-byte `psk_secret`), and binds it into MLS group creation and every External Commit / member commit via RFC 9420 §8.4 External PSK.
  - [ ] Verify that a peer or compromised server lacking `#k=` cannot decrypt any SFrame payload or compute a matching 4-word safety code, and that `#k=` never appears in any HTTP request, WebSocket payload, or server log.

- [ ] **P1.4 · Standalone multi-worker mediasoup voice service (`hollerkey-voice`)** · Depends on: P0.3, P1.2
  - [ ] Port `web/voice/server.ts`, `web/vite.voice.config.ts`, `web/scripts/voice-files.js`, and `web/src/lib/server/voice/*` (`media.ts`, `service.ts`, `tokens.ts`, `members.ts`, `address.ts`, `origins.ts`, `limits.ts`, `log.ts`) and `web/src/lib/voice/signalling.ts` (HollerKey voice signalling v1, using RFC-compliant MLS framing from day one).
  - [ ] Expand `Media` from a single mediasoup worker to a **multi-worker pool** (`VOICE_WORKERS`, defaulting to `min(availableParallelism, 4)`), pinning each room to the least-loaded worker over shared UDP+TCP port (`3479` in prod, `0` in tests), with per-worker crash replacement (`1012` reconnect) and graceful dynamic IP updates (`AddressWatch` → `media.reset`).
  - [ ] Deploy the voice service: the first release with `build/voice/voice.js` makes `update.sh` derive the voice key, check a voice candidate, enable and start `hollerkey-voice` and smoke with `--voice`; add the `voice` probe to `hollerkey-web` in `ubuntu-vm-backup`'s `config/applications.json` (as `rivermind-web` has) in the same change, and run `sudo bin/restore applications-verify` before the next 07:30 UTC backup. (Added at `P0.4`, which deployed the unit without starting it.)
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
  - [ ] Serve rooms on `/ws` as the socket's `RoomHandler` (`socket.ts`), and add every room message and HTTP body this step answers to `protocol-v1.ts`, `protocol.ts` and `docs/protocol.md` (moved here from `P0.3`; `P2.2`–`P2.5` each add their own the same way). `DELETE /api/guest` also removes the guest from every room they are in.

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

- [ ] **P3.6 · Full web verification and live launch on `hollerkey.com`** · Depends on: P0.4, P1.6, P2.6, P3.5 · Deploys have standing approval (D-15)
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

- [ ] **P4.7 · First TestFlight build and real-device cellular check** · Depends on: P4.6, P3.6 · **Needs owner:** the real-iPhone cellular check, batched per D-17 (TestFlight uploads have standing approval, D-15; the owner has no iPad)
  - [ ] Port `ios/release.sh` with manual signing (`CODE_SIGN_STYLE=Manual`, zero `-allowProvisioningUpdates`, `.ipa` verification checks, `xcrun altool` upload with API key).
  - [ ] Upload Build 1 to TestFlight; verify on the owner's real iPhone on cellular + a desktop browser on Wi-Fi (the owner's check, listed under **Blockers** when the build is up): Walkie-Talkie PTT, Full-Duplex Call, `#k=` PSK invite link from Messages (Universal Link), QR scan, matching 4-word safety code, AirPods/Bluetooth HFP routing, UDP vs TCP `3479` transport, and IPv6/NAT64 connectivity.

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

- [ ] **P5.6 · Native vs `Voice.bundle` benchmark, cutover, and cleanup** · Depends on: P5.5 · **Needs owner:** real-device verification on the owner's iPhone, batched per D-17 (the owner has no iPad: iPad is verified in the Simulator)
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
  - [ ] Monitor `https://hollerkey.com` and `/healthz` (web + voice) with the check that already watches `rivermindpoker.com` on `ubuntu-vm` (`Q-13`). Expose privacy-preserving aggregate counts (active rooms, participants, connection failures — never room IDs, never who spoke, never IPs) via a host CLI command.
  - [ ] Integrate nightly PostgreSQL backups with `ubuntu-vm`'s backup setup and perform + document a full restore onto a scratch database.

- [ ] **P6.3 · Real-world mobile networks, NAT64, Android Chrome, and `Q-4` decision** · Depends on: P5.6 · **Needs owner:** a real iPhone on cellular and the owner's Android phone, batched per D-17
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

**2026-11-30 · CI split, RiverMind sync check, SFrame and MLS (`P1.0`, `P1.1`, `P1.2`; build run 2).** The coordinating session asked for a RiverMind sync check, then the owner's CI speed-up (RiverMind's P6A.17) as a step done next, then as much of the build as could be done. **Built:** `699d536`: `scripts/upstream-check.sh` and `docs/upstream.md` (last reviewed `08b9236`; the eight commits after `34ba6be` triaged: three ported, four skipped, `cd34c3e` ported as `P1.0`), run during **Orient** (AGENTS.md section 2). `b463eb8` (**P1.0**, added before P1.1): CI's `web` job split into `changes`, `quick` and `e2e (chromium|firefox|webkit)`; `scripts/ci-changes.sh` reads the diff, so text alone runs only `changes`; `ci-status.py` requires `changes` and `quick`, and takes a skipped `quick`'s verdict from the nearest earlier commit with a run (never when `changes` failed). `9534bd1` (**P1.1**): SFrame with `LAYOUT { 4, 8 }`, `pnpm voice:check` (the SFrame page and checks, ports 4591 and up so RiverMind's 4391 and up can run beside it), and a `voice` CI job. `6f71009` (**P1.2**): the MLS member, delivery service, `EpochKeys` and the safety code, with seats generalized to members (`<member>:<publicRef>`, `EpochKeys.members()`, `onmembers`, `checkMembers`). **Decided:** (1) the step is `P1.0`, inside Phase 1, since Phase 0 had closed; (2) the 2 s epoch grace and the 1 s commit turn are criteria of the steps whose code holds them (P1.2's `EpochKeys`, P1.5's `room.ts`); (3) `voice-words.json` and `sframe-vectors.json` are in `.prettierignore`, as published; (4) the voice-check bench is a 16-speaker room (one sealed, fifteen opened). **Added** (D-14): nothing new; `ts-mls` 1.6.4 and its patch were already pinned at P0.1; RFC 9605's text was fetched into `artifacts/` to regenerate the vectors. **Checks:** as in each step's evidence; load average 4 to 15 from RiverMind's UI tests and live checks, so Playwright waited for them to finish. **Pushed, CI:** `b463eb8` green (run 46473244702); `6f71009` pending (run 46474133892). **Next:** **P1.3** (the `#k=` External PSK: new design work on ts-mls 1.6.4's PSK support) or **P1.4** (the voice service, which deploys `hollerkey-voice` for the first time; the run may deploy that itself). **Waiting for the coordinator:** deploy `main` (`6f71009` or the tracker commit after it; no user-facing change since `75cc673`, and the voice files are not yet served).

**2026-11-30 · The hardware radio design kit (`P0.5` done; Phase 0 closed).** **Built** (`1fac797`): `docs/design.md`, the tokens (`theme.css`), the kit (`kit.css`), the sprites (`sprites.css`) and the contrast pairs (`contrast.ts`); `pnpm art` (`scripts/generate-art.js` and `scripts/art/`: 17 glyphs and the radio mark as SVG, the favicons, `apple-touch-icon.png` and `static/icons/` for the web app's manifest in `P3.5`); `/style`; `pnpm visual` and `pnpm visual:compare`; the shell page now shows the mark and a standby lamp. **Decided:** (1) the palette keeps one meaning per lamp colour: amber standby and accent, signal green receiving, transmit crimson sending and danger; (2) the spacing step is 4px (RiverMind's was 2px), as the `P0.1` shell already used; (3) the mark is an amber handheld radio drawn from rectangles, circles and round-ended lines, so one shape list feeds the SVGs and the rasteriser; (4) the PWA icons live in `static/icons/` as `AGENTS.md`'s layout says, and the favicons and the home-screen icon stay at the root, where browsers ask for them; (5) a visual scene is a page at a size and density with motion reduced; Phase 3 adds the room's screens with fixed guests; (6) `swift.js` is a stub returning no files until `P4.1`. **Added** (D-14): nothing third-party; the art is original, and `png.js` and `visual-compare.ts` are the owner's code carried over from RiverMind. **Checks:** as in `P0.5`'s evidence. **Deploy:** the coordinator's `75cc673` (pushed while this run waited on CI) went live through `update.sh`, which ran Vitest on the host because CI had not yet passed it; then the owner moved routine deploys and CI waits to the coordinator (`75cc673`, `b39517a`), so this run does not deploy its tracker commit. **Next:** **P1.1** (SFrame). **Waiting for the coordinator:** deploy `main` after this entry's commit (docs only).

**2026-11-30 · `hollerkey.com` is live (`P0.4` done).** **Built** (`1738d59`): `deploy/` ported from `rivermind-poker` and renamed throughout (`setup-database.sh`, `hollerkey-web.service`, `hollerkey-voice.service`, `hollerkey.com.caddy`, `voice-firewall.nft`, `update.sh`, `smoke.sh`, `ci-status.py`), `pnpm e2e:live` (`playwright.live.config.ts`, `e2e/site.live.ts`), and a deploy section in `CONTRIBUTING.md`. **Decided:** (1) the voice unit ships now but `update.sh` installs it without enabling or starting it until a release has `build/voice/voice.js`; the `ufw` rule and the `nft` cap are set up already, and `smoke.sh --voice` checks `/voice-files.json` and the public `/voice` route once there is a voice service; `P1.4` gained a criterion for that first voice deploy and its backup probe. (2) The Caddy site keeps **no access log**: it would hold every visitor's address and every invite path (D-3). (3) `setup-database.sh` also makes the session secret once in `/var/lib/hollerkey/secret`, so `update.sh` never has to. (4) Roles get the platform's connection limit (12) and timeouts. (5) `smoke.sh` creates no guest; `e2e:live` makes one and burns it. (6) `ci-status.py` waits on CI's `web` job alone. **Host changes on `ubuntu-vm`** (D-15): cloned `/home/sawyer/github/hollerkey` (fetch from GitHub, push to GitHub and Codeberg); `hollerkey` and `hollerkey_test` databases, four roles and four `pg_hba.conf` lines (previous file in `/root/pg_hba.conf.before-hollerkey-20261130T163903Z`); `/etc/web-apps/hollerkey/{web,migration,test}.env`; `/var/lib/hollerkey/secret`; `/srv/hollerkey.com/`; both units in `/etc/systemd/system/` (`hollerkey-web` enabled); `ufw allow 3479/udp` and `3479/tcp`; the `inet hollerkey_voice` table; `/etc/caddy/sites/hollerkey.com.caddy` through `caddy-apply`; Let's Encrypt certificates for both names. In `ubuntu-vm-backup` (`49abd3e`, pushed): `hollerkey-web` in `config/applications.json` (a flat release), the two units and `/var/lib/hollerkey/` in `config/paths.txt`, and `4324`/`4325` in the contract's port table; a trial `application_archives.py collect` archived the release, and `bin/coverage` shows no new gap. **Checks:** full local gate at `1738d59` (load about 7): `pnpm check`, `pnpm lint`, Vitest with the database (130), `pnpm build`, Playwright `chromium` and `chromium-phone` (26); `shellcheck`; host-side checks as in `P0.4`'s evidence. **Pushed, CI, deployed:** run 46464301879 green; deployed `1738d59`; the public smoke and `pnpm e2e:live` passed. **Next:** **P0.5** (the visual kit), then **P1.1**.
