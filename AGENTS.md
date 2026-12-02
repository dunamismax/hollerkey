# Working on HollerKey

The working manual for every coding agent, and every person, who changes this repository. Read it before you change anything, then read **Now** in [BUILD.md](BUILD.md). `BUILD.md` says what to build and records where work stands; this file says how to work. When they disagree about what to build, `BUILD.md` wins. When they disagree about how to work, this file wins.

> **No AI attribution, ever.** Commit messages, tags, release notes, code, comments, docs and file headers never mention Claude, Anthropic, ChatGPT, OpenAI, Gemini or any other AI tool. No `Co-Authored-By` trailers, no “Generated with …” lines, no tool signatures. Use the configured git identity and never change git config. Re-read every commit message before committing and remove anything your tooling added by default.

Contents:

1. [What HollerKey is](#1-what-hollerkey-is)
2. [Session workflow](#2-session-workflow)
3. [Autonomy and owner gates](#3-autonomy-and-owner-gates)
4. [Git](#4-git)
5. [Parallel sessions and background runs](#5-parallel-sessions-and-background-runs)
6. [Stack and layout](#6-stack-and-layout)
7. [Commands](#7-commands)
8. [Conventions and invariants](#8-conventions-and-invariants)
9. [Testing pitfalls](#9-testing-pitfalls)
10. [The live server](#10-the-live-server)
11. [Security baseline](#11-security-baseline)
12. [Repository boundaries](#12-repository-boundaries)
13. [Documentation](#13-documentation)
14. [Toolchain](#14-toolchain)
15. [Context7 documentation lookup](#15-context7-documentation-lookup)

---

## 1. What HollerKey is

A free, self-hosted, anonymous, end-to-end encrypted internet walkie-talkie, voice calling, and group audio meeting platform at https://hollerkey.com, with cross-platform web and native iPhone/iPad support. Its cryptographic, media-relay, audio, and hosting foundation is ported directly from the owner's RiverMind Poker project (`/Users/sawyer/github/rivermind-poker`) and expanded into a dedicated voice-first product. [BUILD.md](BUILD.md#the-10-product) defines the 1.0 product.

These settled decisions (the `D-n` table in [BUILD.md](BUILD.md#settled-decisions)) settle most design questions. Change one only with the owner’s approval.

- **Voice and audio only, forever** (D-1). Zero text chat, zero message log, zero file sharing, zero video. Never add a text message field to a room.
- **End-to-end encrypted, zero unencrypted fallback** (D-2). Every Opus frame is sealed with SFrame (RFC 9605 `0x0004`) under keys from an MLS group (RFC 9420 `0x0001`), with optional zero-knowledge External PSK from a URL `#k=` fragment or spoken passphrase. The SFU relays ciphertext it cannot decrypt, strips `ssrc-audio-level`, and never records, transcribes, or stores audio.
- **Anonymous by default, no accounts, no tracking** (D-3). Guests use signed ephemeral sessions with customizable callsigns and one-tap identity burn. Zero third-party analytics, ads, attribution, or crash-reporting SDKs.
- **Three voice modes on one engine** (D-4): Walkie-Talkie (PTT with optional half-duplex floor control or open PTT), Full-Duplex Direct/Group Call, and Moderated Group Meeting (Raise Hand queue, room lock, waiting lobby, polite mute-all, kick with MLS rotation).
- **Zero-account invite suite** (D-5): Direct invite links (`/r/<code>` + optional `#k=<secret>`), short spoken channel codes, on-device QR code SVG display (plus native iOS QR scanner; web keeps `Permissions-Policy: camera=()` strict), one-time/expiring/revocable links, instant 1-tap "Drop a Line" 1-on-1 call, and device-local Saved Channel Presets.
- **Ephemeral by default, persistent by choice** (D-6). Ephemeral ("Burn-on-Empty") rooms hold zero PostgreSQL rows and vanish from RAM when empty (explicit Leave burns at once; dropped last socket waits 20 s per `Q-16`); Persistent Channels survive restarts in PostgreSQL.
- **Native iPhone and iPad app with background audio** (D-11). Written in Swift 6 and SwiftUI (`HollerKey` + `HollerKeyKit`), sharing every room and invite with browser users, built straight on the native audio engine (Swift `SFrame` + Rust `mls-rs` XCFramework + native media transport + Apple hardware `VoiceProcessingIO` + `AVAudioSession` background audio + CallKit + headset button PTT + Action Button App Intents — no interim `Voice.bundle` bridge).
- **Self-hosted first** (D-12). Runs at `hollerkey.com` on `ubuntu-vm` AND ships a turnkey Docker/Linux self-hosting package, with optional custom `https://` server URL support in the iOS app.

**Measure over assume** (D-16). Every latency, packet-loss, CPU, capacity, and security claim is verified by automated checks, RFC test vectors, keyless SFU tap proofs, or recorded measurements — never guessed.

## 2. Session workflow

[BUILD.md](BUILD.md#how-to-keep-this-file)’s **How to keep this file** is the full procedure. The essentials:

1. **Orient.** Read **Now** in `BUILD.md`, then run `git status --short --branch` and `git log -5 --oneline --decorate`. Preserve unrelated work in the tree. Check whether another session is running heavy checks ([section 5](#5-parallel-sessions-and-background-runs)). Once CI is live, check recent runs (`gh run list --limit 3`): a failed CI run is the session's first job, before any new step ([section 4](#4-git)). Then run `scripts/upstream-check.sh`: it lists the RiverMind Poker commits since the last reviewed one ([docs/upstream.md](docs/upstream.md)) that touch what HollerKey inherited (voice, crypto, deploy, the test harness, CI, these pitfalls). Record each as ported, skipped or deferred there and move **Last reviewed** forward; port a fix that applies to code HollerKey already has as part of the session's work.
2. **Choose.** The owner’s current request comes first. Otherwise take **Next step**, or the first unchecked step in the current phase whose dependencies are checked (follow the order in `BUILD.md` even where steps retain an earlier phase number). Claim it under **In progress** before you start.
3. **Build and verify.** Write tests with the code. Verify every criterion of the step through the real entry point (the browser, the room/voice server, the iOS Simulator, or the live site) as well as unit/integration tests. While working, run only the tests the change touches and commit each step; run the full local gate once per session before pushing (**Testing in two tiers**, [section 4](#4-git)).
4. **Record.** Tick verified criteria and add an `Evidence:` line with the commit and the checks actually run. For partial work, leave the step unchecked and add a `Remaining:` line. Update **Now**. **Never wait for CI or a deploy** (owner, 2026-11-30): record completed steps as soon as the session's full local gate passes and the push is done, with `CI: pending (run <id>)` and `Deployed: pending`. The coordinating session deploys between runs ([section 4](#4-git)); the next session (or the coordinator) fills in `CI:` from `gh run list` during **Orient** and moves the step out once both lines are complete.
5. **Hand off, then carry on.** Target **2–3 medium steps per build run** (`D-17`): after committing a step on targeted checks, claim the next ready step in the same session, and run the full local gate once before pushing and handing off. Prepend a dated entry to the handoff log (keep three; move older ones to `docs/build-history.md` at its marker line). Move each finished step whose record is complete (`CI:` green and, where applicable, `Deployed:`) out of `BUILD.md` the same way, so `BUILD.md` holds only what is left; a step whose `CI:` is still pending stays until a later session sees it green. Review the final working tree and diff, including new files. Stop only at an owner gate, at a real blocker, or when the session's context has grown long enough that a fresh session would work better (coordinator batch cap: up to 15 consecutive build runs, `D-17`). When you stop, report what was done, what is next, what waits on the owner, and what waits on the coordinator (the commit to deploy, app checks, a TestFlight build).

Build on the settled decisions (`D-n`) and the owner's answers (`Q-1`–`Q-20`, all answered on 2026-11-30). For a question that comes up later, add a `Q-n` row with a default and use the default rather than stopping, unless the step is blocked on an **Owner gate**.

## 3. Autonomy and owner gates

**Decide it yourself.** Libraries, code structure, algorithms, file layout, test strategy, and tuning are yours to choose. So is splitting a step, adding one you find is needed, or rewording a criterion that turned out to be wrong; explain why in the handoff entry. Record durable lessons in this file or the relevant doc under `docs/`.

**Technical decisions, downloads, and installs are pre-approved** (D-14). Download, install, or use any library, framework, SDK, toolchain, prebuilt binary (WebRTC, mediasoup worker, Rust targets, crates, Swift packages, npm packages, Docker images) the build needs. Take each from its official source, pin it to an exact version where tooling allows, record its license in `licenses/` when it ships ([section 12](#12-repository-boundaries)), and note what was added and why in the handoff.

**Owner gates.** Get the owner’s explicit approval, in the current conversation, for each separate action of:

- tagging a release (`v1.0.0`, etc.) or publishing release notes;
- a step marked **Owner gate**, or anything touching money, payments, or real identity;
- changing a settled decision (`D-n`), deleting an unfinished step, lowering acceptance criteria, or reordering phases (raise these as an open question instead).

Approval for one owner-gated action does not carry over to the next.

**Standing approvals** (`D-15`, owner, 2026-11-30). Do these without asking, each once its condition holds:

- push `main` to `origin` once the session's full local gate passes;
- deploy `main` to `hollerkey.com` with `deploy/update.sh` once the full local gate passes, without waiting for CI (owner, 2026-11-30): `update.sh` skips Vitest when CI has already passed the commit and runs it on the host otherwise. Never set `HOLLERKEY_CI_WAIT`. Routine deploys are the coordinating session's job, not a build run's ([section 4](#4-git));
- administer `ubuntu-vm` over SSH for HollerKey alone, as **Server administration** below says;
- upload a build to TestFlight with `ios/release.sh` once the full gate with `ios/test.sh` passes (the coordinating session's job, not a build run's: [section 4](#4-git)), reusing team `D9QMP3LP8H`'s App Store Connect API key `FL7FBMC22J` (`~/.appstoreconnect/private_keys`);
- create HollerKey's App Store Connect app record (`HollerKey`, fallback `HollerKey: Encrypted Radio`), bundle ID (`com.hollerkey.app`), distribution certificate and provisioning profile through the App Store Connect API;
- submit HollerKey 1.0 to App Review and release it on the App Store once all 1.0 checks and the owner's batched real-device check (`P6.3`) pass (matching RiverMind `D-23`).

**The owner's in-person checks are batched** (`D-17`). All owner real-device checks (native iPhone cellular/Bluetooth/NAT64/background/CallKit/Action Button, Android Chrome PWA, and 1–2 friend playtest) are batched into **one single session** (`P6.3`) once native TestFlight is up, with one exception the owner asked for (`Q-21`): a short two-iPhone check of TestFlight Build 1 as soon as it is uploaded (`P5.6a`), which no agent waits for; list any check under **Blockers** in `BUILD.md` as one short instruction and move to other ready steps. The owner has no iPad, so verify iPad layouts in the Simulator.

**iOS signing & `xcodebuild` account warning (hard-won lesson from RiverMind Poker).** Never pass `-allowProvisioningUpdates` or `-authentication*` to `xcodebuild` (archive, export, or upload): on this Mac it invalidates the Xcode Apple ID keychain item and signs the owner out of Xcode. `ios/release.sh` must sign manually (`CODE_SIGN_STYLE=Manual`) with the certificate and profile created through the App Store Connect API (`FL7FBMC22J`, team `D9QMP3LP8H`), snapshot `DVTDeveloperAccountManagerAppleIDLists` before/after `xcodebuild`, and upload via `xcrun altool --upload-app` using the API key. Mirroring RiverMind's rule (`D-15`), if manual `-exportArchive` ever drops Xcode's cached account (builds 4–7 in RiverMind did not), run the release checks and upload the already-exported `.ipa` with `altool`, then notify the owner in the report that Xcode may need sign-in. Never type the owner's Apple password or a verification code, and never accept an App Store Connect agreement on the owner's behalf. Simulator builds and `xcodebuild test` without a development team are always safe.

**Server administration on `ubuntu-vm`.** Follow the host's web platform contract (`/home/sawyer/github/ubuntu-vm-backup/docs/web-platform.md`), keep every other site on the host working (`rivermindpoker.com`, `fieldcadence.app`, etc.), never reuse a port already bound by another service, and record every host change in `BUILD.md`.

**When blocked,** work on a ready prerequisite within the current phase, or record exactly what is needed to proceed, and stop only at an owner gate.

## 4. Git

- **`main` only.** Never create branches, worktrees, or pull requests, and never force-push.
- **Commit** verified work to `main` when a step or a coherent part of one is done, or when the owner asks. Push to `origin main` once the session's full local gate passes: the owner gave standing approval for pushes (`D-15`). `origin` has two push URLs, so one push updates both GitHub and Codeberg.
- **Testing in two tiers:**
  - **While working on a step:** run only what the change touches — `pnpm check`, affected Vitest files (including DB tests when schema/store changed), and Playwright in Chromium on the affected spec (`pnpm e2e e2e/<file> --project chromium --project chromium-phone`). Commit each step once it passes this tier and its criteria are verified, then move directly to the next ready step in the same session (target 2–3 medium steps per run, `D-17`).
  - **Once per session, before pushing (D-17):** run the full local gate once covering all commits in the session. Always: from `web/`, `pnpm check && pnpm lint`, Vitest with `HOLLERKEY_TEST_DATABASE_URL` set, `pnpm build`, and `pnpm e2e --project chromium --project chromium-phone` with the test database set. Plus only the targeted suites for what changed in this session: `pnpm voice:check` when `web/src/lib/voice/` or `web/src/lib/server/voice/` or `web/voice/` changed; `pnpm voice:mls` and `pnpm voice:transport` when MLS group/PSK/delivery or `ios/mls/` changed; `pnpm visual` when styles or markup changed; `ios/test.sh package` and a Simulator build of the app when `ios/`, the API, room protocol, voice signalling, or a ported file changed. Fix failures forward with a new commit before pushing.
  - **Other browsers are CI's.** CI (`.github/workflows/test.yml`, P1.0) runs the jobs a push's changes call for, as `scripts/ci-changes.sh` reads the diff: `quick` (install, shellcheck, check, lint, Vitest with the database, build: the job a deploy relies on), `e2e (chromium|firefox|webkit)` beside it (desktop and phone each), `voice` (`pnpm voice:check`), and, using RiverMind's D-27 split from day one (`D-18`), three separate macOS/MLS jobs: `ios-mls` (`pnpm voice:mls` + `pnpm voice:transport` + `ios/mls/build-apple.sh` + `HollerKeyMLS` tests, from `P5.1`, triggered ONLY by `ios/mls/`, `web/src/lib/voice/{group,delivery,psk}.ts`, `web/src/lib/server/voice/media.ts`, `web/patches/ts-mls*`, `web/scripts/mls-native.ts` or `web/scripts/transport-native.ts`), `ios-package` (~3 min: `ios/test.sh package` with Homebrew PostgreSQL 18, from `P4.1`, triggered by `ios/` or API/protocol/room changes), and `ios-ui` (`ios/test.sh app`, from `P4.1`, triggered ONLY by `ios/HollerKey/`, `ios/HollerKeyUITests/`, `ios/HollerKeyKit/Sources/`, the app's own project, configuration and script (`ios/HollerKey.xcodeproj/`, `ios/Config/`, `ios/test.sh`), and the Rust crate the app links (`ios/mls/`, since `P5.3`), with a `concurrency` group cancelling stale queued runs). `ios/test.sh` builds that crate's XCFramework when it is missing or older than the crate, and CI keeps `ios/mls/target` in a cache. A push of text alone (`*.md`, `docs/`, `licenses/`) runs only `changes`. Keep `ci-changes.sh`'s lists in step with this section's targeted suites, and add a case to `scripts/ci-changes.test.sh` for each new rule. Run Firefox or WebKit locally only for a browser-specific change or to reproduce a CI failure.
  - **The app's slow checks are the coordinator's** (owner, 2026-11-30: a build run waited over 12 minutes on the app's UI tests). A build run never runs `ios/test.sh` in full, `ios/test.sh app`, `ios/voice-crossplay.sh`, `ios/screenshots.sh` or `ios/release.sh`. When it changed the app or what the app talks to, it runs `ios/test.sh package` (about a minute), builds the app for the Simulator (`xcodebuild build`, simulator `"HollerKey Test"`, no development team), commits an app change with a new build number (and its `app-sessions/build-<n>.json` when wire behavior changed), and names in its handoff (`BUILD.md` and its final report) what waits for the coordinator: the UI tests and cross-play modes to run and review, and the TestFlight build to archive and upload. The coordinating session runs those between build runs, one at a time, and records the results in `BUILD.md`. If they fail, fixing them is the next build run's first job. CI runs `ios-package` / `ios-ui` on every push that touches the app or what it talks to.
  - **Deploys are the coordinator's too** (owner, 2026-11-30: build runs sat waiting on deploys). A build run commits and pushes, records each step with `Deployed: pending`, and names in its handoff (`BUILD.md` and its final report) the commit waiting to go live; it does not run `deploy/update.sh`. The one exception is a step whose criteria cannot be verified without the host (provisioning `ubuntu-vm`, a check that only the live site can answer): that run deploys itself, without waiting for CI. When a build run ends, the coordinating session starts the next run, then deploys the pushed `main` (once its CI has passed if that is close, so `update.sh` skips the suites; otherwise at once), runs `deploy/smoke.sh` and `pnpm e2e:live`, and records `Deployed:` in `BUILD.md`. If the deploy or a live check fails, it tells the running build session, whose first job becomes the fix.
- **Before committing:** check `git status` for stray files, ensure every intended change is staged, never commit anything `.gitignore` excludes (`artifacts/`, `*.xcframework`, secrets, `.env`), and stage explicit paths if sharing the checkout.
- **Messages:** a short imperative summary line, then a brief body saying what changed and why, naming the `BUILD.md` step (`P1.2`) where there is one.
- **No AI attribution** (see the top of this file).

## 5. Parallel sessions and background runs

- **Claim one step at a time** under **In progress** in `BUILD.md` (a session takes the next when one is committed, target 2–3 medium steps per run, `D-17`), and stay out of files owned by another active session's step. Keep edits to shared files (`BUILD.md`, `AGENTS.md`, `web/package.json`, `web/pnpm-lock.yaml`, `ios/HollerKeyKit/Package.swift`) small and right before committing.
- **Approved disjoint parallel tracks (`D-17`):** a second session may work on a disjoint track in parallel — `P5.1` (`ios/mls/` and `web/scripts/mls-native.ts`) and `P4.1` (`ios/`, the Swift generators under `web/scripts/`) beside `P3.2` (`D-19`: the app's phases run ahead of Phase 3), and, once their dependencies are done, `P6.1` (`deploy/docker/`, `docs/self-hosting.md`) or `P6.2` (observability/backups) beside Phases 4–5 — staging explicit paths only (`git commit -- <paths>`) and obeying the heavy-test rule below.
- **Don’t rebuild `web/build` while Playwright is running**, yours or another session's: it breaks the running test server.
- **One heavy test run at a time.** Check `pgrep -fl 'playwright|xcodebuild|simctl|cargo'` and the system load average before starting Playwright, `ios/test.sh`, `ios/voice-crossplay.sh`, `pnpm visual`, or a Rust/WebRTC release build. Overlapping runs spike load and break timing-sensitive audio/UI tests.
- **Judge load-sensitive failures honestly.** Record the load average when reporting a failure, and investigate whether an apparent flake is a real race before retrying.
- **Named simulators.** Other projects on this Mac boot simulators too. Create and target a dedicated simulator (`"HollerKey Test"`) by name or UDID in every `simctl` / `xcodebuild` call.

## 6. Stack and layout

HollerKey runs on **SvelteKit 3 · Svelte 5 · strict TypeScript 6 · Tailwind CSS 4 · PostgreSQL 18 + Drizzle ORM · Node 26 (`adapter-node` + `ws`) · mediasoup SFU · Caddy**, plus **Swift 6 / SwiftUI** and **Rust (`mls-rs`)** for iPhone and iPad. There is **no Python** in this repository: shell scripts read JSON with Node (`node -p`, `ios/simulator.mjs`), and the deploy's CI check is plain Node (`deploy/ci-status.mjs`), as RiverMind Poker did (P7.8). The live host follows the web platform contract in `/home/sawyer/github/ubuntu-vm-backup/docs/web-platform.md`: pinned Node 26 and pnpm 12, exact dependency pins, host PostgreSQL 18 cluster, and fix-forward deploys.

| Layer | Service / Location |
| --- | --- |
| Pages, assets, `/api/*`, `/ws` | `hollerkey-web` (`127.0.0.1:4324`, Node 26, SvelteKit `adapter-node` + `ws`, behind Caddy) |
| Voice signalling & SFU media | `hollerkey-voice` (`127.0.0.1:4325` for `/voice`, `/members`, `/healthz`; media on `0.0.0.0:3479` UDP + TCP; multi-worker mediasoup pool; Caddy proxies `/voice`) |
| Database & migrations | PostgreSQL 18 (`hollerkey` / `app` schema), Drizzle ORM (`web/drizzle/`), migrated by `deploy/update.sh` |
| Styling & art | Tailwind CSS 4 on `web/src/styles/theme.css` + `kit.css` + `sprites.css`; generated web + Swift assets via `pnpm art` |
| Native iPhone & iPad app | `ios/HollerKey` (SwiftUI screens) + `ios/HollerKeyKit` (Swift 6 logic, protocol, SFrame, native audio) + `ios/mls` (Rust `mls-rs` XCFramework) |

**Where new code goes:**

- Site, HTTP API, room control plane, invite logic, safety, and database code: TypeScript in `web/`, with server-only modules under `web/src/lib/server/`.
- Shared wire protocols: `web/src/lib/protocol-v1.ts` (room `/ws` + HTTP DTOs) and `web/src/lib/voice/signalling.ts` (voice `/voice` signalling) are the single sources of truth. Run `pnpm protocol:swift` after any change to regenerate Swift types.
- Standalone voice service: `web/voice/server.ts` and `web/src/lib/server/voice/`, bundled independently into `web/build/voice/` by `web/vite.voice.config.ts` so web-only deploys never restart active calls.
- iOS/iPadOS logic: `ios/HollerKeyKit/` (testable on macOS with `swift test` without a simulator). Only SwiftUI screens, haptics, and platform wiring go in `ios/HollerKey/`.
- Never break deployed older iOS builds: bump protocol versions and keep old readers, and test against recorded app sessions (`app-sessions/build-<n>.json`).

**Target repository layout:**

```text
hollerkey/
├── AGENTS.md, BUILD.md, CONTRIBUTING.md, README.md
├── LICENSE, licenses/                 GPL-3.0, App Store permission, RFC 9605, ts-mls, mls-rs, BIP-39, RNNoise
├── web/                               SvelteKit app (Node 26.13.1, pnpm 12.18.0)
│   ├── src/routes/                    Console (/), room (/r/[code]), /settings, /style,
│   │                                  public SSR pages (/how-it-works, /security, /privacy, /terms, /self-host, /support), /sitemap.xml
│   ├── src/lib/room/                  Walkie-talkie PTT, group call, meeting, invite/QR, earcons,
│   │                                  saved presets, room connection, shortcuts, display wording
│   ├── src/lib/voice/                 SFrame (sframe.ts, sframe-transform.ts, sframe.worker.ts, sframe-vectors.json),
│   │                                  MLS (group.ts, delivery.ts, group-keys.ts, psk.ts, mls-vectors/),
│   │                                  4-word safety code (voice-code.ts, voice-words.json),
│   │                                  signalling (signalling.ts, signalling-client.ts, room.ts),
│   │                                  audio (microphone.ts, denoise.ts, playback.ts, earcons.ts, settings.ts)
│   ├── src/lib/protocol-v1.ts         Room protocol v1 & API DTO source of truth
│   ├── src/lib/server/                db/ (Drizzle schema, pool, migrator), room/ (ephemeral & persistent rooms,
│   │                                  floor control, waiting lobby, moderation), api/ (sessions, invites, safety, /ws),
│   │                                  voice/ (multi-worker media, tokens, /members sync, address watch, origins, log),
│   │                                  csp.ts, head.ts, network.ts
│   ├── src/styles/                    theme.css, kit.css, sprites.css
│   ├── src/lib/art/, static/          Generated by pnpm art; never edit by hand
│   ├── server/                        Node entry (index.ts, app.ts, api.ts): SvelteKit handler + /api + /ws + /healthz + AASA + /voice-files.json
│   ├── voice/                         server.ts (standalone SFU), check/ (Playwright voice & tap checks)
│   ├── drizzle/                       SQL migrations (never edit an applied migration)
│   ├── patches/                       ts-mls@1.6.4.patch (RFC 9420 interop with mls-rs)
│   ├── scripts/                       art/, protocol-swift.ts, ios-fixtures.ts, check-inline-code.js,
│   │                                  voice-files.js, mls-native.ts, voice-load.ts, sframe-vectors.ts,
│   │                                  voice-check-linux.sh, voice-measure-linux.sh
│   └── e2e/                           Playwright suites, visual/ scenes, *.live.ts
├── ios/                               Native iPhone & iPad app (iOS 26.0+)
│   ├── HollerKey.xcodeproj            Folder-synchronized groups, warnings as errors, no hardcoded team
│   ├── HollerKey/                     SwiftUI screens, Core Haptics, earcons, CallKit, Action Button, TalkKeyReader
│   ├── HollerKeyKit/                  Swift 6.2 package: Protocol/, API/, Room/, Display/, Look/, Voice/ (SFrame + native audio), Fixtures/, Tests/
│   ├── HollerKeyUITests/              XCUITest suites (walkie-talkie, meetings, invites, layouts, cross-play)
│   ├── Config/                        Info.plist, Debug-Info.plist, HollerKey.entitlements
│   ├── mls/                           Rust crate on mls-rs 0.58.0 (src/lib.rs, src/ffi.rs, src/bin/peer.rs, build-apple.sh, swift/ HollerKeyMLS)
│   └── test.sh, voice-crossplay.sh, screenshots.sh, release.sh, simulator.mjs
├── deploy/                            hollerkey-web.service, hollerkey-voice.service, hollerkey.com.caddy,
│                                      voice-firewall.nft, setup-database.sh, update.sh, smoke.sh, ci-status.mjs,
│                                      docker/ (Dockerfile, compose.yaml, Caddyfile.example)
├── docs/                              voice.md, protocol.md, design.md, ios.md, self-hosting.md, roadmap.md, build-history.md
└── artifacts/                         Ignored by Git: measurements, voice-loss wavs, screenshots, scratch outputs
```

## 7. Commands

### Web

From `web/`, using Node `26.13.1` (`web/.node-version`) and pnpm `12.18.0` (`packageManager`; on `ubuntu-vm`, prefix commands with `node-26`). Database tests (`*.db.spec.ts`) require `HOLLERKEY_TEST_DATABASE_URL` pointing to a disposable PostgreSQL 18 database whose name contains `test`, with a role permitted `CREATEDB` so each Vitest worker clones from a migrated template and drops its clone.

```sh
pnpm install --frozen-lockfile
pnpm check && pnpm lint && pnpm test && pnpm build
pnpm format                      # satisfies Prettier half of pnpm lint
pnpm e2e                         # Chromium, Firefox, WebKit (desktop + phone); includes the PostgreSQL specs if test DB set
pnpm e2e e2e/<file> --project chromium --project chromium-phone   # fast inner-loop tier (files before --project)
pnpm e2e:live                    # against https://hollerkey.com (or LIVE_URL), including live E2EE voice
pnpm visual                      # capture fixed visual scenes
pnpm visual:compare              # pixel-for-pixel visual diff against baseline commit
```

With `HOLLERKEY_TEST_DATABASE_URL` set, `pnpm e2e` empties and migrates that database itself for its one database-backed server (`e2e/database-setup.ts`, port `8890`), while Vitest only ever uses clones of it. Never run `pnpm e2e` twice at once, and never point the variable at a database you want to keep.

### Voice, cryptography, and measurements

From `web/`:

```sh
pnpm voice:check                 # RFC 9605 SFrame vectors, worker call, room E2EE, RNNoise CSP, keyless tap proof, worker/network recovery
scripts/voice-check-linux.sh     # same suite in Playwright's Linux browsers in Docker (matches CI)
pnpm voice:mls                   # builds ios/mls and runs 20,000+ mixed ts-mls + mls-rs group steps (incl. External PSK)
pnpm voice:transport             # builds ios/mls's str0m transport and stands it against a real mediasoup Router (P5.3)
pnpm voice:measure delay         # mouth-to-ear latency via audio-thread timestamps (manual, quiet machine)
pnpm voice:measure loss          # packet loss & jitter concealment via relay.ts (manual)
scripts/voice-measure-linux.sh denoise   # RNNoise vs browser NS on real Linux Chromium capture
pnpm voice:load                  # synthetic multi-worker mediasoup capacity & CPU/RAM benchmark
```

### Native iPhone & iPad app and Rust MLS

From the repository root, on macOS with Xcode 27.2 (CI uses 26.6) and a built `web/` (`pnpm build`). Commands marked *(coordinator)* are run only by the coordinating session between build runs, never by a build run ([section 4](#4-git)):

```sh
ios/test.sh                      # (coordinator) HollerKeyKit swift test (warnings as errors) + XCUITest against local Node server
ios/test.sh package              # swift test alone (build runs: about a minute)
ios/test.sh app                  # (coordinator) xcodebuild test alone in simulator "HollerKey Test"
ios/voice-crossplay.sh           # (coordinator) app + Chromium/Firefox/WebKit in one E2EE room through keyless tap listener
                                 # modes: call | ptt | psk | unreachable | interruption (P5.6a); controls | network | full come with P5.6
ios/mls/build-apple.sh           # builds HollerKeyMLS.xcframework for iOS, Simulator, and macOS (--locked)
(cd ios/mls/swift && swift test -Xswiftc -warnings-as-errors)
ios/screenshots.sh               # (coordinator) App Store screenshots into ios/AppStore/screenshots
ios/release.sh export            # (coordinator) manual-signed release archive & verified .ipa (no -allowProvisioningUpdates!)
ios/release.sh upload            # (coordinator) uploads verified .ipa via xcrun altool + App Store Connect API key
```

### Database, art, and protocol generation

From `web/`:

| Task | Command |
| --- | --- |
| Generate a Drizzle SQL migration from `schema.ts` | `pnpm db:generate` |
| Apply migrations (what production runs) | `pnpm db:migrate` |
| Generate web SVGs/icons + Swift tokens/art/xcassets | `pnpm art` (`pnpm art --preview <dir outside repo>` to inspect) |
| Generate Swift protocol types from TypeScript sources | `pnpm protocol:swift` |
| Generate Swift parity fixtures (`protocol.json`, `display.json`, `art.json`, `session.json`) | `pnpm ios:fixtures` |
| Regenerate RFC 9605 SFrame test vectors from RFC text | `node scripts/sframe-vectors.ts rfc9605.txt` |

## 8. Conventions and invariants

### Porting from RiverMind Poker

`/Users/sawyer/github/rivermind-poker` is the source reference for HollerKey's infrastructure. When porting any subsystem:

- **Never copy poker-specific coupling.** Generalize `table` → `room`, `seat` → `member` (with MLS leaf + `publicRef`), `player` → `guest`, `tableId` → `roomId`, `tableView` → `roomState`, and `/seats` → `/members`.
- **Fresh domain separators everywhere.** Never reuse RiverMind's strings or identifiers:
  - Session cookie: `hk_session` (HMAC prefix `session:s1:`).
  - Voice key derivation: `HMAC-SHA256(site_secret, "hollerkey voice token key v1")`.
  - Voice token format: `v1.<room>.<member>.<publicRef>.<expires>.<nonce>.<hmac>` (HMAC prefix `voice:v1:`).
  - `/members` sync HMAC prefix: `voice-members:v1:<time>:<body>`.
  - MLS external sender credential: `"hollerkey-voice"`.
  - Room safety code PBKDF2 salt: `"HollerKey room safety code 1"`.
  - Room Secret (`psk.ts`): PSK id `hollerkey-room-psk-v1:<room>`; HKDF salts `"HollerKey room secret link 1"` and `"HollerKey room secret passphrase 1"`; passphrase PBKDF2 salt `"HollerKey room passphrase 1:<room>"`.
  - iOS debug URL scheme: `hollerkey-test://`.
  - nftables table: `inet hollerkey_voice`.
- **Preserve every upstream license notice** for code/vectors/wordlists carried over (`RFC9605.txt`, `ts-mls.txt`, `python-mnemonic.txt`, `web-noise-suppressor.txt`) in `licenses/` and `README.md`.

### Database

- Drizzle schema (`web/src/lib/server/db/schema.ts`) and `web/drizzle/` are the sole schema source. Keep columns in database order, preserve constraint names, and keep table names unqualified: they live in `app` on `ubuntu-vm` via `search_path`. Strip `"public".` if `drizzle-kit generate` inserts it on foreign keys.
- Never edit an applied migration's SQL.
- Every migration must be backward-compatible with the currently serving release (expand-and-contract): add tables, nullable/defaulted columns, and indexes first; drop or rename only in a later release after no running server reads the old shape.
- **Ephemeral room invariant (D-6):** an Ephemeral ("Burn-on-Empty") room writes **zero rows** to PostgreSQL (no room row, no invite row, no member history). Verify this in DB tests.
- Every PG pool comes from `createPool`, which attaches a `pool.on('error')` listener logging only the error code, never the message (which can contain connection strings).
- Read stored timestamps with `extract(epoch …)::float8` (`epochOf`) so PostgreSQL microseconds survive to JSON.

### The TypeScript room server and API

- `/api/*` is handled by the Node server ahead of SvelteKit (`web/server/api.ts`), never by SvelteKit `+server.ts` routes: SvelteKit 3's CSRF check cannot be disabled and rejects non-browser clients (such as the iOS app sending no `Origin`) and loopback dev proxies. `api.ts` runs its own strict `originAllowed()` check. The server always serves the API and `/ws` (there is no switch to turn them on); only a release candidate leaves them unanswered.
- `web/src/lib/protocol-v1.ts` holds only what the server serves: each step adds its messages there, their runtime schema in `src/lib/server/api/protocol.ts` (the `Checks` type fails `pnpm check` if the two drift), and their prose in `docs/protocol.md`, in the same commit as the code that answers them. Keep the file to type declarations, alphabetical, one union per line, so the Swift generator can read it. A new field of a request body that a built app does not send is optional there (`lobby?: boolean`, with `Required<…>` in `Checks`): the generator makes it a Swift optional left out when nil, so the app's recorded session (`app-sessions/build-<n>.json`) stays what that build sends (P2.4).
- A guest's id never leaves the session cookie: HTTP bodies, socket messages, voice tokens and logs name a guest by `publicRef` alone.
- `/healthz` returns `{"status":"ok","revision":"<commit>","database":"ok"}` (or `503` on failure) with `cache-control: no-store`. Deploy checks `revision` against the deployed commit.
- A release candidate (`HOLLERKEY_CANDIDATE=1`) starts beside the live server against the same database. It must **never** restore, mutate, or close live rooms: it only checks database connectivity, persistent-room restorability, and `/healthz`. It never calls `Runtime.start()` (which finishes half-done burns and removes expired guests) and never reads or creates the secret file. Add each new read-only check to `candidateChecks` in `runtime.ts`.
- Every room state mutation goes through a per-room serialized queue (`RoomRunner.change`), never bare concurrent mutations. Broadcast state changes only after the mutation settles.
- `/ws` pings every socket every `15_000 ms` (`PING_MS`) and terminates any socket that misses a pong, cleaning up its room membership and floor-control lock immediately. Binary frames on `/ws` close with `1003`.
- **Rooms (`web/src/lib/server/room/`, P2.1).** `Rooms` holds every running room; an ephemeral room and its invites live there alone, and only a Persistent Channel reaches the `RoomStore`. A room *admits* its maker and whoever joins through an invite; only an admitted guest joins again by the room's id, and a burned guest is never admitted again. Never await the voice service inside a room's queue: `#tell` hands `Voice.update` the list without waiting, since `Voice` keeps each room's lists in order and a voice service that is away must hold up no room. Write to the store before mutating the `Room` inside a change, so a failed write leaves it as it was.
- **Moderation (`room/room.ts`, `rooms.ts`, P2.4).** The host is held explicitly (`Room.#host`): the maker at first, whoever has been in longest when the host goes, the maker again on return unless they handed it on; a Persistent Channel knows its maker after a restart by `hostKey(room, guestId)` alone (`rooms.host_token_hash`). Someone waiting in the lobby is in `Room.waiting`, tracked by socket but never in `#memberOf`, the voice list, or a voice token; anything that makes them a member goes through `Room.join`, which absorbs their knocking sockets, so nobody is ever both. `races.spec.ts` checks these invariants under random concurrency (`HOLLERKEY_RACE_SEEDS=200` for a longer hunt).
- **The floor (`room/floor.ts`, P2.3).** A Walkie-Talkie channel's floor changes only inside the room's runner, like every other room mutation; `Rooms` arms the holder's transmission timer from the listener (`#timeFloor`) and ends a turn only if that turn still holds the floor. The floor belongs to the socket that claimed it: that socket closing, a leave or a burn frees it. A claim's answer (`floor.granted`/`floor.busy`) goes to the asking socket inside the change, before the floor's new state reaches everyone. Host-only actions refuse with `not_allowed`.
- **Constant-time invite matching:** Look up active invite codes and short spoken codes by the SHA-256 of the code (`inviteHash`, `invite:v1:`), never the code itself, and compare the found hash with `sameText`. Return generic `404` for nonexistent, expired, revoked, or locked-out invites without leaking room existence.
- **Network keying (`networkOf`):** Key rate limits, safety reports, and abuse thresholds by IPv4 address and IPv6 `/64` prefix, hashed with a keyed/ephemeral secret (`Site.network()` / `networkTag`); not even an in-memory limiter is keyed by an address as text. Never log raw client IPs.
- **Errors in logs:** log a failure by its error name and code only (`serveApi`, the pool, the daily tidy). An error's message can carry a connection string.
- **Guest burn / deletion (`DELETE /api/guest`):** Immediately clears `hk_session`, closes all `/ws` sockets, removes the guest from every active room (triggering `/members` push + MLS `Remove`), and erases all DB rows referencing the guest cleanly.

### End-to-end encrypted voice and walkie-talkie

Every invariant below was earned the hard way in RiverMind Poker; do not regress a single one:

- **Zero unencrypted fallback (D-2).** No frame ever leaves a transform unmodified. Sealing and opening go through `KeyStore` (`sframe.ts` / `SFrame.swift`) alone: a frame that cannot be sealed is dropped (`unsent`), and an invalid frame is dropped under its refusal counter (`malformed`, `unknown-key`, `stale-epoch`, `wrong-sender`, `tampered`, `replayed`, `empty`). Gate joining voice on transform capability (`canEncryptFrames()`).
- **Non-extractable keys.** Import each epoch's 16-byte SFrame base key (`MLS-Exporter("SFrame 1.0 Base Key", "", 16)`) into WebCrypto as a non-extractable `HKDF` `CryptoKey`, zero raw bytes immediately (`bytes.fill(0)`), and derive AES-128-GCM `CryptoKey`s with single usage (`["encrypt"]` OR `["decrypt"]`, never both). `deriveBits` on keys is for RFC 9605 test vectors only.
- **SFrame KID layout (`LAYOUT = { epochBits: 4, senderBits: 8 }`).** Supports 256 leaf indices (`0..255`) and 16 epoch slots (`0..15`) in a 2-byte minimal big-endian KID: `kid = (senderLeaf << 4) | (epoch & 0x0f)`. Decoder strictly rejects non-minimal RFC 9605 headers (`malformed`). Anti-replay window: `REPLAY_WINDOW = 128` counters, updated only after AEAD authentication succeeds. Bind every receiver transform to its expected `leaf` so the SFU cannot swap sender streams (`wrong-sender`).
- **RFC 9605 test vectors.** `sframe-vectors.json` is generated from RFC 9605 Appendix C (`node scripts/sframe-vectors.ts`); never edit by hand, keep KIDs and counters as 64-bit hex strings. Verify in Node, all three browsers, and Swift (`SFrameTests`).
- **MLS (RFC 9420 `0x0001`) rules:**
  - `ts-mls@1.6.4` MUST carry `web/patches/ts-mls@1.6.4.patch` (length-prefixed `external_pub`, vector `external_senders`, filtered-direct-path commit secret derivation) so web and Rust `mls-rs` share groups. Always import `ts-mls` by subpath (`ts-mls/createCommit.js`), never `'ts-mls'` root (which tries to load undeclared `@noble/hashes` and breaks under pnpm).
  - Never call `joinGroupExternal` with `resync: true` when the signing key may not exist in the tree (`ts-mls@1.6.4` hangs forever). Reloaded clients join as newcomers with a fresh key, and the delivery service closes the old socket (`4409`) and proposes removing the stale leaf.
  - A `ts-mls` state is immutable; never mutate in place. Member state advances only through `Member.receive` after the delivery service accepts a commit (`commit`/`join` return candidates; losing candidates on `epoch-taken` are discarded).
  - MLS proposals die when the epoch advances. After every accepted commit, the voice service re-proposes all still-pending `Remove` proposals (`Delivery.submit`) and sends pending proposals to every newcomer.
  - Strict filtering in BOTH `group.ts` and `ios/mls/src/lib.rs`: accept only (1) `Remove` proposals signed by `External(0)` (the service key), (2) member commits carrying ≥1 such `Remove` and nothing else, (3) newcomer external commits carrying solely `ExternalInit`. With a Room Secret, (2) and (3) also carry exactly one PreSharedKey proposal (external, the room's id, a 32-byte nonce); without one, no commit may carry a PSK. `ts-mls`'s `joinGroupExternal` takes the PSK through the patch's `externalPsks` argument. Enforce `external_senders` contains solely the service key.
  - `ios/mls/src/lib.rs` must stay rule-for-rule identical to `group.ts`. Any change lands in both in the same commit and passes `pnpm voice:mls`.
  - Keep MLS working group test vectors fetched at a pinned commit and verified by SHA-256 (`mls-vectors/source.json`), never committed directly (upstream states no license).
- **Optional `#k=` Room Secret (External PSK).** The URL fragment `#k=<base64url>` is parsed exclusively in the browser/app and **never** transmitted in HTTP requests, query strings, WebSocket messages, logs, or analytics. Derive the RFC 9420 External PSK ID & secret locally (via HKDF over room ID + fragment secret or stretched spoken passphrase) so both `ts-mls` and `mls-rs` bind it into every epoch's key schedule.
- **Chunked Safety Code derivation.** Never run a single long WebCrypto call during live audio: browsers serialize WebCrypto on one queue, so one 50 ms PBKDF2 call stalls Firefox audio playback. Stretch the MLS `epoch_authenticator` in **60 chained rounds × 10,000 PBKDF2-SHA256 iterations** (`voice-code.ts`) using salt `"HollerKey room safety code 1"`, producing 4 BIP-39 words (44 bits).
- **Stranger hold order.** `EpochKeys` must receive the authoritative room roster (`EpochKeys.members`) BEFORE advancing an epoch, or a client treats its own leaf as a stranger. Any leaf not in the roster (after `DEPARTURE_GRACE_MS = 3000 ms` for recent leavers; `0 ms` for never-admitted strangers) immediately calls `KeyStore.hold(true)` (halting outbound frames) and auto-opens the safety alert.
- **Privacy on the wire & in logs:**
  - Strip `urn:ietf:params:rtp-hdrext:ssrc-audio-level` from `routerRtpCapabilities` and reject any `produce` referencing it (`not-allowed`). Compute speaking rings locally after SFrame decryption.
  - The voice service logs only counts, durations, and error codes — never room IDs, invite codes, handles, tokens, or IP addresses (enforced by regex redaction in `log.ts` and tested by `service.spec.ts`).
  - The voice service holds only the derived `voice-key` (`/var/lib/hollerkey/voice-key`), never the session secret, and tokens carry `publicRef`, never `guestId`.
- **Voice service reliability & lifecycle:**
  - Every room operation runs through the room's `serial` queue (`service.ts`).
  - Close a departing member's consumers before broadcasting `left` (mediasoup's `producerclose` fires later).
  - Close a room the instant its last member leaves — and close one opened for a rejected `hello` — so empty rooms never leak capacity.
  - Multi-worker mediasoup pool: pin each room to one worker (least-loaded selection); on worker crash, replace the worker in-process (up to `MAX_DEATHS = 3` in `60_000 ms`), close affected rooms with `1012` so clients rejoin cleanly, and exit only if no worker can start.
  - Re-send `/members` updates from `hollerkey-web` with exponential backoff (`1s → 30s`) until `204` or superseded, so a voice restart never drops a kick/block/departure.
  - Bundle `build/voice/` standalone (`vite.voice.config.ts`) sharing zero chunks with the web server, with the ESM `__dirname`/`__filename` banner and copied `mediasoup-worker` binary (`MEDIASOUP_WORKER_BIN`), so `update.sh` restarts `hollerkey-voice` ONLY when `build/voice/`, the unit, or `voice-key` changed.
  - The keyless SFU tap listener exists **only** in `voice/check/tap-server.ts` and is never bundled into production.
- **Browser audio pipeline:**
  - Keep `sframe.ts`, `sframe-transform.ts`, and `sframe.worker.ts` free of `#lib` imports and non-erasable TypeScript (use relative `.ts` paths) so workers, check pages, and Node run them directly.
  - Produce with `stopTracks: false` so reconnecting a `VoiceSession` doesn't kill the user's microphone track. Reconnect on WebSocket close `1005` as well as `1012` (Playwright WebKit maps `1012` to `1005`). Give up with client-local `4504` (`unreachable`) after 2 consecutive sessions that never connect media.
  - **Chromium AEC loopback:** Detect Chromium via `navigator.userAgentData` (never `navigator.userAgent`). Route the Web Audio mix through a local WebRTC loopback pair patched to stereo 256 kbps, **10 ms frames** (`forLoopback`), `jitterBufferTarget = 0`, into an `<audio>` element (`setSinkId` supported).
  - **RNNoise WASM:** Configure **1 channel explicitly** on `RnnoiseWorkletNode` (default 2-channel mixdown halves speech amplitude by 6 dB). Import `denoise.ts` dynamically so Node and non-voice routes never evaluate `AudioWorkletNode`. Set `assetsInlineLimit` so Vite never inlines AudioWorklets or `.wasm` as `data:` URLs blocked by CSP.
  - **Playback's audio elements** (ported from RiverMind `bebbdeb`, which two real iPhones found): every `<audio>` element `Playback` makes is in the page (`elementFor`: hidden, `playsinline`, appended to `document.body`) and removed when its voice or the room goes; a remote track's `unmute` plays a paused element again; and an `AudioContext` in WebKit's `'interrupted'` state counts as held and is asked to resume at once while the page is shown. Never make a detached `new Audio()` for a voice. The room page's controller watches the hardware microphone track (`mic.raw`) for `ended`, never `mic.track`, which is the processing's own and never ends.
  - **Walkie-Talkie Floor Control & Earcons:** Floor acquisition/release (`floor.claim`, `floor.release`, `floor.granted`, `floor.busy`, `floor.revoked`) runs on the room server with a hard transmission timer (configurable, default 60 s) so a dropped connection or stuck key never deadlocks a channel. Synthesize all radio earcons (mic click, Roger Beep, busy tone, chimes) locally from PCM/Web Audio oscillators — never transmit earcons over the network.

### Client, CSP, Styles, and Art

- **Strict CSP:** `default-src 'self'`, `style-src 'self'`, `script-src 'self' 'wasm-unsafe-eval'` (sole loosening, for RNNoise), `img-src 'self' data:`, `connect-src 'self'` (+ per-request `ws(s)://` host in `hooks.server.ts`), `object-src 'none'`, `frame-ancestors 'none'`. `pnpm build` runs `check-inline-code.js` and fails on any inline script/style or `style="..."` attribute. Animate with CSS classes, never Svelte runtime JS transitions that inject inline styles.
- **Caddy CSP trap:** Caddy must **never** set CSP on HTML or asset responses from Node (only on `/api/*`, `/ws`, `/voice`, and Caddy error pages). Node omits CSP on 304, and Chromium overwrites cached CSP with a 304's headers, which would strip SvelteKit's script hash and blank the page on reload.
- **Path-only WebSocket matchers in Caddy:** Match `/ws` and `/voice` by path alone, never on `Upgrade: websocket` (HTTP/2 WebSocket handshakes lack an `Upgrade` header).
- **SSR vs CSR & privacy:** Public info pages (`/how-it-works`, `/security`, `/privacy`, `/terms`, `/self-host`, `/support`) use `export const ssr = true` and read no `window`/socket; console and room pages (`/`, `/r/[code]`, `/settings`) are client-rendered. Invite links (`/r/*`) ALWAYS return `X-Robots-Tag: noindex`, `<meta name="robots" content="noindex">`, and generic OpenGraph tags so messaging apps never leak room details. A public page is an entry in `src/lib/site/pages.ts` (title, description, canonical address; the sitemap and `pages.spec.ts` read it) with a route whose `+page.ts` sets `ssr = true`; a fact a policy page states lives in `policies.ts`, held to the code by `policies.spec.ts`. The console's head is written by the server (`serverHead`), since a link preview never runs its script.
- **The service worker (P3.5)** lives in `src/service-worker/` with its own `tsconfig.json` (SvelteKit 3: `$app/service-worker`, `$app/manifest`, `$app/env`; `pnpm check` type-checks it). It keeps the offline notice and its files alone and answers from them only when the network fails: never cache a page, a room or an API answer (D-3, D-6). `voice-files.js` lists it under `page`, since it sees every page load.
- **Routes and navigation:** pages import `#lib/...` (the package's `imports`), never `$lib`. Every `href` and `goto` goes through `resolve()` from `$app/paths` (eslint `svelte/no-navigation-without-resolve`); a link carrying a `#k=` Room Secret appends the fragment to a resolved path under a one-line disable that says so.
- **Svelte 5 reactivity pitfall:** Build `#each` arrays in `<script>` with `$derived`, never inline (`Array.from(...)`) in the template. Never name a component variable `state` (collides with `$state`).
- **Thumb-safe mobile ergonomics:** On phones (`100svh`), the Transmit/PTT key and primary Mute/Deafen controls occupy fixed coordinates that **never shift** when speakers join, raise hands, or key up. Never run an infinite CSS animation using `transform` (breaks both finger targets and Playwright click stability) — animate color, opacity, or box-shadow glow only.
- **Tailwind CSS 4 rules:** One utility per property on an element; never emit conflicting utilities in a class string. Remember Tailwind layers (`preflight < base < components < utilities < unlayered <style>`). Write explicit values when exact matching matters (`bg-[rgb(12_13_21/0.94)]`, `[box-shadow:…]`). Dim text with a high-contrast palette token, never `opacity` (axe fails contrast). Name ARIA groups with `aria-label`, never `aria-labelledby` (crashes Firefox in Playwright). Tailwind generates only the classes it finds in `app.css`'s `@source` paths (`src/routes` and `src/lib/**/*.svelte`): a component anywhere else, or a class built from pieces at run time, gets no CSS (P3.4: a sheet's `absolute bottom-full` went missing and it sat in the flow, which only a bounding-box check in `voice.e2e.ts` caught).
- **Generated art (`pnpm art`):** Never edit files under `web/src/lib/art/`, `web/static/icons/`, `ios/HollerKeyKit/Sources/HollerKeyKit/Look/Tokens.swift`, `ArtLibrary.swift`, or `Assets.xcassets` by hand. Change the generators in `web/scripts/art/`, run `pnpm art`, and commit both.

### The native iPhone and iPad app

- **Swift 6 strict concurrency & warnings as errors.** Keep `HollerKeyKit`'s `swift-tools-version: 6.2` until CI's Xcode moves past 26.6. Both `HollerKeyKit` and `HollerKey` fail builds on any warning (including `@preconcurrency` warnings checked by `ios/test.sh`). Mark `XCTestCase` classes `@MainActor`.
- **Folder-synchronized groups.** Add Swift files to directories; never hand-edit `project.pbxproj` for files, and never commit a `DEVELOPMENT_TEAM`.
- **Forward-compatible decoding.** Decode every server message with open string unions (`known` / `isKnown`) and an `unknown` message case so a newer server never breaks an older app build in the wild.
- **Generated protocol & look.** Never hand-edit `ProtocolV1.swift`, `VoiceSignalling.swift`, `Tokens.swift`, `ArtLibrary.swift`, or `VoiceWords.swift` (the safety code's word list, written by `pnpm ios:fixtures`). Run `pnpm protocol:swift`, `pnpm art`, and `pnpm ios:fixtures`; Vitest fails while generated files or fixtures are stale.
- **Supported builds & session recordings.** Keep `AppBuild.number == CURRENT_PROJECT_VERSION` and record `web/src/lib/server/api/app-sessions/build-<n>.json` on every build that changes wire behavior. Never break any build `>= OLDEST_APP_BUILD`.
- **Self-hosted server support & security.** Release builds default to `https://hollerkey.com` and accept custom `https://` servers only (no plain HTTP, no `NSAppTransportSecurity` exceptions). Plain HTTP loopback (`HOLLERKEY_SERVER`) and `#if DEBUG` tone/vector hooks live strictly in `Debug-Info.plist` and `#if DEBUG`, verified absent from Release `.ipa` by `ios/release.sh`. Store each server's `hk_session` separately in Keychain (`kSecAttrAccessibleAfterFirstUnlock`, non-synchronizable) using an ephemeral `URLSession` with no cookie jar.
- **Native iOS audio engine from day one (`D-11`):** Skip any `WKWebView` `Voice.bundle` bridge; build directly on Swift `SFrame.swift` (`SFrameKeyStore`) + `HollerKeyMLS` (`mls-rs` XCFramework) + the native media transport chosen by `P5.3`'s spike + Apple hardware `VoiceProcessingIO` (no separate native RNNoise per `D-18`) + `AVAudioSession` (`UIBackgroundModes: ["audio"]`) + `CallKit` + headset button PTT + Action Button App Intents.
- **One owner of the phone's audio session** (RiverMind `bebbdeb`: two `AVAudioSession`s in one app, the host's `.playAndRecord` and its web view's, interrupted each other the moment remote audio played, and both iPhones left voice within a second of the second joining; every Simulator and cross-play check had passed, because the Simulator fakes the session). In HollerKey a single type makes every `AVAudioSession` call (`.ambient` out of voice, `.playAndRecord` in it); earcons, haptics and CallKit go through it and never set a category or activate the session themselves; the app embeds no web view that plays or captures audio. An interruption that begins stops sending and frees the floor but never leaves the room by itself. What only a real iPhone can show (two phones in one room, a phone call mid-room, AirPods, the lock screen) is never called verified from the Simulator: it is listed for the owner (`P5.6a`, `P6.3`).
- **A session before the socket** (P4.2, found in the Simulator after every unit test passed): the room server refuses a `/ws` handshake whose guest it has not made, so `RoomConnection` asks `POST /api/session` before the first socket of each room, as the page does before its own, and makes the guest again once when a socket says `unauthorized`. A test stand-in that answers sockets without sessions hides this; the replay tests' harness answers `/api/session` and counts it.
- **A SwiftUI view's `init` runs on every rebuild** (found by `ios/voice-crossplay.sh interruption`): `RoomView.init` makes its voice engine each time and `@State` keeps only the first, so a constructor with side effects on shared state (the audio session owner's callbacks) hands that state to an engine nobody uses. Claim shared state when the thing is used (`NativeVoice.claimOwner()` on join), never in `init`.
- **Hardware keyboard hold-to-talk:** Port RiverMind's `GCKeyboard` `TalkKeyReader.swift` (`GameController`), not `UIResponder` `pressesBegan`/`pressesEnded` (which misses presses in SwiftUI without focus).
- **Accessibility & XCUITest pitfalls:** Never put `.accessibilityIdentifier` on a plain root container (`Group`/`VStack`) without `.accessibilityElement(children: .contain)` — it clobbers child identifiers, a sheet's root included (P5.3's volume sheet: every child read `volume.ready`). Remember `LabeledContent` folds label + value into one XCUITest label. A `.frame(minWidth: 44, minHeight: 44)` outside a plain `Button` leaves only its words tappable (P4.3a's audit: the volume sheet's Done was 39 × 20): give it the kit's `SmallKey` style, whose face is the target. Never block the main thread preparing `AVAudioPlayer`/`AVAudioEngine` earcons — initialize audio engines off the main actor. Follow RiverMind's D-25/D-27 bar: verify VoiceOver labels, hit targets, and Reduce Motion without chasing max-text clipping audits or Simulator `<100 ms` `dyld_sim` first-frame gates.

## 9. Testing pitfalls

- **Playwright file arguments come before `--project`:** `--project` takes several values, so `pnpm e2e --project chromium e2e/x.e2e.ts` reads the file as a project name and fails. Write `pnpm e2e e2e/x.e2e.ts --project chromium`, or `--project=chromium`.
- **Browser globals inside `page.evaluate`:** never import a name that a page callback also uses as a browser global (`WebSocket` from `ws`): Playwright's transform rewrites the reference to the import, which does not exist in the page. Import it under another name (`WebSocket as NodeSocket`).
- **Sockets opened before an `await`:** attach `open`, `message` and `close` listeners in the same tick a socket is created. One created earlier and awaited later has already fired `open`, and the wait never ends.
- **Time-bounded waits:** Never wait solely by event-loop ticks; bound waits by wall-clock time as well as ticks so fast CI DB polls don't expire early.
- **The host's Vitest is slower:** `update.sh` runs Vitest on `ubuntu-vm` when CI has not yet passed the commit, beside the MLS suites, and a test that takes a second on this Mac can pass Vitest's 5 s limit there (P1.4's first deploy stopped so). Keep heavy tests lean (a newcomer joins from the service's latest GroupInfo: nobody else need apply its join) and give one that is heavy by nature its own timeout.
- **A test database another role touches:** on `ubuntu-vm` something under another role can be briefly connected to a Vitest clone, and the test role may end only its own connections, so `DROP DATABASE … WITH (FORCE)` is refused (`42501`; build run 23's deploy stopped so after every test passed). `dropTestDatabase` waits that out (`retryRefused`), and the global setup's clean-up warns and leaves a database it still cannot drop for the next run.
- **Playwright output isolation:** Each Playwright config (`playwright.config.ts`, `playwright.visual.config.ts`, `playwright.voice-check.config.ts`) uses its own `test-results-*` directory so concurrent configs don't delete each other's traces; never run two instances of the same config simultaneously. Keep `screenshots: false` on traces so WebKit doesn't time out in CI.
- **Browser engine audio quirks (`web/voice/check/browsers.ts`):**
  - **Firefox ICE on loopback:** Firefox ICE fails against a loopback-only SFU; always bind test `VOICE_LISTEN_IPS` to `127.0.0.1` **plus** the machine's first non-internal LAN IPv4 address. Relay tests (`relay.ts`) must also reach the SFU from a LAN address.
  - **Chromium fake mic on macOS:** `--use-fake-device-for-media-stream` causes `getUserMedia` to hang on macOS Playwright; inject a Web Audio synthesized tone on `darwin` Chromium.
  - **Playwright WebKit:** Linux WebKit lacks `RTCRtpScriptTransform` (skip transform tests on Linux); macOS WebKit needs explicit `microphone` permission, one browser instance per capturing peer, no `AudioContext` during capture, and maps WS close `1012` to `1005`.
  - **Headless Firefox in CI:** Without an audio device, `AudioContext.resume()` never settles; assert audio delivery via WebRTC inbound statistics instead of an analyser.
    The room checks skip what needs Web Audio there (`canRenderAudio`: the gate, RNNoise), and `Playback` falls back to `elements` after the click that asks it to play.
  - **Playwright WebKit on macOS rendered `Playback`'s graph** (mode `direct`, rings lit by analysers) on a page that captured through the mock microphone (P1.5), though RiverMind found a capturing page's AudioContext stalls; a check accepts either `direct` or `elements` there.
  - **Firefox's join-and-leave concealment (`sframe.check.ts`, inherited):** on macOS the `0 ms behind` case conceals 50 to 100 ms of audio about one run in four with no frame refused and no key waited for (RiverMind's checkout does the same), so it is Firefox's playback stalling around an epoch change, not the keys. CI's one retry absorbs it; a second failure in a row is a real one.
  - **`pnpm voice:load` on the shared host:** a worker that cannot keep up queues packets and its memory climbs past 500 MB within seconds. Size the shapes from the last figures in `docs/voice.md` (about 600 forwarded streams a core on `ubuntu-vm`) and never run one far past saturation there.
  - **Audio delay clocks:** Read latency timestamps inside an AudioWorklet's `process()` (`Date.now()`), never on the main JS thread.
  - **Measuring tones in decoded Opus:** Decode as one continuous stream (never reset decoder per 20 ms frame, which adds 50 Hz harmonics) and measure a non-harmonic test frequency (e.g. `733 Hz`) across ≥4 windows.
- **Unattended Simulator checks:** the Simulator control tool (taps, its screenshots) needs an attended session. An unattended run drives the debug build with launch variables instead (`HOLLERKEY_OPEN=<link>`, `HOLLERKEY_JOIN=<code or link>` or `=scan` with `HOLLERKEY_SCAN=<text>`, `HOLLERKEY_VOICE=silent`, `HOLLERKEY_SHEET=invite|settings` with `HOLLERKEY_INVITE_DO=…`, P4.3c) through `SIMCTL_CHILD_…` and reads `xcrun simctl io <udid> screenshot` (P4.2b). Joining voice still needs a tap.
- **iOS Simulator quirks:** `xcrun simctl openurl` answers a custom scheme with an "Open in HollerKey?" system dialog no tool here can tap; open a link in a check by hand with the debug build's `HOLLERKEY_OPEN=<link>` launch variable (`SIMCTL_CHILD_HOLLERKEY_OPEN=… xcrun simctl launch`), and in UI tests with `XCUIApplication.open`, which does not ask. But `XCUIApplication.open` ends the app and launches it again with the link (run 46539935217: "Termination requested by simulator host"), so a link handed to an app already running goes through `hand(_:)` (`XCUIDevice.shared.system.open`, then the system's Open). `HOLLERKEY_ONLY=<UI test class> ios/test.sh app` runs one class, to check a fix to it. A UI test's own guest on a room socket (`Guest`) keeps a read pending at all times, as `RoomConnection` does: one that read only while waiting for a message left the room about 37 s after joining on CI's runner (run 46562410446). The macOS iOS Simulator microphone emits silence; `#if DEBUG` voice UI tests inject a 48 kHz pulsed tone (`HOLLERKEY_VOICE_TONE`). Pass `-collect-test-diagnostics never` in `ios/voice-crossplay.sh` so `xcodebuild` doesn't spend 10 minutes collecting diagnostics after a pass. Uninstall the app before voice cross-play runs to clear saved local preferences.
- **App voice cross-play (`ios/voice-crossplay.sh`, first passing 2026-12-01):** the script uninstalls the app each run, so the first Join voice asks for the microphone; the test answers with `allowMicrophone()` (two elements match "Allow" on iOS 26: take `firstMatch`). An `XCUIDevice.shared.system.open` link's "Open in HollerKey?" dialog never came while the app was in voice: the audio hook goes through a Darwin notification (`audioEvent`). Someone else's callsign in a page's member strip is a `member-open` button, not a span. The app works its safety code out a moment after it is heard; a browser that moves the group on at once leaves it only the next code, so the browsers wait before WebKit leaves. Another project's jobs on this Mac pushed the load to 15–70 during the runs, and every mode still passed.
- **Visual baselines:** Capture "before" screenshots before editing (or from `git archive HEAD web` in a scratch directory). Finish CSS entrance animations (`document.getAnimations()`) before screenshotting hidden panes.

## 10. The live server

`https://hollerkey.com` runs on the owner’s `ubuntu-vm` under `/home/sawyer/github/ubuntu-vm-backup/docs/web-platform.md` (which wins over this file where they differ). DNS for `hollerkey.com` is already configured.

- **Ports (verify free on `ubuntu-vm` at `P0.4` before first bind):**
  - `hollerkey-web`: `127.0.0.1:4324` (`rivermind-poker-web` uses `4320`, `fieldcadence` uses `4322`)
  - `hollerkey-voice`: `127.0.0.1:4325` (`rivermind-poker-voice` uses `4323`)
  - `hollerkey-voice` media: `0.0.0.0:3479` UDP + TCP (`rivermind-poker-voice` owns `3478` UDP + TCP; already forwarded from the router through the Windows host to `ubuntu-vm`, `Q-1`; `P0.4` opens it in `ufw`)
  - Candidate deploy ports: `127.0.0.1:4400-4499` (ephemeral)
- **Fix-forward deploy (`deploy/update.sh`):** Mirrors RiverMind's 9-step pipeline — builds from `git archive` of `origin/main` as `sawyer`, checks GitHub CI via `deploy/ci-status.mjs` once, without waiting (skipping redundant Vitest once CI's `changes` and `quick` jobs passed, a `quick` skipped for a text-only push counting as passed when the same code passed earlier, unless `HOLLERKEY_DEPLOY_SUITES=always`, and running it on the host otherwise; agents never set `HOLLERKEY_CI_WAIT`), stages into `/srv/hollerkey.com/<UTC>-<sha12>` inside `with-deploy-lock`, dumps and migrates PostgreSQL, verifies web and voice candidates on `4400-4499`, swaps `current` atomically, restarts `hollerkey-web`, restarts `hollerkey-voice` **only** if `build/voice/`, its systemd unit, or `voice-key` changed, applies `hollerkey.com.caddy` via `caddy-apply` if changed, smokes `https://hollerkey.com`, and prunes old releases while keeping whichever release `hollerkey-voice` is currently running from. Never roll `current` back; fix forward.
- **Systemd sandboxing:** Both units run with `DynamicUser=yes`, `ProtectSystem=strict`, `ProtectHome=true`, `PrivateTmp=true`, `PrivateDevices=true`. `hollerkey-voice.service` adds `SystemCallFilter=@system-service`, `ProtectProc=invisible`, `ProcSubset=pid`, `PrivateUsers=yes`, `SocketBindDeny=any` allowing only `tcp:4325`, `udp:3479`, `tcp:3479`, and `ExecStartPre=+/usr/sbin/nft -f /srv/hollerkey.com/current/deploy/voice-firewall.nft` (capping TCP `3479` at 32 connections per IPv4 / IPv6 `/64` in its own `inet hollerkey_voice` table — never touching `ufw`, Docker, or Tailscale tables). After bumping Node or mediasoup, test real UDP+TCP calls and a worker SIGKILL under a scratch copy of the unit so `SystemCallFilter` never hides an `EPERM`.
- **Unit formatting invariants for `update.sh`:** Keep `HOST`/`PORT` on one `Environment=` line, media settings on one line, firewall on one `ExecStartPre=` line, and reference releases only through `/srv/hollerkey.com/current`.
- **Database & secrets:** `hollerkey` and `hollerkey_test` provisioned by idempotent `deploy/setup-database.sh` (4 least-privilege roles: `hollerkey_owner`, `hollerkey_migration`, `hollerkey_web`, `hollerkey_test`). Credentials in root-only `/etc/web-apps/hollerkey/{web,migration,test}.env`; session secret in `/var/lib/hollerkey/secret`; derived voice key in `/var/lib/hollerkey/voice-key`.
- **Host access:** `sawyer` on `ubuntu-vm` has no passwordless `sudo`; run host changes as `ssh root@ubuntu-vm` (a Tailscale SSH check may pause it). Deploy with `ssh root@ubuntu-vm bash /home/sawyer/github/hollerkey/deploy/update.sh` (the coordinating session's job, [section 4](#4-git); it never waits for CI); the checkout there is `sawyer`'s and only fetches.
- **First deploy of a new name:** Caddy obtains the certificate after `caddy-apply` reloads it, so the public site may take a minute to answer; `update.sh` step 9 waits up to three minutes before its public smoke.
- **No Caddy access log** for `hollerkey.com`: it would record visitors' addresses and invite paths (D-3). Caddy's runtime log still has its errors.
- **The host's backup knows the release layout.** `ubuntu-vm-backup`'s `config/applications.json` (`hollerkey-web`, a flat release) and `config/paths.txt` (the units, `/var/lib/hollerkey/`) must change with the release's entry points, units or state paths, pulled and pushed on `main` there, with `sudo bin/restore applications-verify` run before the next 07:30 UTC backup, which refuses to publish when the drill fails. The drill restores the last off-site snapshot and needs every configured application in it, so it cannot pass between adding an application and the next backup: then run the probe by hand as the drill would, against the live release, and check the next backup's log (P1.4).
- **Shared host rules:** Always wrap shared-state changes in `with-deploy-lock`, run git on the host as `sawyer`, change Caddy only through `caddy-apply`, set `COPYFILE_DISABLE=1` when copying from macOS, and never touch another site's files.

## 11. Security baseline

- Every client message is untrusted: validate schema, payload size (`≤64 KiB` on `/ws`, `≤32 KiB` on `/voice`, `≤16 KiB` on `/api/*` via Caddy), rate, and room authority. Reject cross-origin unsafe HTTP requests and WS handshakes (`403`).
- Session cookies (`hk_session`): HMAC-SHA256, `HttpOnly`, `SameSite=Lax`, `Secure` outside loopback.
- Voice key separation: `hollerkey-voice` receives only the derived `voice-key`, never the session secret. Voice tokens live `60 s`, bind to one room and member `publicRef`, and are single-use.
- Strict CSP (`script-src 'self' 'wasm-unsafe-eval'` only for RNNoise), `Permissions-Policy: camera=(), microphone=(self), geolocation=()` everywhere on web (web omits an in-tab camera QR scanner per `D-18`), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`.
- `#k=` Room Secret stays strictly client-side (URL fragment or in-memory passphrase), never sent over HTTP or WebSockets.
- Rate limits exist in the room server, voice service, Caddy, and `nftables`; keep all four layers intact.
- Both services believe `X-Forwarded-For` only from a loopback peer (`clientAddress`, `addressOf`). A proxy in front of them must reach them on loopback: on the host they share it, and in the Docker kit they run in Caddy's network namespace (`network_mode: service:caddy`, P6.1). Behind a proxy on another address every visitor would share one rate-limit bucket.
- Secrets never enter Git. They live only in root-only host files or local untracked env files.

## 12. Repository boundaries

- Preserve GPL-3.0-or-later (`LICENSE`), the App Store section 7 permission (`licenses/App-Store-permission.txt`), credit to RiverMind Poker's voice infrastructure lineage, and every third-party license notice in `licenses/`.
- Never add a third-party library, font, art asset, audio sample, or binary without recording its exact version and license in `licenses/`.
- Keep generated artifacts, measurements, and build outputs (`artifacts/`, `web/build/`, `*.xcframework`) out of Git.

## 13. Documentation

| File | What belongs there |
| --- | --- |
| [BUILD.md](BUILD.md) | Phases, steps, acceptance criteria, evidence, decisions (`D-n`), open questions (`Q-n`), handoff log |
| `docs/build-history.md` | Finished steps, closed phases, and older handoffs moved out of `BUILD.md` word for word. **Do not read it** unless asked or following a link; paste at its marker line, newest first |
| `docs/roadmap.md` | High-level product direction and phase ordering rationale |
| `docs/upstream.md` | The last reviewed RiverMind Poker commit and a ported/skipped/deferred line for each relevant commit since (`scripts/upstream-check.sh`, [section 2](#2-session-workflow)) |
| `CONTRIBUTING.md` | Local setup, PostgreSQL setup, testing, iOS build/release, and deployment procedures |
| `docs/voice.md` | Threat model, SFrame + MLS + External PSK spec, safety code, RNNoise/playback, SFU sizing, and measured benchmarks |
| `docs/protocol.md` | Room control protocol v1, HTTP API, invite formats, floor-control state machine, and voice signalling v1 |
| `docs/design.md` | Hardware console visual kit, tokens, accessibility rules, earcon synthesis, and responsive layouts |
| `docs/ios.md` | Native iOS/iPadOS architecture, native audio engine, CallKit, Action Button, and App Store privacy answers |
| `docs/self-hosting.md` | Self-hosting HollerKey on Docker Compose or Linux systemd + Caddy |
| `docs/images/` | The screenshots `README.md` shows: the console, a Walkie-Talkie channel on a phone and a desktop, and the design kit, captured from the built site at twice the pixel density. Take them again when those screens change |
| This file (`AGENTS.md`) | Durable conventions, verified commands, and recurring pitfalls |

Write plainly, in short sentences. Update this file at the end of a session when you discover a durable convention, verified command, or recurring pitfall; put session status and temporary workarounds in `BUILD.md`.

## 14. Toolchain

Pin every version exact (`saveExact: true`, `engineStrict: true`, `--frozen-lockfile`, `--locked`). Install only from lockfiles. Baseline versions match the `ubuntu-vm` host platform contract from RiverMind Poker:

| Tool | Version | Where pinned |
| --- | --- | --- |
| Node.js | `26.13.1` | `web/.node-version`, `web/package.json` (`engines`), `/opt/node-26` on `ubuntu-vm` |
| pnpm | `12.18.0` | `web/package.json` (`packageManager`), `web/pnpm-workspace.yaml` |
| SvelteKit, Svelte | `3.4.0`, `5.58.1` | `web/package.json`, with `@sveltejs/adapter-node` `6.0.5` |
| Tailwind CSS | `4.3.5` | `web/package.json` (`@tailwindcss/vite`) |
| TypeScript, Vite, Vitest | `6.0.3`, `8.3.8`, `5.1.1` | `web/package.json` |
| Playwright, axe | `1.65.1`, `4.14.1` | `web/package.json` (Chromium, Firefox, WebKit) |
| Drizzle ORM, drizzle-kit, pg | `0.45.4`, `0.31.11`, `8.23.1` | `web/package.json` |
| ws | `8.23.0` | `web/package.json` |
| mediasoup, mediasoup-client | `3.32.2`, `3.26.0` | `web/package.json` (`allowBuilds: mediasoup`) |
| ts-mls | `1.6.4` + RFC 9420 patch | `web/package.json`, `web/patches/ts-mls@1.6.4.patch` |
| @sapphi-red/web-noise-suppressor | `0.4.1` | `web/package.json` (RNNoise WASM) |
| Rust, mls-rs, mls-rs-crypto-rustcrypto | `1.99.1`, `0.58.0`, `0.24.0` | `ios/mls/rust-toolchain.toml`, `ios/mls/Cargo.toml`, `Cargo.lock` |
| PostgreSQL | `18` | Host cluster on `ubuntu-vm`, `postgres:18` in Linux CI, Homebrew `postgresql@18` in macOS CI |
| Xcode, Swift | `27.2` / Swift `6.4` local; `26.6` / Swift `6.2` CI | CI `DEVELOPER_DIR`, `swift-tools-version: 6.2` in `Package.swift` |
| iOS / iPadOS | `26.0+` | `IPHONEOS_DEPLOYMENT_TARGET`, `TARGETED_DEVICE_FAMILY = "1,2"` |

Look up current documentation rather than relying on memory ([section 15](#15-context7-documentation-lookup)).

## 15. Context7 documentation lookup

Use Context7 MCP whenever working with a library, framework, SDK, API, CLI tool, or platform service — including familiar ones (SvelteKit, Tailwind 4, Drizzle, mediasoup, `ts-mls`, `mls-rs`, SwiftUI, CallKit, WebRTC). Prefer Context7 to web search for library docs.

1. Call `resolve-library-id` with the library name and topic unless an exact `/org/project` ID is known.
2. Select the best match by exact name, description relevance, source reputation (High/Medium), and benchmark score.
3. Call `query-docs` with a specific question; query distinct concepts separately.
4. Implement and answer directly from the fetched documentation.
