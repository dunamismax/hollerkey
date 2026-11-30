# The HollerKey room protocol

How a client talks to the room server: the HTTP API under `/api/` and the WebSocket on `/ws`. This is **protocol version 1**.

[`web/src/lib/protocol-v1.ts`](../web/src/lib/protocol-v1.ts) is the source of truth for every body and message. This page describes it in prose. The server checks what clients send against it ([`web/src/lib/server/api/protocol.ts`](../web/src/lib/server/api/protocol.ts)), and the iPhone and iPad app's Swift types are generated from it (`pnpm protocol:swift`, from `P4.1`).

Voice has its own protocol on `/voice`, spoken to the voice service. It arrives with `P1.4` and is described in `docs/voice.md`.

**What is served so far.** The configuration, guest sessions, and the socket's opening. Rooms, invites, floor control and moderation join this page with the Phase 2 step that builds each one. Nothing here describes a message the server does not yet answer.

## Ground rules

- **Everything a client sends is untrusted.** Bodies and messages are JSON objects. An unknown field is refused, a whole number must be written as one (`1`, never `1.0`), and a string longer than its limit is refused.
- **Sizes.** An HTTP body may be 16 KiB. A socket frame may be 64 KiB and must be text: a binary frame closes the socket with `1003`.
- **Field names are `snake_case`**, as written here.
- **A newer server never breaks an older app.** Clients ignore fields and message types they do not know. A change that an old client cannot ignore gets a new protocol version, and the server keeps the old readers.
- **No message carries text from one person to another** (D-1). The one piece of free text is a guest's own callsign.

## Who a client is

There are no accounts (D-3). A client is a **guest**, made the first time it asks for a session.

| Name | What it is | Who sees it |
| --- | --- | --- |
| Guest id | `g_` and 16 characters, made by the server | Nobody. It lives only inside the session cookie. |
| `ref` | The first 16 hex digits of SHA-256 of `ref:` and the guest id | Everyone who shares a room with the guest, and the voice service. |
| Callsign | A name such as `Echo Heron 42`, the guest's to change | Everyone who shares a room with the guest. |

### The session cookie

`hk_session` holds `s1.<guest id>.<issued>.<signature>`. `issued` is whole seconds since the epoch, and the signature is HMAC-SHA256, in hex, of `session:s1:<guest id>:<issued>` under the server's secret. No session is stored on the server.

- The cookie is `HttpOnly`, `SameSite=Lax`, `Path=/`, and `Secure` everywhere except plain HTTP on loopback.
- It lasts 180 days. A session more than a day old is issued again on the next `POST /api/session`, so a guest who keeps visiting keeps their identity.
- A guest not seen for 181 days can no longer be opened by any cookie, and the server removes their row.
- The app keeps the cookie's value in the Keychain, one per server, and sends it as a `Cookie` header.

### Origins

Browsers name the page a request comes from in `Origin`. The server refuses, with `403`, every unsafe HTTP request (anything but `GET`, `HEAD` and `OPTIONS`) and every `/ws` handshake whose origin is not the site's own. An opaque origin (`null`) is refused too. A request with no `Origin` comes from a client that is not a browser, such as the app, and is served: it cannot ride on a visitor's cookie.

Two exceptions: a loopback page may call a loopback server (development), and a self-hoster may name further origins in `HOLLERKEY_ALLOWED_ORIGINS`.

### The client header

The app sends `HollerKey-Client: ios/<build>` on every request and handshake. A page sends none. The server uses it only to count, in memory, how many sessions and sockets came from the app and how many from the site.

## HTTP API

Every answer is JSON with `Cache-Control: no-store`. An error is a status code and `{"detail": "<a sentence for the person>"}`.

| Status | When |
| --- | --- |
| `400` | The body is missing, is not JSON, or breaks a rule. `detail` names the field: `Invalid request: callsign: must be a string`. |
| `401` | There is no session, or its guest burned their identity. |
| `403` | The request came from a page of another site. |
| `404`, `405` | No such path, or not that method (with `Allow`). |
| `413` | The body is larger than 16 KiB. |
| `429` | Too many requests. `Retry-After` says how many seconds to wait. Never retry sooner. |

### `GET /api/config`

What a client needs to know before anything else.

```json
{ "protocol": 1, "callsign_min": 2, "callsign_max": 24, "oldest_app_build": 1 }
```

`oldest_app_build` is the oldest build of the app this server still serves. An older build asks to be updated.

### `POST /api/session`

The guest this client is. No body. Without a valid session it makes a guest and sets the cookie.

```json
{ "ref": "3f1c9a0b7d2e4a68", "callsign": "Echo Heron 42", "created": true }
```

`created` says whether this request made the guest. The guest id is never in the body.

### `PATCH /api/guest`

