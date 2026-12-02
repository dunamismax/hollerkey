# Upstream: RiverMind Poker

HollerKey's voice, crypto, server, deploy, test and CI foundation came from the owner's RiverMind Poker (`/Users/sawyer/github/rivermind-poker`), which keeps changing. This file records how far HollerKey has reviewed it, and what became of each relevant commit, so a fix or a hard-won pitfall there is not missed here.

**Last reviewed:** `36ba12f` (2026-12-02, "Play LBR against the searching heads-up bot (P5.8)").

## How to check

During **Orient** (AGENTS.md section 2), from the repository root:

```sh
scripts/upstream-check.sh
```

It reads the RiverMind checkout beside this one (`RIVERMIND_DIR` names another) and lists every commit after **Last reviewed** that touches a path HollerKey inherited (the voice and crypto stack, the server skeleton, deploy, the test harness, CI, the app's API and build scripts, `AGENTS.md` and `CONTRIBUTING.md`), with the paths it touched, then the remaining commits by subject alone. It changes nothing in either repository and never fetches; run `git -C ../rivermind-poker fetch` first if that checkout may be behind.

For each listed commit, add a line below, newest review first: its short hash, subject, and one of

- **ported**: HollerKey has it now, with the HollerKey commit or step (`P1.4`) that carries it;
- **skipped**: it does not apply here, and why in a few words (poker only, a RiverMind host detail);
- **deferred**: it applies, but to a step not built yet; name the step, and add a line to that step in `BUILD.md` when it matters there.

A commit outside the inherited paths needs a line only when it carries something HollerKey should mirror, such as a process step in RiverMind's `BUILD.md`. Then move **Last reviewed** to the newest commit you triaged and commit this file with the work it caused, or alone. When nothing is listed, move **Last reviewed** forward anyway and skip the ledger line.

## Ledger

### Reviewed 2026-12-02: `3296d94`..`36ba12f`

| Commit | Subject | Outcome |
| --- | --- | --- |
| `36ba12f` | Play LBR against the searching heads-up bot (P5.8) | **skipped**: poker bot LBR evaluation; its `AGENTS.md` line names bot commands alone. |

### Reviewed 2026-12-02 (owner's request: "voice features and code"): `4fda152`..`3296d94`

No commit in the range touches RiverMind's voice or crypto code (`web/src/lib/voice/`, `web/src/lib/server/voice/`, `web/voice/`, `ios/mls/`, the kit's `Voice/`): it is Phase 9's Rust port of the poker bots, app builds 9 and 10, and tracker entries. 27 of its 52 commits touch inherited paths, all through `AGENTS.md`, `CONTRIBUTING.md`, CI and the deploy scripts.

| Commit | Subject | Outcome |
| --- | --- | --- |
| `249f30b`, `d3122b9` | Port the last Python to Node and jq (P7.8); delete Python's engine, the last Python (P9.3c) | **ported** (this review): `deploy/ci-status.py` is `deploy/ci-status.mjs`, plain Node with no packages, HollerKey's rules unchanged (`changes` and `quick`, a skipped `quick` taken from the nearest earlier run within five parents), held by the same `web/scripts/ci-status.spec.ts`; `update.sh` runs it with `node-26` and counts migrations with `node -p`; `smoke.sh`'s `/healthz` check is Node; `ios/simulator.mjs` finds the app scripts' simulator and newest runtime (`ios/test.sh`, `ios/voice-crossplay.sh`). No `.py` file and no `python3` call is left. **Skipped:** RiverMind's `ci-changes.mjs` (HollerKey's is shell) and its `earlierRun` lookup by one listing (HollerKey keeps its parent walk). |
| `977251f`, `423d005` | Ship app builds 9 and 10 (P5D.17) | **deferred** to `P7.1` and `P7.3` (a line added to `P7.1`): `ios/appstore.mjs` (from `appstore.py` in `249f30b`) sets the listing, screenshots and build and submits through the API key, never Xcode's accounts; the first App Store build raises `OLDEST_APP_BUILD` to itself and retires the TestFlight recordings. **Skipped:** the Smart App Banner and poker recordings. |
| `bad27f5` | Serve the champions' bundles from mapped files (P9.3a) | **skipped**: poker bots. |
| `38c697e`, `5964f81`, `0c2bfaa` | The owner's decisions D-29 to D-31 | **skipped**: RiverMind's release order. HollerKey's App Store release stays under its own `D-15`. |
| the rest | Phase 9 Rust (`P5.8`, `P9.2`, `P9.3*`), deploy records | **skipped**: poker only. |

