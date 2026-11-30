# Developing HollerKey

How to set up, test and change this repository. [AGENTS.md](AGENTS.md) holds the conventions and invariants every change must keep, and [BUILD.md](BUILD.md) says what is being built and where it stands. This file grows with the build: each step adds the commands it brings.

## Requirements

- **Node `26.13.1`** (`web/.node-version`) and **pnpm `12.18.0`** (`packageManager` in `web/package.json`). Both are enforced: `engineStrict` refuses another Node, and pnpm refuses another pnpm. A version manager that reads `.node-version` (mise, fnm) picks Node up by itself.
- **PostgreSQL 18** for the database tests, from P0.2. CI uses the `postgres:18` image.
- **Playwright's browsers**, once: `pnpm exec playwright install chromium firefox webkit` from `web/`.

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
pnpm test        # Vitest
pnpm build       # the production build, then the inline-code check
pnpm e2e         # Playwright against the built server, in three engines, desktop and phone
```

`pnpm build` writes `build/`: SvelteKit's `adapter-node` output and, beside it, `build/start.js`, the Node server (`server/index.ts`) bundled with its dependencies. A release needs no `node_modules`:

```sh
PORT=8000 ORIGIN=http://127.0.0.1:8000 pnpm start    # node build/start.js
```

`/healthz` answers `{"status":"ok","revision":null}` locally. On a deployed release `revision` is its commit.

For work on the pages alone, `pnpm dev` serves them with hot reload and forwards `/api` and `/ws` to a built server on port 8000 (`HOLLERKEY_BACKEND`) and `/voice` to a voice service on 4325 (`HOLLERKEY_VOICE_BACKEND`).

### The content security policy

The site's policy is in `vite.config.ts`: `default-src 'self'`, `style-src 'self'`, and `script-src 'self' 'wasm-unsafe-eval'` (WebAssembly for noise suppression, and nothing else). SvelteKit adds the hash of its one start-up script, and `src/hooks.server.ts` adds the page's own WebSocket origin.

So nothing inline is allowed: no `<style>` element, no `style="…"` attribute, no inline script or event handler. Animate with CSS classes, not Svelte transitions that write inline styles. `pnpm build` ends with `scripts/check-inline-code.js`, which fetches every static route from the built handler and fails the build if a page or a client module breaks the policy.

### Tests

- **Vitest** (`pnpm test`) runs `src/**/*.spec.ts` and `server/**/*.spec.ts` in Node. Every test must assert something (`requireAssertions`).
- **Playwright** (`pnpm e2e`) builds the site once, then starts one real Node server per worker on ports from 8900 (`e2e/server.ts`) and drives it. Set `E2E_SKIP_BUILD=1` to reuse a build you just made. Tests take `test` from `e2e/fixtures.ts`, which also records policy violations for a test to assert there are none.

While working on a step, run what the change touches, in Chromium:

```sh
pnpm e2e --project chromium --project chromium-phone e2e/site.e2e.ts
```

Before the last push of a session, run the whole local gate: `pnpm check && pnpm lint && pnpm test && pnpm build`, then `pnpm e2e --project chromium --project chromium-phone`. CI runs all six browser projects on every push. Do not rebuild `build/` while Playwright is running, and run one heavy test run at a time ([AGENTS.md](AGENTS.md#5-parallel-sessions-and-background-runs)).

## Continuous integration

`.github/workflows/test.yml` runs on every push: `pnpm check`, `pnpm lint`, `pnpm test` with a `postgres:18` service, `pnpm build`, and `pnpm e2e` in Chromium, Firefox and WebKit at desktop and phone sizes. A failed run is the next session's first job.

## Git

Work on `main` alone: no branches, no pull requests, no force-pushes. Commit a step when its criteria are verified, with a short imperative summary and a brief body that names the `BUILD.md` step. One `git push origin main` updates both GitHub and Codeberg. No commit, comment or document credits an AI tool.

## Licenses

HollerKey is GPL-3.0-or-later (`LICENSE`), with an additional permission for the App Store (`licenses/App-Store-permission.txt`). Record the exact version and license of anything third-party that ships, in `licenses/`, in the same commit that adds it.