Take a new callsign. Send the one typed, or `null` for a new random one.

```json
{ "callsign": "Night Owl" }
```

The answer is the guest as they now are: `{ "ref": "…", "callsign": "Night Owl" }`. Every open socket of the guest receives a `guest` message.

A callsign is kept normalized (NFKC), trimmed, with runs of spaces made one. It is refused with `400` unless it is 2 to 24 characters of letters and digits, with single spaces, hyphens, apostrophes or full stops between them. So it is one line with no symbols, emoji or links. It is also refused if it holds a blocked word, or claims a role the server gives (`Host`, `Admin`, `Moderator` and the like). Callsigns need not be unique: people are told apart by `ref`.

### `DELETE /api/guest`

Burn this identity. No body. The answer is `204` with a `Set-Cookie` that clears the session.

From that moment no session or socket opens as the guest. Every socket of theirs receives an `error` with code `unauthorized` and closes with `4401`. Their row is erased, with every mute, block, report and suspension that names them, on either side. The next `POST /api/session` makes someone new.

## The socket

`/ws` carries the room protocol as JSON text frames. The handshake carries the session cookie.

1. The client opens `/ws` and sends `hello` within 30 seconds.
2. The server answers `welcome`, and the socket is open as that guest.
3. Messages are handled one at a time, in the order they arrive. A refused message is answered with `error`, and nothing changes.

The server pings every socket every 15 seconds and ends one that has not answered by the next ping. Browsers and `URLSession` answer pings by themselves.

### Client to server

| Message | Fields | Meaning |
| --- | --- | --- |
| `hello` | `protocol: 1` | The first message on every socket. |

Nothing else is served yet: any other message is answered with `error`, code `bad_request`.

### Server to client

| Message | Fields | Meaning |
| --- | --- | --- |
| `welcome` | `protocol: 1`, `ref`, `callsign` | The answer to `hello`. |
| `guest` | `ref`, `callsign` | The guest's own callsign changed, perhaps in another tab. |
| `error` | `code`, `message` | A message was refused. `message` is a sentence for the person. |

### Error codes

| Code | Meaning |
| --- | --- |
| `bad_request` | The message is not JSON, has no `type`, breaks a rule, or is not served here. |
| `unauthorized` | There is no session, or the identity was burned. The socket closes. |
| `rate_limited` | Too many messages, or too many sockets for one guest. |

### Close codes

| Code | Meaning | What a client does |
| --- | --- | --- |
| `1003` | The client sent a binary frame. | Fix the client. |
| `1008` | Refused: no `hello`, a `hello` of another protocol version, no session, too many sockets, or too many messages for too long. An `error` before the close says which. | For `unauthorized`, ask for a session again. For a version mismatch, reload or update. |
| `1009` | A frame was larger than 64 KiB. | Fix the client. |
| `1011` | The server failed while handling a message. | Reconnect. |
| `1012` | The server is restarting, as on a deploy. | Reconnect. |
| `1013` | Rooms are not served here. | Try again later. |
| `4401` | The guest burned their identity. | Start a new session. |

A `hello` of another protocol version is answered with `bad_request` and a message that asks the person to reload the page or update the app.

## Limits

The room server keeps these limits itself. Caddy, the voice service and the media port's firewall keep their own.

| What | Limit |
| --- | --- |
| Unsafe HTTP requests | 60 at once, then 2 a second, for each guest; for each network when there is no session |
| New guests | 30 at once, then 1 every 2 seconds, for each network |
| Socket messages after the `hello` | 60 at once, then 10 a second, for each socket; 50 refusals in a row close it |
| Open sockets | 8 for each guest |

A **network** is an IPv4 address, or an IPv6 `/64`: a phone on IPv6 holds a whole `/64` and moves within it. The server never keeps or logs an address or a network as text. Limits are kept under a keyed hash of the network.

## Other paths the server answers

| Path | What |
| --- | --- |
| `/healthz` | `{"status":"ok","revision":"<commit>","database":"ok"}`, never cached. `503` when a check fails or the server is stopping. `database` is there when the server has one. |
| `/.well-known/apple-app-site-association` | Which links open the app: `/r/*`, a room's invite. Served only when `HOLLERKEY_APPLE_APP_IDS` is set. |
| `/voice-files.json` | The SHA-256 of every file the release's pages run, from `P1.4`. Served only when the release has one. |

### A release candidate

A deploy starts the new release beside the live one, with `HOLLERKEY_CANDIDATE=1`, before it swaps them. A candidate answers `/healthz` and serves pages, and nothing else of the room server: `/api/*` is not answered and `/ws` closes with `1013`. It connects to the same database and only reads. Its `/healthz` adds `schema`, which says every table the release reads is there. It never reads or makes the secret file, and it never finishes a burn or removes an old guest: those are the live server's to do.
