# Self-hosting HollerKey

HollerKey is free software (GPL-3.0-or-later): anyone can run their own server for a family, a club, a crew or a company, with nobody else in between (`D-12`). A self-hosted server runs the exact same software as `hollerkey.com`: the same SFrame + MLS end-to-end encryption, the same three voice modes and invites, the same browsers, and the same iPhone and iPad app.

There are two ways to run it:

- **[60-second Docker Quickstart](#60-second-quickstart-docker-compose)** (`deploy/docker/`): pulls prebuilt multi-arch (`linux/amd64` + `linux/arm64`) images from GitHub Container Registry — zero compilation, works on a 1 GB x86 VPS, ARM cloud instance, or Raspberry Pi.
- **[Linux with systemd and Caddy](#linux-with-systemd-and-caddy)** (`deploy/`): how `hollerkey.com` itself runs, with each service sandboxed under systemd.

Either way, read [What the server sees](#what-the-server-sees) first: running a server makes you the operator people trust with their network addresses.

## 60-second Quickstart (Docker Compose)

You need a Linux machine with Docker Engine + the Compose plugin (`docker compose version`), a domain name pointing at it (`A` / `AAAA`), and ports **80/tcp**, **443/tcp+udp**, and **3479/udp+tcp** open in your firewall (and forwarded on your router if at home).

```sh
git clone https://github.com/dunamismax/hollerkey.git
cd hollerkey/deploy/docker
cp .env.example .env
```

Edit `.env` and set two lines (`openssl rand -hex 24` generates a URL-safe password):

```env
HOLLERKEY_DOMAIN=radio.example.org
POSTGRES_PASSWORD=<output of openssl rand -hex 24>
```

Start the stack and verify every layer (HTTPS, headers, `/healthz`, database migrations, key isolation, and live UDP + TCP `3479` STUN reachability):

```sh
docker compose up -d
./doctor.sh
```

`docker compose up -d` pulls the prebuilt multi-arch (`amd64`/`arm64`) images from `ghcr.io/dunamismax/hollerkey-web` and `ghcr.io/dunamismax/hollerkey-voice` with zero compilation. Caddy obtains and renews your HTTPS certificate automatically on the first request.

> **Building from source instead?** Run `docker compose up -d --build` from the same directory (takes a few minutes the first time). Pin a specific release in `.env` with `HOLLERKEY_IMAGE_TAG=1.0.0`.

## What it needs

- A Linux machine with a public address: a small VPS (**1 vCPU and 1 GB RAM** carries a voice worker's 16 busy rooms), an ARM cloud instance (Hetzner CAX, Oracle Free Tier Ampere, AWS Graviton), or a **Raspberry Pi 4/5** (64-bit OS, `linux/arm64`) at home behind a router you can forward ports on.
- A domain name whose DNS points at it (an `A` record, and `AAAA` for IPv6), or a [dynamic DNS](#dynamic-dns) name.
- These ports open in its firewall, and forwarded from the router when it sits behind one:

| Port | Protocol | For |
| --- | --- | --- |
| 80 | TCP | Caddy's HTTPS certificate (the ACME challenge) and the redirect to HTTPS |
| 443 | TCP, and UDP for HTTP/3 | The site, the API, the room socket `/ws` and voice signalling `/voice` |
| 3479 | UDP and TCP | The encrypted audio, straight to the voice service. UDP carries it; TCP is the way in for networks that block UDP. |

The audio port is separate from 443 because the voice service, not Caddy, receives it. A network that allows only HTTPS out (some offices and hotels) cannot reach it yet; TURN over TLS on 443 is planned after 1.0 (`P8.9`).

## Docker Compose details

`deploy/docker/` holds the full kit: `compose.yaml`, `Dockerfile`, `Caddyfile.example`, `.env.example`, and `doctor.sh`. Prebuilt images are published for both **`linux/amd64`** and **`linux/arm64`** by `.github/workflows/docker.yml`, so Docker picks your CPU architecture automatically.

**What runs.** `docker compose up -d` starts six services:

| Service | What it does |
| --- | --- |
| `caddy` | HTTPS for your domain, its certificate obtained and renewed by itself. Sends `/voice` to the voice service and everything else to the web server. Publishes 80, 443 and the media port. Keeps no access log. |
| `postgres` | PostgreSQL 18, for Persistent Channels, guests' records and safety reports. An Ephemeral room writes no row at all (`D-6`). |
| `keys` | Runs once at each start: makes the site's secret (32 random bytes) the first time, and derives the voice key from it. |
| `migrate` | Runs once at each start: applies `web/drizzle/`'s migrations, then exits. |
| `web` | The web server (`node build/start.js`) on `127.0.0.1:4324`. |
| `voice` | The voice service (`node build/voice/voice.js`): signalling on `127.0.0.1:4325`, the audio on the media port. |

The web server and the voice service share Caddy's network (`network_mode: service:caddy`), so Caddy reaches them on `127.0.0.1` as on `hollerkey.com`'s host. They believe the visitor's address Caddy forwards only from a loopback peer; behind a proxy in a container of its own, every visitor would share the proxy's address, and one visitor's limits (new identities, spoken codes tried, voice sockets) would hold back everyone. On Linux, Docker keeps the visitor's address for a published port; Docker Desktop on a Mac or Windows shows its own VM's address instead, which is fine for trying it out and not for a public server.

The keys stay apart as on `hollerkey.com`: the web server reads the site's secret (it signs session cookies), and the voice service reads only the voice key derived from it, so a fault in the voice service can sign no session. Both run as an unprivileged user.

**Settings.** `.env.example` explains each. The ones you may need:

- `HOLLERKEY_MEDIA_PORT`: the audio's port, if 3479 is taken. Change it in the firewall and the router too.
- `HOLLERKEY_HTTPS_PORT` and `HOLLERKEY_ORIGIN`: when the site is not on 443 (`HOLLERKEY_ORIGIN=https://radio.example.org:8443`). Caddy still needs 80 for its certificate.
- `HOLLERKEY_ANNOUNCED_ADDRESS`: a fixed public address for the audio, in place of the domain's. The voice service tells each browser where to send audio: by default it looks up `HOLLERKEY_DOMAIN` again every minute and announces that address.
- `HOLLERKEY_MAX_ROOMS` and `HOLLERKEY_MAX_PEOPLE`: the most rooms and people in voice at once, sized to the uplink. Each person in a room receives everyone who talks; sixteen rooms of sixteen with two talking in each took 83% of one core on `hollerkey.com`'s host ([voice.md](voice.md)).
- `HOLLERKEY_APPLE_APP_IDS`: only if you build the iPhone app yourself under your own team (see [The iPhone and iPad app](#the-iphone-and-ipad-app)).

**Updating.**

```sh
# Using prebuilt GHCR images:
docker compose pull && docker compose up -d
./doctor.sh

# Or when building from a git checkout:
git pull && docker compose up -d --build
./doctor.sh
```

The migrator applies any new migration before the new web server starts. A conversation in progress drops when the voice service restarts and rejoins by itself a moment later.

**ARM servers and Raspberry Pi.** Both `ghcr.io/dunamismax/hollerkey-web` and `ghcr.io/dunamismax/hollerkey-voice` are built natively for `linux/arm64` (alongside `linux/amd64`), including mediasoup's native worker binary. A 64-bit OS (such as Raspberry Pi OS 64-bit, Ubuntu Server ARM64, or Debian 13 ARM64) is required; 32-bit ARM (`armv7`) is not supported. A Raspberry Pi 4 (2 GB+) or Pi 5 comfortably serves a family or club channel dial.

**Troubleshooting firewalls and NAT.** Run `./doctor.sh` first — it tests real STUN Binding handshakes over both UDP and TCP `3479` against your running voice service and tells you which hop failed:

- **Web loads, but voice hangs on "Connecting…" or fails with unreachable:** port `3479` (UDP and TCP) is blocked or not forwarded.
  - Linux `ufw`: `sudo ufw allow 80/tcp && sudo ufw allow 443/tcp && sudo ufw allow 443/udp && sudo ufw allow 3479/udp && sudo ufw allow 3479/tcp`
  - Cloud VPS (AWS, GCP, Oracle, Hetzner, DigitalOcean): allow inbound `UDP 3479` and `TCP 3479` in the provider's firewall / Security Group (in addition to `ufw` inside the VM).
  - Home router behind NAT: forward external `UDP 3479` and `TCP 3479` (plus `80` and `443`) to your server's static LAN IP. Note that if your router does not support hairpin NAT, `./doctor.sh` run *inside* your home LAN may time out on your public IP even when external users connect fine — test from a phone on cellular (Wi-Fi off) to confirm.
- **Wrong IP announced to browsers:** by default `voice` resolves `HOLLERKEY_DOMAIN` every minute and advertises that IP in ICE candidates. If your DNS points to a reverse proxy or CDN (do **not** enable Cloudflare orange-cloud proxy for `HOLLERKEY_DOMAIN` — it blocks UDP/TCP `3479`), either switch DNS to DNS-only or set `HOLLERKEY_ANNOUNCED_ADDRESS=<your public IP>` in `.env`.
- **Caddy fails to issue a certificate:** ensure TCP port `80` is open publicly and your domain's `A`/`AAAA` record already points to this machine, then check `docker compose logs caddy`.

**Trying it on one machine.** `HOLLERKEY_DOMAIN=localhost` runs the whole kit on your own computer, with a certificate Caddy signs itself (your browser will warn about it), and `HOLLERKEY_ANNOUNCED_ADDRESS=127.0.0.1` keeps the audio on the machine. With a free port for HTTPS: `HOLLERKEY_HTTPS_PORT=8443`, `HOLLERKEY_HTTP_PORT=8080`, `HOLLERKEY_ORIGIN=https://localhost:8443`. Run `./doctor.sh` (it automatically passes `--insecure` for `localhost`), and the repository's live checks run against it too:

```sh
cd web
LIVE_URL=https://localhost:8443 LIVE_IGNORE_HTTPS_ERRORS=1 pnpm exec playwright test --config playwright.live.config.ts e2e/voice.live.ts --project chromium
```

That check opens a Walkie-Talkie channel in one browser, joins it from another, confirms both show the same safety code, and has one hear the other's tone through the encrypted audio.

## Linux with systemd and Caddy

This is how `hollerkey.com` runs, on Ubuntu with systemd; `deploy/` holds every file, and [CONTRIBUTING.md](../CONTRIBUTING.md) the details of building and checking a release.

1. **Install** Node.js 26.13.1 (`web/.node-version`), pnpm 12.18.0, PostgreSQL 18, Caddy 2, and `nftables`.
2. **Database.** `deploy/setup-database.sh` makes the database with four least-privilege roles (an owner, one that migrates, the web server's, and one for tests) and writes their connection strings to root-only files under `/etc/web-apps/hollerkey/`, and the site's secret to `/var/lib/hollerkey/secret`. Read it first: it names `hollerkey.com`'s paths.
3. **Build.** In `web/`: `pnpm install --frozen-lockfile && pnpm build`. The release is `web/build/` with `web/drizzle/` and `web/package.json` beside it; it needs no `node_modules`. Copy it to `/srv/<your domain>/<release>` and point a `current` link at it. Apply the migrations with `node build/migrate.js`, `DATABASE_URL` set to the migrating role's.
4. **Voice key.** `node build/voice/voice.js derive-key < /var/lib/hollerkey/secret > /var/lib/hollerkey/voice-key`, root-only.
5. **Services.** `deploy/hollerkey-web.service` and `deploy/hollerkey-voice.service` are the units, each with a dynamic user and systemd's sandbox; the voice unit binds only its signalling port and the media port. Change `hollerkey.com` in `ORIGIN`, `VOICE_ORIGINS` and `VOICE_ANNOUNCED_HOST` to your domain, and the release path if yours differs. Install them in `/etc/systemd/system/` and `systemctl enable --now` both.
6. **Firewall.** `deploy/voice-firewall.nft` is loaded by the voice unit before it starts: in a table of its own (`inet hollerkey_voice`) it caps TCP connections to the media port at 32 from one address or IPv6 /64. Open 80, 443 and the media port (UDP and TCP) in the host's firewall (`ufw allow 3479` and so on).
7. **Caddy.** `deploy/hollerkey.com.caddy` is the site: rename it for your domain, change the names in it, and import it from the main Caddyfile. Its rate limits use the `caddy-ratelimit` plugin (`xcaddy build --with github.com/mholt/caddy-ratelimit`); without the plugin, remove the `rate_limit` block, and the web server's and voice service's own limits still hold. Never add an access log: it would record every visitor's address and every invite link.
8. **Check** with `deploy/smoke.sh --voice https://<your domain>`, which checks the pages, `/healthz`, the API and the voice service.

`deploy/update.sh` is `hollerkey.com`'s fix-forward deploy (a candidate release checked beside the live one before the switch, a database dump first, the voice service restarted only when it changed). It names that host's paths and tools (`with-deploy-lock`, `caddy-apply`); read it as a model rather than run it as it is.

## Dynamic DNS

At home, the public address may change. Point a dynamic DNS name (from your router, or a provider such as deSEC or Duck DNS) at it, and use that name as `HOLLERKEY_DOMAIN` (or `VOICE_ANNOUNCED_HOST`): the voice service looks it up again every minute and announces the new address to people who join after a change. Calls already in progress drop and rejoin when the address changes. Forward 80, 443 and the media port from the router to the machine.

## Backups and restoring

A server keeps little: Persistent Channels and their invites, guests' callsigns and the records of who muted or blocked whom, and voice reports with their suspensions, all in PostgreSQL. Ephemeral rooms, the audio and the MLS groups are never stored. Keep the site's secret with the backup: without it every guest becomes a new one, and the tags in the database (keyed by it) match nobody.

With Docker Compose, from `deploy/docker/`:

```sh
# Back up: the database and the secret.
docker compose exec -T postgres pg_dump -U hollerkey -Fc hollerkey > hollerkey-$(date +%F).dump
docker compose run --rm --no-deps --entrypoint cat keys /keys/site/secret > hollerkey-secret
chmod 600 hollerkey-secret

# Restore onto a fresh kit: start the database alone, load the dump, put the
# secret back, then start everything.
docker compose up -d postgres
docker compose exec -T postgres pg_restore -U hollerkey -d hollerkey --clean --if-exists < hollerkey-2026-12-01.dump
docker compose run --rm --no-deps -T --entrypoint sh keys -c 'cat > /keys/site/secret' < hollerkey-secret
docker compose up -d
```

On a systemd host, `pg_dump` the database as its owner and copy `/var/lib/hollerkey/secret`. Run a restore onto a scratch database now and then: a backup never restored is a hope.

## The iPhone and iPad app

The app talks to `hollerkey.com` until it is given another server, by `https://` address only (a release build refuses plain HTTP):

- **Add it by hand:** on the console, tap the server's name, then *Add a server…*, and type your domain.
- **Open an invite link:** the first link to a server the app has not used asks, naming the server, before the app sends it anything, even a request for an identity (`Q-7`). A link opens the app only if your server names the app in its association file, which needs the app's team ID: links to your server open in the browser otherwise, and the app's console joins them by their spoken code or by scanning the Invite Sheet's QR code.
- **Join by code or QR code:** the console's *Channel code or link* field takes a spoken code (on the server the console is on), a link's code or a whole link, and its scanner reads an Invite Sheet's QR code.

Your server's certificate must be one the phone trusts, which Caddy's from Let's Encrypt is. Each server has its own identity on the phone, kept in its Keychain.

## What the server sees

The server relays encrypted audio it cannot open: every frame is sealed in the browser or app with keys the server never holds ([security](https://hollerkey.com/security), [voice.md](voice.md)). It does see, as `hollerkey.com` does:

- who connects, by IP address, and when (it keeps no log of them unless you add one: keep Caddy's access log off);
- callsigns, room membership and who is talking when (the floor and the voice connections, never the words);
- Persistent Channels' names and invites, and records of mutes, blocks and reports.

Tell the people who use your server what you keep. `hollerkey.com`'s [privacy page](https://hollerkey.com/privacy) is what HollerKey keeps by default.
