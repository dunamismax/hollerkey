# Build history

> **Agents: do not read this file.** It is the record of finished work, kept so that
> [BUILD.md](../BUILD.md) can stay short. Nothing in it is needed to do the work: what is
> still to do is in BUILD.md, and every rule or lesson that still applies is in
> [AGENTS.md](../AGENTS.md) and the other files in `docs/`. Open it only when the owner asks
> about the history, or to follow a link that points here, and then search it (`grep`)
> instead of reading it through.

How it is kept: when a session's entry leaves BUILD.md's handoff log, or a finished step or
phase leaves BUILD.md, it is pasted under the marker below, newest first, under a heading
that says when and what, without reading the rest of this file. The text is preserved as
written: boxes and **Remaining** lines are as they stood when the text was moved, and
BUILD.md tracks whatever is still open. Commit hashes refer to `main`.

<!-- newest entries go directly below this line -->

### 2026-11-30 · P0.3 finished: guest sessions, protocol v1 and the room server skeleton

- [x] **P0.3 · Anonymous guest session, room protocol v1, and Node server skeleton** · Depends on: P0.2
  - [x] Port anonymous session auth (`hk_session` HMAC-SHA256 cookie, `publicRef = SHA-256("ref:" + guestId).slice(0,16)`, radio/nature callsign generator, editable callsign with length/safety filter, `DELETE /api/guest` immediate burn/erasure, `networkOf` IPv4 + IPv6 `/64`).
  - [x] Build `web/server/index.ts`, `app.ts`, and `api.ts`: `/healthz` (with `REVISION` and DB check), `/api/*` ahead of SvelteKit with strict `originAllowed()`, `/ws` with `15_000 ms` heartbeat pings and `64 KiB` max text frame, `/.well-known/apple-app-site-association` (matching `/r/*` when `HOLLERKEY_APPLE_APP_IDS` is set), `/voice-files.json`, and `HOLLERKEY_CANDIDATE=1` read-only mode.
  - [x] Define `web/src/lib/protocol-v1.ts` (the HTTP DTOs and `/ws` messages served so far: the configuration, guest sessions, and the socket's `hello`, `welcome`, `guest` and `error`; each Phase 2 step adds the room messages it builds, with the code that answers them) and document it in `docs/protocol.md`.
  - [x] Verify session lifecycle, CORS/origin rejection, candidate mode, burn-identity erasure, and `/healthz` with Vitest and Playwright against the built server.
  - Evidence: `ac6ede4`. Vitest with the database, 130 tests: sessions, callsigns, limits, validation, the guest store in memory and PostgreSQL, the API, the socket, the runtime and the server (heartbeat, frame limits, `403` handshakes). Playwright against the built server in `chromium` and `chromium-phone` (26 tests), and `session.e2e.ts` and `database.e2e.ts` in Firefox and WebKit too: the browser's cookie jar and WebSocket, origin refusal, candidate mode, and erasure in PostgreSQL.
  - CI: run 46458623016 green on `ac6ede4` (check, lint, tests with `postgres:18`, build, Playwright in all six projects).

### 2026-11-30 · P0.1 and P0.2 finished: the repository scaffold and the database

- [x] **P0.1 · Repository scaffold, licenses, and CI** · Depends on: none
  - [x] Initialize `web/` on the exact pinned toolchain from `AGENTS.md` (Node `26.13.1`, pnpm `12.18.0`, SvelteKit `3.4.0`, Svelte `5.58.1`, `adapter-node` `6.0.5`, Tailwind CSS `4.3.5`, TypeScript `6.0.3`, Vite `8.3.8`, Vitest `5.1.1`, Playwright `1.65.1`, Drizzle `0.45.4`/`0.31.11`, `pg` `8.23.1`, `ws` `8.23.0`, `mediasoup` `3.32.2`, `mediasoup-client` `3.26.0`, `ts-mls` `1.6.4`, `@sapphi-red/web-noise-suppressor` `0.4.1`). Copy `web/patches/ts-mls@1.6.4.patch` and configure `pnpm-workspace.yaml` (`saveExact`, `engineStrict`, `allowBuilds`, `patchedDependencies`).
  - [x] Port `vite.config.ts` (strict hash CSP with `'wasm-unsafe-eval'`, `announcerWithoutInlineStyle`, `assetsInlineLimit`), `vite.server.config.ts` (zero-`node_modules` `build/start.js`; `build/migrate.js` joins it with the migrator in `P0.2`), `scripts/check-inline-code.js`, `eslint.config.js`, `prettier.config.js`, and `playwright.config.ts` (the live, visual and voice-check configs arrive with what they test: `P0.4`, `P0.5`, `P1.6`).
  - [x] Add `LICENSE` (GPL-3.0-or-later), `licenses/` (`App-Store-permission.txt`, `RFC9605.txt`, `ts-mls.txt`, `python-mnemonic.txt`, `web-noise-suppressor.txt`), `.gitignore` (excluding `artifacts/`, `web/build/`, `Voice.bundle`, `*.xcframework`, `.env`), `CONTRIBUTING.md`, `docs/roadmap.md`, and `docs/build-history.md` with its marker line.
  - [x] Add `.github/workflows/test.yml` running `pnpm check`, `pnpm lint`, Vitest with `postgres:18`, `pnpm build`, and Playwright (Chromium/Firefox/WebKit, desktop & phone). Verify `pnpm check && pnpm lint && pnpm test && pnpm build` pass locally.
  - Evidence: `d453c02`. `web/` installs from the lockfile on Node 26.13.1 and pnpm 12.18.0 with every version in the criterion pinned, mediasoup's worker fetched and the `ts-mls` patch applied (`pnpm install --frozen-lockfile`). `pnpm check`, `pnpm lint`, `pnpm test` (8 tests) and `pnpm build` pass; the build writes `build/start.js` and ends with `check-inline-code.js` ("1 page(s) keep the CSP"). `pnpm e2e` passes in all six projects (18 tests: the site's headers and policy, `/healthz`, immutable asset caching, the shell with no policy violation, no overflow and no axe finding), and the shell was opened in a browser from `node build/start.js`. `LICENSE` is byte for byte gnu.org's GPL-3.0 text.
  - CI: [run 46454377946](https://github.com/dunamismax/hollerkey/actions/runs/46454377946) on `6eb3874`, green in 2 minutes: `pnpm check`, `pnpm lint`, `pnpm test` with `postgres:18` (6 files, the database files run, not skipped), `pnpm build`, and `pnpm e2e` in all six projects (18 passed).

- [x] **P0.2 · PostgreSQL 18 and Drizzle schema** · Depends on: P0.1
  - [x] Define `web/src/lib/server/db/schema.ts`, `pool.ts` (`createPool` with `error` listener logging code only), `migrate.ts` (advisory lock), `time.ts` (`epochOf`), and per-worker test-database template cloning (`HOLLERKEY_TEST_DATABASE_URL` guard requiring `test` in DB name).
  - [x] Tables (unqualified for `app` schema): `guests` (`id`, `callsign`, `created_at`, `last_seen_at`, `deleted_at`), `rooms` (persistent channels only: `id`, `name`, `mode`, `options` jsonb, `host_token_hash`, `locked`, `status`, `created_at`, `last_active_at`, `expires_at`), `room_invites` (`id`, `room_id`, `code_hash`, `spoken_code_hash`, `kind` [`permanent|expiring|one_time|max_uses`], `max_uses`, `uses`, `expires_at`, `revoked_at`, `created_at`), `guest_relations` (`guest_id`, `target_id`, `kind` [`mute|block`]), `voice_reports` (`reporter_id`, `target_id`, `room_id`, `reporter_network`, `created_at`), `voice_suspensions` (`guest_id`, `until`, `created_at`).
  - [x] Generate `web/drizzle/0000_initial.sql`, verify zero `"public".` prefixes, bundle `scripts/db-migrate.ts` as `build/migrate.js` (`vite.server.config.ts`), and verify `pnpm db:migrate` and parallel Vitest `*.db.spec.ts` runs pass cleanly.
  - Evidence: `dd91b19`. The six tables are as listed, with two additions the rules needed: an identity `id` on `voice_reports` and one report per reporter, target and room (`uq_voice_reports_reporter_id_target_id_room_id`). A callsign is not unique. With `HOLLERKEY_TEST_DATABASE_URL` on local PostgreSQL 18, `pnpm test` passes 26 tests in 6 files, the database files in parallel on per-worker clones that the run drops afterwards: migrate on an empty database and again, two migrations at once (the advisory lock), `SET ROLE`, tables following `search_path` into another schema, every check, unique and cascade, `epochOf` to the microsecond, a pool living through ended connections, and `/healthz` at 503 while the database is away. Without the variable they skip, and with `CI` set they fail. A copy of `build/` and `drizzle/` with no `node_modules` ran `node build/migrate.js` ("Applied 0000_initial.", then "The database is up to date."), as did `pnpm db:migrate`. Full local gate passed after it (check, lint, tests with the database, build, Playwright in `chromium` and `chromium-phone`).
  - CI: the same [run 46454377946](https://github.com/dunamismax/hollerkey/actions/runs/46454377946) on `6eb3874`, green in 2 minutes: `pnpm check`, `pnpm lint`, `pnpm test` with `postgres:18` (6 files, the database files run, not skipped), `pnpm build`, and `pnpm e2e` in all six projects (18 passed).
