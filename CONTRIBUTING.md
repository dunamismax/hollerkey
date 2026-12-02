# Developing HollerKey

How to set up, test and change this repository. [AGENTS.md](AGENTS.md) holds the conventions and invariants every change must keep, and [BUILD.md](BUILD.md) says what is being built and where it stands. This file grows with the build: each step adds the commands it brings.

## Requirements

- **Node `26.13.1`** (`web/.node-version`) and **pnpm `12.18.0`** (`packageManager` in `web/package.json`). Both are enforced: `engineStrict` refuses another Node, and pnpm refuses another pnpm. A version manager that reads `.node-version` (mise, fnm) picks Node up by itself.
- **PostgreSQL 18** for the database tests ([PostgreSQL](#postgresql) below). CI uses the `postgres:18` image.
- **Playwright's browsers**, once: `pnpm exec playwright install chromium firefox webkit` from `web/`.
- **Rust's `rustup`** ([rustup.rs](https://rustup.rs)) for the app's MLS member and media transport (`ios/mls/`): its `rust-toolchain.toml` installs Rust 1.99.1 on first use, and `ios/mls/build-apple.sh` adds the iOS targets. Only `pnpm voice:mls`, `pnpm voice:transport` and the app need it.

Every dependency is pinned to an exact version (`saveExact`). Install only from the lockfile:

```sh
cd web
pnpm install --frozen-lockfile
```

The install downloads mediasoup's prebuilt worker from GitHub and applies `patches/ts-mls@1.6.4.patch`, which the voice code needs to share MLS groups with the iPhone app's `mls-rs`.

## The web app

Run every command from `web/`.

```sh
pnpm check       # svelte-check, strict TypeScript, warnings fail
pnpm lint        # Prettier and ESLint
pnpm format      # write Prettier's formatting
pnpm test        # Vitest; with HOLLERKEY_TEST_DATABASE_URL set, the database tests too
pnpm build       # the production build, then the inline-code check
pnpm e2e         # Playwright against the built server, in three engines, desktop and phone
```

`pnpm build` writes `build/`: SvelteKit's `adapter-node` output and, beside it, `build/start.js`, the Node server (`server/index.ts`) bundled with its dependencies. A release needs no `node_modules`:

```sh
PORT=8000 ORIGIN=http://127.0.0.1:8000 pnpm start    # node build/start.js
```

`/healthz` answers `{"status":"ok","revision":null}` locally, with `"database":"ok"` when the server has one. On a deployed release `revision` is its commit.

### The room server

The same Node server answers the HTTP API under `/api/` and the room protocol's WebSocket on `/ws`, ahead of SvelteKit. [docs/protocol.md](docs/protocol.md) describes both, and `web/src/lib/protocol-v1.ts` is their source. It reads its settings from the environment:

| Variable | What it sets |
| --- | --- |
| `HOLLERKEY_SECRET_FILE` | The file holding the secret that signs session cookies, made (mode `0600`) if missing. `HOLLERKEY_SECRET` gives the secret itself instead. With neither, the server makes one for itself and sessions end when it stops. |
| `DATABASE_URL` | PostgreSQL for guests. Without it they live in memory. |
| `HOLLERKEY_ALLOWED_ORIGINS` | Other origins whose pages may use the API and the socket, comma-separated. |
| `HOLLERKEY_APPLE_APP_IDS` | The app's ids (`<team>.com.hollerkey.app`). With them the site association file is served and invite links open the app. |
| `HOLLERKEY_CANDIDATE=1` | Run as a release candidate: `/healthz` and pages only, reading the database and changing nothing. |

To keep sessions across restarts while developing:

```sh
PORT=8000 ORIGIN=http://127.0.0.1:8000 HOLLERKEY_SECRET_FILE=../artifacts/secret \
  DATABASE_URL=postgresql://localhost/hollerkey pnpm start
```

When you add or change a message, change `protocol-v1.ts`, its schema in `src/lib/server/api/protocol.ts` and `docs/protocol.md` together, with the code that answers it. `pnpm check` fails while a schema and its type differ.

### The voice service

`pnpm build` bundles it into `build/voice/voice.js` with mediasoup's worker beside it. To run it next to a local server, with the same secret, so the server's voice tokens open it:

```sh
HOLLERKEY_SECRET_FILE=../artifacts/secret VOICE_ORIGINS=http://127.0.0.1:8000 \
  VOICE_MEDIA_PORT=0 VOICE_WORKERS=2 VOICE_LISTEN_IPS=127.0.0.1 node build/voice/voice.js
```

It listens on `127.0.0.1:4325` (`HOST`, `PORT`). Start the local server with `HOLLERKEY_VOICE_URL=http://127.0.0.1:4325` so its rooms tell the voice service their members and give them voice tokens (`POST /api/rooms/{id}/voice`); without it rooms run and voice answers `503`. `VOICE_MEDIA_PORT=0` lets each worker pick free media ports; with a number, worker n takes that port plus n, UDP and TCP. The header of `web/voice/server.ts` lists every setting, and [docs/voice.md](docs/voice.md#the-voice-service-as-built-p14) the design. Firefox needs a LAN address in `VOICE_LISTEN_IPS` as well as loopback (AGENTS.md section 9).

### Voice checks and measurements

`pnpm voice:check` (from `web/`) builds the check pages in `web/voice/check/` as the client is built, serves them under the site's CSP on 4591, starts a voice service from the source on 4592, and runs every `*.check.ts` in Chromium, Firefox and WebKit, one test at a time. Some checks start services of their own: the restart and worker checks on 4593, the keyless listener's test build on 4594 (it says what it kept on 4595), the relayed service on 4596 with its media on 4597, and the PSK check's on 4598. Another project's checks use 4391 and up on this Mac, so both can run here, though not at once ([AGENTS.md](AGENTS.md#5-parallel-sessions-and-background-runs)). [docs/voice.md](docs/voice.md#verification-and-measurements-p16) has what each one found.

| Command (from `web/`) | What it does |
| --- | --- |
| `pnpm voice:check` | SFrame's vectors and a call through the worker (`sframe.check.ts`); people in rooms through the whole pipeline (`room.check.ts`); a keyless listener at the SFU that hears nothing (`tap.check.ts`); a dead media worker, a changed network, a lossy one, one that passes no audio, and a full service (`recovery.check.ts`); RNNoise under the CSP (`denoise.check.ts`); the Room Secret absent from every request, frame and log (`psk.check.ts`); and on macOS, the app's own voice engine (`hollerkey-voice-peer`, built from `ios/HollerKeyKit` with the Rust XCFramework) and a page hearing each other in one group (`native.check.ts`, P5.3; skipped elsewhere). CI runs it on Linux. |
| `pnpm voice:mls` | The app's MLS member (mls-rs, `ios/mls/`) against the pages' (ts-mls, `group.ts`) in one group under the voice service's rules, open rooms and rooms with a Room Secret, some 20,000 group steps in about 40 s; `--rooms`, `--steps`, `--seed`. Builds the crate's driver with cargo first. `HOLLERKEY_MLS_DEBUG=1` says why mls-rs refused a message. CI runs it in `ios-mls`, beside `ios/mls/build-apple.sh` and `(cd ios/mls/swift && swift test -Xswiftc -warnings-as-errors)`. |
| `pnpm voice:transport` | The app's media transport (str0m, `ios/mls/src/transport.rs`) against a real mediasoup Router set up as the voice service's: ICE, DTLS and SRTP; sealed-frame payloads byte for byte to a keyless listener at the Router and back to the app; an ICE restart. About ten seconds after the crate's driver is built. CI runs it in `ios-mls`. |
| `scripts/voice-check-linux.sh` | The same in Playwright's Linux browsers in Docker, as CI runs them; arguments go to `playwright test`. It copies the working tree into Playwright's image for the pinned version. |
| `pnpm voice:measure delay` | Mouth-to-ear delay with a marked tone, for pairs in each engine, across engines and nine in a room, raw and as the site sends and plays. Prints `[delay]` lines; `MEASURE_SECONDS` sets each window (40). |
| `pnpm voice:measure loss` | Speech through a network that loses and delays packets (the relay, `relay.ts`), in each engine. Prints `[loss]` lines and writes what the listener heard to `artifacts/voice-loss/`. On macOS the speech is the system's voice (`say`); elsewhere `MEASURE_SPEECH` names a WAVE file. |
| `scripts/voice-measure-linux.sh` | The loss measure in Linux browsers in Docker, the network impaired by `tc netem` (`IMPAIR=netem`). With `denoise`, RNNoise against the browser's own noise suppression through Chromium's file-fed microphone (`denoise.measure.ts`). |
| `pnpm voice:load` | Fills one mediasoup worker with synthetic rooms and prints its share of a core, its memory and what it sent: `--rooms 1,2,4,8 --people 4,16,50 --talking 16,2 --seconds 15`, and `--worker-bin` for a worker elsewhere. Run it on the machine being sized. |

`pnpm voice:measure` is not in CI and asserts almost nothing: run it on a quiet machine and record its figures with the machine and its load. `VOICE_DEBUG=1` prints the pages' consoles and the services' output.

For work on the pages alone, `pnpm dev` serves them with hot reload and forwards `/api` and `/ws` to a built server on port 8000 (`HOLLERKEY_BACKEND`) and `/voice` to a voice service on 4325 (`HOLLERKEY_VOICE_BACKEND`).

### The content security policy

The site's policy is in `vite.config.ts`: `default-src 'self'`, `style-src 'self'`, and `script-src 'self' 'wasm-unsafe-eval'` (WebAssembly for noise suppression, and nothing else). SvelteKit adds the hash of its one start-up script, and `src/hooks.server.ts` adds the page's own WebSocket origin.

So nothing inline is allowed: no `<style>` element, no `style="…"` attribute, no inline script or event handler. Animate with CSS classes, not Svelte transitions that write inline styles. `pnpm build` ends with `scripts/check-inline-code.js`, which fetches every static route from the built handler and fails the build if a page or a client module breaks the policy.

### Tests

- **Vitest** (`pnpm test`) runs `src/**/*.spec.ts` and `server/**/*.spec.ts` in Node. Every test must assert something (`requireAssertions`).
- **Playwright** (`pnpm e2e`) builds the site once, then starts one real Node server per worker on ports from 8900 (`e2e/server.ts`) and drives it. Set `E2E_SKIP_BUILD=1` to reuse a build you just made. Tests take `test` from `e2e/fixtures.ts`, which also records policy violations for a test to assert there are none.

While working on a step, run what the change touches, in Chromium:

```sh
pnpm e2e e2e/site.e2e.ts --project chromium --project chromium-phone
```

Name the files before `--project`: it takes several values, and a file after it is read as a project.

With `HOLLERKEY_TEST_DATABASE_URL` set, the run also starts one server on that database (`e2e/database-setup.ts`, port 8890), emptied and migrated first, for the tests of what the server keeps (`e2e/database.e2e.ts`). Without it those tests are skipped locally; in CI they fail instead. A test that needs a server of its own, such as a release candidate, starts one on `sparePort` (8950 and up).

Before the last push of a session, run the whole local gate with the test database set: `pnpm check && pnpm lint && pnpm test && pnpm build`, then `pnpm e2e --project chromium --project chromium-phone` with the same variable set. CI runs all six browser projects, one job per engine, on every push that changes `web/` ([Continuous integration](#continuous-integration) below). Do not rebuild `build/` while Playwright is running, and run one heavy test run at a time ([AGENTS.md](AGENTS.md#5-parallel-sessions-and-background-runs)).

## The look and the art

`docs/design.md` is the design language: tokens in `web/src/styles/theme.css`, the kit in `kit.css`, the sprites in `sprites.css`, and `/style` on any build shows them all. The sprites and icons are generated; change the generators in `web/scripts/art/`, never the files:

```sh
pnpm art                                 # rewrite src/lib/art/ui/, static/ icons (and, from P4.1, the app's Swift look)
pnpm art --preview /tmp/hollerkey-art    # also write art.html there to review the art at each density
```

`art.spec.ts` fails while a generated file is stale, and `theme.spec.ts` while a colour pair the pages use falls below WCAG 2.2 AA.

### Comparing screenshots

`pnpm visual` captures `/` and `/style` of the production build at three sizes and three pixel densities (and a laptop at one), in Chromium, Firefox and WebKit, with motion reduced, into `VISUAL_OUT`. For a change to styles or markup, capture the commit before it two or three times, then the change, and compare:

```sh
git stash                                              # or check out the commit to compare with
VISUAL_OUT=../artifacts/visual/before-1 pnpm visual    # two or three times, into before-1, before-2, ...
git stash pop
VISUAL_OUT=../artifacts/visual/after pnpm visual
pnpm visual:compare ../artifacts/visual/before-{1,2} ../artifacts/visual/after --diff ../artifacts/visual/diff
```

A pixel passes when some "before" capture has exactly its value; with `--diff` each failing screenshot is written with the changed pixels in magenta. Expected changes are confirmed by eye in the "after" captures. Never run two `pnpm visual` at once, nor beside a `pnpm build`.

## PostgreSQL

Persistent channels, their invites, guests and safety records live in PostgreSQL 18, through Drizzle ORM on node-postgres. An ephemeral room, the default, writes no row at all (D-6). With Homebrew, install and start a server, then create a development database and a disposable test database:

```sh
brew install postgresql@18 && brew services start postgresql@18
createdb hollerkey
createdb hollerkey_test
(cd web && DATABASE_URL=postgresql://localhost/hollerkey pnpm db:migrate)
```

[`web/src/lib/server/db/schema.ts`](web/src/lib/server/db/schema.ts) declares every table, constraint and index, and [`web/drizzle/`](web/drizzle/) holds the SQL migrations. They are the only source of the schema.

```sh
pnpm db:generate --name <what_changed>    # write a migration from a change to schema.ts
pnpm db:migrate                           # apply pending migrations to DATABASE_URL
```

- **After `pnpm db:generate`, strip `"public".` from the new file.** drizzle-kit writes it on foreign keys, and the tables must stay unqualified: on ubuntu-vm they live in the `app` schema through `search_path`. A test fails while a migration names a schema.
- **Never edit a migration that has been applied anywhere.** Add a new one.
- **Every migration must work with the release that is serving** (expand and contract): add tables, nullable or defaulted columns and indexes first, and drop or rename only in a later release.
- `pnpm db:migrate` takes an advisory lock, so two deploys cannot migrate at once, and switches to `DB_OWNER_ROLE` with `SET ROLE` first when that is set, as the deploy does. `pnpm build` bundles the same program as `build/migrate.js`, which a release runs with plain Node beside its `drizzle/`.
- Open every pool with `createPool` (`db/pool.ts`): it logs a lost connection by its error code alone and keeps the server alive through a database restart. Read stored times with `epochOf` (`db/time.ts`), which keeps PostgreSQL's microseconds.

### Database tests

Files named `*.db.spec.ts` run against `HOLLERKEY_TEST_DATABASE_URL`, whose database name must contain `test`:

```sh
HOLLERKEY_TEST_DATABASE_URL=postgresql://localhost/hollerkey_test pnpm test
```

Each run migrates one template database and clones a database from it for each Vitest worker (`<name>_r<pid>_w<n>`), so the files run in parallel and each may reset its own. The role must be allowed to create databases. The run drops its databases when it ends, with any left by a run whose process has gone. Without the variable these tests are skipped locally; in CI they fail instead.

## Continuous integration

`.github/workflows/test.yml` runs on every push, with only the jobs the push's changes call for (P1.0):

| Job | Runs when | What |
| --- | --- | --- |
| `changes` | always | `scripts/ci-changes.sh` reads the diff from the commit `main` was at before the push (a pull request's base) and decides the rest. With no usable base (a new branch, a force push) everything runs. |
| `quick` | anything but text or the app changed | `pnpm install`, `shellcheck`, `scripts/ci-changes.test.sh`, `pnpm check`, `pnpm lint`, `pnpm test` with a `postgres:18` service, `pnpm build`. The job a deploy relies on. |
| `e2e (chromium)`, `e2e (firefox)`, `e2e (webkit)` | `web/` changed | Beside `quick`: each installs its own browser, builds, and runs `pnpm e2e` at desktop and phone sizes with a `postgres:18` service. |
| `voice` | the voice stack (`web/src/lib/voice/`, `web/voice/`, the voice service, dependencies) | `pnpm voice:check` in Chromium, Firefox and WebKit (P1.1 on; the tap, recovery, RNNoise and PSK checks from P1.6). |
| `ios-mls` | the app's MLS member and media transport (`ios/mls/`), what they are held to (`web/src/lib/voice/{group,delivery,psk}.ts`, `web/src/lib/server/voice/media.ts`, `web/scripts/mls-native.ts`, `web/scripts/transport-native.ts`), the `ts-mls` patch, dependencies | On macOS: `pnpm voice:mls` (mls-rs against ts-mls, some 20,000 group steps), `pnpm voice:transport` (P5.3), `ios/mls/build-apple.sh`, and `swift test` on `HollerKeyMLS` (P5.1). |
| `ios-package` | the app, its kit and fixtures, or anything of the site it speaks to or is generated from (the API, the room server, the protocol, the words, the art and the stylesheets) | On macOS with Homebrew's PostgreSQL 18: `ios/test.sh package`, HollerKeyKit's `swift test` (P4.1, [docs/ios.md](docs/ios.md)). |
| `ios-ui` | only the app's screens, its UI tests, the kit's sources, the Xcode project, `ios/Config/` and `ios/test.sh` | On macOS: `ios/test.sh app`, the UI tests in a simulator; a later push replaces a run still waiting (P4.1). |

A push of text alone (`*.md`, `docs/`, `licenses/`) runs only `changes`, in seconds. `deploy/ci-status.mjs` passes a commit once `changes` and `quick` passed, whatever the browsers are still doing; a `quick` that `changes` skipped passes when the nearest earlier commit with a run passed, since the code is the same. A failed run is the next session's first job.

## Releasing the app

The app's release scripts are the coordinating session's (AGENTS.md section 4). From the repository root:

```sh
ios/release.sh                 # a manually signed archive and a checked .ipa in ios/DerivedData/release/
ios/release.sh upload          # the same, then the .ipa to TestFlight with xcrun altool
node ios/appstore.mjs status   # what App Store Connect has for the version being prepared
```

Both use the owner's App Store Connect API key, never the Apple ID signed in to Xcode: `HOLLERKEY_ASC_KEY_ID` (`FL7FBMC22J` by default, `D-15`) and `HOLLERKEY_ASC_ISSUER`, the team's issuer id (App Store Connect › Users and Access › Integrations), with the key's `.p8` in `~/.appstoreconnect/private_keys/`, never in the repository. Never pass `-allowProvisioningUpdates` or an `-authentication*` flag to `xcodebuild`: it signs the owner out of Xcode (AGENTS.md section 3). `release.sh` checks the `.ipa`: the bundle id, the build number, the microphone's usage description, no plain-HTTP exception, no debug scheme or debug-only switch, export compliance, no web page for voice, and an Apple Distribution signature.

**A new App Store version** goes through [`ios/appstore.mjs`](ios/appstore.mjs), plain Node with no packages (`web/scripts/appstore.spec.ts` tests its token):

1. `node ios/appstore.mjs version X.Y.Z` makes the version (or renames the one being prepared; the first release is `1.0.0`).
2. `listing` sends `ios/AppStore/metadata/` (a later version also sends `en-US/release_notes.txt` as What's New), `screenshots` replaces the screenshots after `ios/screenshots.sh` remade them, and `build N` attaches a build App Store Connect has processed.
3. `status` must show a build, a complete listing, the screenshots for both sizes, the App Review contact and France left out (`Q-3`); then `submit`. An approved version is released by itself (`AFTER_APPROVAL`).

The privacy label (App Privacy) is not in the API, and the App Review contact is the owner's (`~/.config/hollerkey/review-contact.json`: `firstName`, `lastName`, `phone`, `email`), never in the repository.

## Deploying hollerkey.com

`https://hollerkey.com` runs on the owner's `ubuntu-vm` under that host's web platform contract (`/home/sawyer/github/ubuntu-vm-backup/docs/web-platform.md`, which wins over this guide). Everything is in `deploy/`:

| File | What it is |
| --- | --- |
| `setup-database.sh` | Creates the `hollerkey` and `hollerkey_test` databases, the four roles, their `pg_hba.conf` rules, the root-only env files in `/etc/web-apps/hollerkey/` and the session secret in `/var/lib/hollerkey/secret`. Safe to rerun; it keeps passwords and the secret. |
| `hollerkey-web.service` | The site: `build/start.js` on `127.0.0.1:4324` as a dynamic user. |
| `hollerkey-voice.service` | The voice service (`build/voice/voice.js`, since `P1.4`) on `127.0.0.1:4325`, with one media worker on UDP and TCP `3479` (`Q-14`). |
| `hollerkey.com.caddy` | The Caddy site: `/voice` to the voice service, everything else to the site, HSTS, rate limits, and no access log. |
| `voice-firewall.nft` | Caps TCP connections to `3479` at 32 per IPv4 address or IPv6 `/64`, in its own `inet hollerkey_voice` table. |
| `update.sh` | The fix-forward deploy of `origin/main`: build, stage, dump and migrate, candidate checks, switch, verify, voice, Caddy, record. |
| `restore-drill.sh` | The restore drill (`P6.2`): a backup of `hollerkey` onto a scratch database, read by the serving release, then dropped. |
| `smoke.sh` | The quick check of a server: `deploy/smoke.sh https://hollerkey.com`. |
| `ci-status.mjs` | Whether CI's `changes` and `quick` jobs passed a commit, so the deploy need not run Vitest again. A `quick` job skipped for a text-only push passes when the nearest earlier commit with a run passed. Tested by `web/scripts/ci-status.spec.ts`. |

First time on the host, as root: clone the repository to `/home/sawyer/github/hollerkey` as `sawyer`, then `with-deploy-lock bash /home/sawyer/github/hollerkey/deploy/setup-database.sh`. Every deploy after that is one command, as root, once CI is green on the commit:

```sh
bash /home/sawyer/github/hollerkey/deploy/update.sh
```

It stops at the first failure and says which step. Until the switch the old release keeps serving; after it, fix forward with a new commit, never by pointing `current` back. Check the deployed site from the Mac with `pnpm e2e:live` (from `web/`; `LIVE_URL` points it elsewhere): it makes one guest there and burns it again.

### Watching it

- **Uptime.** The host's status service (`status.dunamismax.com`, `Q-13`) probes `https://hollerkey.com/healthz`, both certificates and both units (`hollerkey-web`, `hollerkey-voice`), and flags the host's checkout when it falls behind `origin/main` (`update.sh` fast-forwards it after each deploy).
- **The owner's counts** (`P6.2`). As root on the host, `/opt/node-26/bin/node /srv/hollerkey.com/current/build/counts.js` asks the live web server, through its admin socket (`/run/hollerkey-web/admin.sock`, root and the service alone), for numbers and never who: the running rooms by mode, Persistent Channels, Drop a Line calls, members (and how many connected), people in lobbies, raised hands and held floors; guests, channels, voice reports and suspensions from the database, in all and in the last day; errors logged since start; and the voice service's tally from its loopback `/counts` (rooms, people, joins, departures by close code, refused hellos by code, dropped sockets, failed requests, lost media paths, ICE restarts, DTLS failures, media worker deaths). `update.sh` prints them after every deploy. No room id, invite, callsign, address or guest id is in any of them.
- **The voice log.** `journalctl -u hollerkey-voice` says, for each departure, how long that person was in voice and the code their socket closed with (`room 3: someone left after 27.6 s, code 1006 (1 in voice)`), nobody named. A cut-off connection is `1006`; the service's own codes are `CLOSE` in `web/src/lib/voice/signalling.ts`.

### Backups and a restore

The host's nightly `ubuntu-vm-backup` run (07:30 UTC) dumps every PostgreSQL database with `pg_dump --format=custom`, restores each into a throwaway cluster to check it, uploads it encrypted with restic, then restores that off-site snapshot and runs the application drill, which starts the backed-up `hollerkey-web` release against it and checks its voice service. Its log (`journalctl -u ubuntu-vm-backup`) says `restored hollerkey; … passed` and `hollerkey-web …: voice service healthy`. The releases and `/var/lib/hollerkey/` (the secret and the voice key) are in the same snapshot.

The site's own check on top of that is the restore drill, as root on the host:

```sh
bash /home/sawyer/github/hollerkey/deploy/restore-drill.sh          # the latest off-site snapshot's dump
bash /home/sawyer/github/hollerkey/deploy/restore-drill.sh /var/backups/hollerkey.com/pre-migrate-<commit>.dump
```

Inside `with-deploy-lock`, it fetches `hollerkey.dump` from the latest restic snapshot (checked against the manifest's SHA-256), restores it onto a scratch database `hollerkey_restore_drill`, checks every migration is there and no invite lacks its channel, prints each table's rows beside the live database's, then starts the serving release as a candidate on a free port in `4400-4499` against it, whose `/healthz` passes only when its `database`, `schema` and `rooms` checks do (every open Persistent Channel restores). It drops the scratch database and stops the candidate however it ends, and prints counts alone.

For a real recovery, follow `ubuntu-vm-backup`'s `docs/RESTORE.md`, which restores with `--create` and the original owners and grants. The Docker kit's own backup and restore are in [docs/self-hosting.md](docs/self-hosting.md).

### The control-plane load check

`P6.4`, never against the live service. As root on the host:

```sh
with-deploy-lock bash /home/sawyer/github/hollerkey/deploy/load-test.sh [RELEASE] [-- --minutes 3 --out /root/load.json]
```

It starts a staging copy of the serving release (or `RELEASE`) as `hollerkey-staging` on `127.0.0.1:4490`: the live web unit's sandbox and memory limits, no voice service and no admin socket, its own session secret and a fresh database `hollerkey_test_r1_load` (the test role's clone pattern), all removed when it ends. `web/scripts/load-test.ts` (Node 26 alone) then makes 14 Walkie-Talkie channels of 5 and 6 meetings of 16 (166 guests, each from its own address in `X-Forwarded-For`, which the server believes from loopback alone, so no limit is lifted), and for three minutes has each person press and release the key or raise and lower a hand every one to four seconds, someone leave and join again in every room, and each meeting's host remove someone, who comes back as a new guest. It prints each action's round trips (p50, p95, p99, max), refusals, errors by code, the unit's memory and the host's load, and checks the live site's `/healthz` after. The results are in [docs/voice.md](docs/voice.md#control-plane-load-p64).

## Git

Work on `main` alone: no branches, no pull requests, no force-pushes. Commit a step when its criteria are verified, with a short imperative summary and a brief body that names the `BUILD.md` step. One `git push origin main` updates both GitHub and Codeberg. No commit, comment or document credits an AI tool.

## Licenses

HollerKey is GPL-3.0-or-later (`LICENSE`), with an additional permission for the App Store (`licenses/App-Store-permission.txt`). Record the exact version and license of anything third-party that ships, in `licenses/`, in the same commit that adds it. The packages the pages bundle are listed by a build: run `pnpm notices` (from `web/`) after a dependency changes, and check the new notices in `licenses/browser-packages.txt`; a client build fails while the file misses a package or a version it bundles. The site serves it at `/third-party-notices.txt`, linked from the terms.