**`bebbdeb`'s real-iPhone result** (open since the 2026-11-30 review): **it held.** RiverMind's owner ran the consolidated sitting on TestFlight build 8, which carries `bebbdeb`, on real iPhones (cellular voice in the app and Safari, AirPods, a phone-call interruption, background and rejoin) and reported it all working on 2026-12-01 (its `P5D.16`). So one owner of the phone's audio session, and an interruption that never leaves by itself, are proven on hardware there. HollerKey still checks its own native engine on two iPhones (`P5.6a`, `P6.3`). RiverMind recorded no UDP-or-TCP result.

### Reviewed 2026-12-01 (run 23): `162550f`..`4fda152`

| Commit | Subject | Outcome |
| --- | --- | --- |
| `878a4e9`, `4fda152` | Add the Rust core: engine and memory-mapped bundle reader (P9.3); port the heads-up blueprint policy to Rust (P5.8) | **skipped**: the poker engine's Rust core and its `rust` CI job; the CI, `AGENTS.md` and `CONTRIBUTING.md` lines name its crate and parity checks alone. |

### Reviewed 2026-12-01 (run 22): `8571c36`..`162550f`

| Commit | Subject | Outcome |
| --- | --- | --- |
| `af46c07` | Publish the heads-up champions' LBR and AIVAT reports (P9.1) | **skipped**: its `AGENTS.md` lines name the poker bots' evaluation commands. The other four (`63cd75c`, `f4e9c08`, `aa0bdd1`, `162550f`) are bot evaluation alone. |
| `a262910`, `e118bd5` (reviewed before) | The owner's counts; the restore drill | **ported** in `P6.2` (build run 22): `server/admin.ts`, `build/counts.js`, the voice service's `/counts` tally, `deploy/restore-drill.sh` (the release read back as a candidate instead of RiverMind's moderation commands). |

### Reviewed 2026-11-30 (run 14): `6042193`..`a68e30e`

| Commit | Subject | Outcome |
| --- | --- | --- |
| `a68e30e` | Ship the notices of every package the pages bundle (P7.7) | **deferred** to `P7.2`'s licence audit (a line added there): `pnpm notices` writes every bundled package's notice to `licenses/browser-packages.txt`, served as `/third-party-notices.txt`, and a client build fails on a package it does not list. HollerKey's app has no web page in it (`D-11`), so only the site's bundle applies. |
| `6e88146` | Load-test a staging copy of the site on ubuntu-vm (P7.3) | **deferred** to `P6.4` (a line added there): its control-plane load check runs against a staging release on a candidate port, never the live service. |

### Reviewed 2026-11-30 (run 12): `e118bd5`..`6042193`

| Commit | Subject | Outcome |
| --- | --- | --- |
| `34cf246` | Fix the first ios-ui run's UI test failures and add P7.7's fold-ins | **deferred** in part to `P4.3a`'s `LayoutUITests`: the `reveal` helper (scroll until a row stands whole between the bar and the home-indicator strip, since XCUITest taps a visible sliver) for the first HollerKey UI test that taps a row near the bottom; HollerKey's waits are already 30 to 60 s. **skipped**: the moderation counts (HollerKey keeps no such counts) and the web manifest (`P3.5`'s PWA has its own). |
| `e2f02f6` | Rewrite the README with screenshots | **skipped**: HollerKey's README was rewritten the same way in `b9d4e7c`. |

### Reviewed 2026-11-30 (run 11): `31a1977`..`e118bd5`

| Commit | Subject | Outcome |
| --- | --- | --- |
| `e118bd5` | Verify backups with a restore drill and a live mid-hand restart (P7.2) | **Deferred** to `P6.2`: `deploy/restore-drill.sh` (restore the latest off-site dump onto a scratch database, migrate, have the release read it, drop it) is the site's own half of "verified backups"; HollerKey's persistent channels are its only rows. The live restart test's locator fix is poker-only. |
| `fc7b9e8` | Review table voice for the security review (P7.5) | **Deferred** to `P6.5`: RiverMind's `docs/security-review.md` voice section (tokens, member lists, limits, MLS delivery rules, the inherent limits of group keys and the in-memory token ledger) is the checklist to hold HollerKey's voice service to there. No code finding upstream. |
| `dc96ebb` | Let moderation close a table whose id starts with a dash (P6A.18) | **Skipped for now**: HollerKey has no operator moderation CLI. If `P2.5` or `P6.2` adds one, a room id is base64url and can start with `-`, so its argument parsing must take one as RiverMind's now does. |
| `18fbd86`, `0c5158d` | Record deploys (P6A.18, P6A.13, P7.2) | **Skipped**: tracker only. |

**`bebbdeb`'s real-iPhone result** (asked at the last review): still not in. RiverMind's `P5D.16` (two iPhones on TestFlight build 8) is waiting on its owner; read it again at the next review.

### Reviewed 2026-11-30 (run 10): `0fcccac`..`31a1977`

| Commit | Subject | Outcome |
| --- | --- | --- |
| `31a1977` | Split CI's iOS job and wait out slow runners in the UI tests (P6A.13) | **Ported and deferred by part.** **Ported** (`P5.1`): `ios/mls`'s `Cargo.lock` at `curve25519-dalek` 5.1.0 (RUSTSEC-2026-0620) and `sha2` 0.11.3 (0.11.2 yanked), and the `ios-mls` job on its own path filter (`scripts/ci-changes.sh`'s `mls`). **Deferred** to `P4.1`: `ios-package` / `ios-ui` with a `concurrency` group and the UI tests' CI-sized waits (`UITestSupport.swift`), which that step already names; to `P4.2`: `APIClient`'s request timeout as a parameter (15 s, 60 s for a debug build against a local server, so a starved CI runner does not fail a UI test). **Skipped:** the scoped `AGENTS.md` files counted as prose (HollerKey has one manual), RiverMind's own UI tests. |

### Reviewed 2026-11-30 (owner's request): `4c20c52`..`0fcccac`

| Commit | Subject | Outcome |
| --- | --- | --- |
| `bebbdeb` | Fix iOS table voice disconnecting when a second player joins (P5D.10) | **Ported, skipped and deferred by part.** HollerKey has no app, no voice web view and no room voice controller yet, so only `playback.ts` had the code the fix changed. **Ported** (`176feec`): `Playback`'s audio elements in the page, hidden and `playsinline`, and removed again; a paused element played again on its track's `unmute`; an `'interrupted'` `AudioContext` counted as held and asked to resume (`audio.spec.ts`, `voice/check/room.check.ts`). **Skipped:** `Playback`'s `autoplay` option (for taps that reach a web view through `evaluateJavaScript`; HollerKey's taps are the page's own), the `navigator.audioSession` bridge in `web/voice/app/bridge.svelte.ts`, `VoicePage.swift`, `VoiceViews.swift`, `AppVoice.swift` and `TableSounds.swift` (RiverMind's web-view app; `D-11` builds none). **Deferred:** the controller's half (`mic.raw` for `ended`, forgetting the microphone before closing it, join controls disabled while joining, problems shown) and whether an iPhone's Safari wants `navigator.audioSession.type` set, to `P3.2`; the lesson itself, one owner of the phone's audio session and an interruption that never leaves by itself, to `P5.3`, `P4.3a` and `P5.4` and to AGENTS.md section 8; a two-iPhone check first, to `P5.6a` (`Q-21`) and `P6.3`. **Not yet proven upstream:** RiverMind's owner had not re-tested build 8 on two iPhones when this was reviewed (its `P5D.16`); read that result at the next review and say here whether the fix held. |
| `0fcccac` | Record iOS voice fix deploy and TestFlight build 8 upload (P5D.10, P5D.16) | **skipped**: tracker only. |

### Reviewed 2026-11-30 (run 8): `7a38e27`..`4c20c52`

| Commit | Subject | Outcome |
| --- | --- | --- |
| `b96252e` | Hold V to talk on a hardware keyboard in the app (P6A.10) | **deferred** to `P4.3`, which already names RiverMind's `GCKeyboard` `TalkKeyReader.swift` + `TalkKey.swift` from this commit. |
| `a262910` | Give the owner aggregate counts on the host (P7.1) | **deferred** to `P6.2`, which already names it (admin socket, the voice service's loopback `/counts`, counts printed by `update.sh`). |
| `4c20c52` | Split AGENTS.md into scoped manuals and tighten workflow rules (D-28) | **skipped**: RiverMind's own documentation layout and process; HollerKey's AGENTS.md was rewritten the same day under `D-17`. Adopting scoped manuals here would be an owner decision. |

### Reviewed 2026-11-30 (run 6): `6f96ec8`..`88130db`

| Commit | Subject | Outcome |
| --- | --- | --- |
| `88130db` | Let the owner close tables, and close tables unused for six hours (P6A.18) | **skipped**: closing a poker table and its idle sweep are poker only. Its owner's admin socket (a Unix socket in the unit's `RuntimeDirectory`, never a TCP port or a route, never opened by a candidate) is the pattern to follow if HollerKey ever gives the owner commands on the live server; none is planned. |
| `1a3be57` | Fix the refill under Call and size the app's test waits for CI (P6A.13) | **deferred** to `P4.1`: the app's UI-test waits sized for CI (60 s a screen, 30 s a sheet, a tap that brings the app forward past a system banner, `eventually()` at 15 s with no force-unwrap after it) belong in HollerKey's `UITestSupport.swift` when the app's tests are written. The refill layout is poker only. |

### Reviewed 2026-11-30 (run 5): `b59167f`..`6f96ec8`

Nothing listed: the three commits (`5316f11`, `ad686a9`, `6f96ec8`) record RiverMind's P6A.17 and add its P6A.18 (closing a poker table), and touch no inherited path.

### Reviewed 2026-11-30 (run 4): `88f1a44`..`b59167f`

| Commit | Subject | Outcome |
| --- | --- | --- |
| `8a55d19` | Split CI into a quick job and jobs a push calls for (P6A.17) | **ported** already as HollerKey `P1.0` (`b463eb8`, from the plan in `cd34c3e`): the quick job a deploy relies on, browser and voice jobs beside it, `scripts/ci-changes.sh` on the diff, and `ci-status.py` taking a skipped job's result from the nearest earlier run. RiverMind's script is Python (`.github/ci-changes.py`); HollerKey's stays shell. |
| `b59167f` | Test ci-changes.py's diff in a repository of its own (P6A.17) | **skipped**: it tests how RiverMind's Python script reads git itself. HollerKey's `ci-changes.sh` reads a file list on standard input, which the workflow makes with `git diff`, and `ci-changes.test.sh` checks the rules on fixed lists. |

### Reviewed 2026-11-30 (run 3): `08b9236`..`88f1a44`

Nothing listed: the three commits (`7cac231`, `5b8298e`, `88f1a44`) record RiverMind's P6A.16, its UI tests and its TestFlight build 6, and touch no inherited path.

### Reviewed 2026-11-30 (run 2): `34ba6be`..`08b9236`

Starting point: `34ba6be` ("Ask GitHub less often while a deploy waits for CI", P6A.14). HollerKey's `deploy/ci-status.py` was ported at `P0.4` after it, so it already asks once for the run and then every 90 seconds for its jobs, and sends `GITHUB_TOKEN` when set. Database tests on one clone per Vitest worker (P6A.15, `b223a5b`) were ported at `P0.3`.

| Commit | Subject | Outcome |
| --- | --- | --- |
| `6f9ac49` | Add P6A.16: time to read a showdown, and bots that pause naturally | **skipped**: poker pacing. |
| `cd34c3e` | Add P6A.17: CI fast enough for a deploy to rely on | **ported** as `P1.0` (the owner asked for it on 2026-11-30): a quick CI job a deploy relies on, browser jobs beside it, path filters, skipped jobs passing `ci-status.py`. |
| `b1ecdcc` | Record P6A.14 and P6A.15 and their deploys | **ported** already: both steps' changes are in HollerKey's `P0.3` and `P0.4` (see above). |
| `a8bad96` | Claim P6A.16 | **skipped**: tracker only. |
| `65d0fd5` | Pace the tables naturally and show a runout a street at a time (P6A.16) | **skipped**: poker pacing and runouts; its `AGENTS.md` lines are about tables and bots. |
| `59b3397` | App build 6: the runout a street at a time (P6A.16) | **skipped**: a poker app build. |
| `ba38350` | Leave the app's UI tests and TestFlight builds to the coordinator | **ported** as HollerKey `e91d191` (AGENTS.md section 4). |
| `08b9236` | Leave deploys between build runs to the coordinator (D-21) | **ported** as HollerKey `b39517a` and `ce2d56c` (AGENTS.md sections 3, 4 and 10, D-15). |
