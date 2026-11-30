# The HollerKey room protocol

How a client talks to the room server: the HTTP API under `/api/` and the WebSocket on `/ws`. This is **protocol version 1**.

[`web/src/lib/protocol-v1.ts`](../web/src/lib/protocol-v1.ts) is the source of truth for every body and message. This page describes it in prose. The server checks what clients send against it ([`web/src/lib/server/api/protocol.ts`](../web/src/lib/server/api/protocol.ts)), and the iPhone and iPad app's Swift types are generated from it (`pnpm protocol:swift`, from `P4.1`).

Voice has its own protocol on `/voice`, spoken to the voice service: [voice signalling v1](#voice-signalling-v1), below, whose source is [`web/src/lib/voice/signalling.ts`](../web/src/lib/voice/signalling.ts).

**What is served so far.** The configuration, guest sessions, and the socket's opening. Rooms, invites, floor control and moderation join this page with the Phase 2 step that builds each one. Nothing here describes a message the server does not yet answer.

## Ground rules

- **Everything a client sends is untrusted.** Bodies and messages are JSON objects. An unknown field is refused, a whole number must be written as one (`1`, never `1.0`), and a string longer than its limit is refused.
- **Sizes.** An HTTP body may be 16 KiB. A socket frame may be 64 KiB and must be text: a binary frame closes the socket with `1003`.
- **Field names are `snake_case`**, as written here.
- **A newer server never breaks an older app.** Clients ignore fields and message types they do not know. A change that an old client cannot ignore gets a new protocol version, and the server keeps the old readers.
- **No message carries text from one person to another** (D-1). The one piece of free text is a guest's own callsign.

## Who a client is

There are no accounts (D-3). A client is a **guest**, made the first time it asks for a session.

| Name     | What it is                                                    | Who sees it                                                       |
| -------- | ------------------------------------------------------------- | ----------------------------------------------------------------- |
| Guest id | `g_` and 16 characters, made by the server                    | Nobody. It lives only inside the session cookie.                  |
| `ref`    | The first 16 hex digits of SHA-256 of `ref:` and the guest id | Everyone who shares a room with the guest, and the voice service. |
| Callsign | A name such as `Echo Heron 42`, the guest's to change         | Everyone who shares a room with the guest.                        |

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

| Status       | When                                                                                                                         |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `400`        | The body is missing, is not JSON, or breaks a rule. `detail` names the field: `Invalid request: callsign: must be a string`. |
| `401`        | There is no session, or its guest burned their identity.                                                                     |
| `403`        | The request came from a page of another site.                                                                                |
| `404`, `405` | No such path, or not that method (with `Allow`).                                                                             |
| `413`        | The body is larger than 16 KiB.                                                                                              |
| `429`        | Too many requests. `Retry-After` says how many seconds to wait. Never retry sooner.                                          |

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

| Message | Fields        | Meaning                            |
| ------- | ------------- | ---------------------------------- |
| `hello` | `protocol: 1` | The first message on every socket. |

Nothing else is served yet: any other message is answered with `error`, code `bad_request`.

### Server to client

| Message   | Fields                           | Meaning                                                        |
| --------- | -------------------------------- | -------------------------------------------------------------- |
| `welcome` | `protocol: 1`, `ref`, `callsign` | The answer to `hello`.                                         |
| `guest`   | `ref`, `callsign`                | The guest's own callsign changed, perhaps in another tab.      |
| `error`   | `code`, `message`                | A message was refused. `message` is a sentence for the person. |

### Error codes

| Code           | Meaning                                                                       |
| -------------- | ----------------------------------------------------------------------------- |
| `bad_request`  | The message is not JSON, has no `type`, breaks a rule, or is not served here. |
| `unauthorized` | There is no session, or the identity was burned. The socket closes.           |
| `rate_limited` | Too many messages, or too many sockets for one guest.                         |

### Close codes

| Code   | Meaning                                                                                                                                                              | What a client does                                                                     |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `1003` | The client sent a binary frame.                                                                                                                                      | Fix the client.                                                                        |
| `1008` | Refused: no `hello`, a `hello` of another protocol version, no session, too many sockets, or too many messages for too long. An `error` before the close says which. | For `unauthorized`, ask for a session again. For a version mismatch, reload or update. |
| `1009` | A frame was larger than 64 KiB.                                                                                                                                      | Fix the client.                                                                        |
| `1011` | The server failed while handling a message.                                                                                                                          | Reconnect.                                                                             |
| `1012` | The server is restarting, as on a deploy.                                                                                                                            | Reconnect.                                                                             |
| `1013` | Rooms are not served here.                                                                                                                                           | Try again later.                                                                       |
| `4401` | The guest burned their identity.                                                                                                                                     | Start a new session.                                                                   |

A `hello` of another protocol version is answered with `bad_request` and a message that asks the person to reload the page or update the app.

## Limits

The room server keeps these limits itself. Caddy, the voice service and the media port's firewall keep their own.

| What                              | Limit                                                                                  |
| --------------------------------- | -------------------------------------------------------------------------------------- |
| Unsafe HTTP requests              | 60 at once, then 2 a second, for each guest; for each network when there is no session |
| New guests                        | 30 at once, then 1 every 2 seconds, for each network                                   |
| Socket messages after the `hello` | 60 at once, then 10 a second, for each socket; 50 refusals in a row close it           |
| Open sockets                      | 8 for each guest                                                                       |

A **network** is an IPv4 address, or an IPv6 `/64`: a phone on IPv6 holds a whole `/64` and moves within it. The server never keeps or logs an address or a network as text. Limits are kept under a keyed hash of the network.

## Other paths the server answers

| Path                                      | What                                                                                                                                                                    |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/healthz`                                | `{"status":"ok","revision":"<commit>","database":"ok"}`, never cached. `503` when a check fails or the server is stopping. `database` is there when the server has one. |
| `/.well-known/apple-app-site-association` | Which links open the app: `/r/*`, a room's invite. Served only when `HOLLERKEY_APPLE_APP_IDS` is set.                                                                   |
| `/voice-files.json`                       | The SHA-256 of every file the release's pages run, from `P1.4`. Served only when the release has one.                                                                   |

### A release candidate

A deploy starts the new release beside the live one, with `HOLLERKEY_CANDIDATE=1`, before it swaps them. A candidate answers `/healthz` and serves pages, and nothing else of the room server: `/api/*` is not answered and `/ws` closes with `1013`. It connects to the same database and only reads. Its `/healthz` adds `schema`, which says every table the release reads is there. It never reads or makes the secret file, and it never finishes a burn or removes an old guest: those are the live server's to do.

## Voice signalling v1

What a client and the voice service (`hollerkey-voice`, P1.4) say to each other on the WebSocket at `/voice`. [`web/src/lib/voice/signalling.ts`](../web/src/lib/voice/signalling.ts) is the source of truth; [docs/voice.md](voice.md#the-voice-service-as-built-p14) describes the design. It is apart from room protocol v1, which it never changes, and has a version of its own: `VOICE_PROTOCOL` is 1, and the service answers no other.

**Messages.** Every message is one JSON text frame of at most 32 KiB; a binary frame or a larger one closes the socket (`4400`). A client sends requests, each with an `id` of its own choosing and a `type`, and the service answers each with the same `id` and `ok`, in the order they arrived: `{ "id": 3, "ok": true, ... }`, or `{ "id": 3, "ok": false, "error": "too-many" }`. The service also sends notices, which have `notice` and no `id`. MLS messages and GroupInfos travel as base64 (with padding) of their RFC 9420 TLS encoding.

**Who may come in.** The first message is `hello` with `v`, `room` and `token`, sent within 10 seconds. The token comes from the room server (P2.1) to a member of the room and reads `v1.<room>.<member>.<publicRef>.<expires>.<nonce>.<hmac>`: HMAC-SHA256 under the voice key (derived from the site's secret with the label `hollerkey voice token key v1`) over the same fields, the signed text starting `voice:v1:`. It lasts 60 seconds and admits one socket. A guest's id is never in it. The room server tells the service who the room's members are (`POST /members` on loopback, below), and the service lets in nobody else. One socket a member: a second one for the same member number replaces the first (`4409`).

| Request                             | Fields                                                                                     | Answer                                                                                                                                                                                                                                                                                                |
| ----------------------------------- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `hello`                             | `v`, `room`, `token`                                                                       | `peer` (this socket's name), `member` and `publicRef` (what the token says), `service` and `group` (for the MLS group), `groupInfo` (null: create the group), `routerRtpCapabilities` (without the audio-level extension), `peers`, `silenced` (until when this person may not speak, in ms, or null) |
| `group.create`                      | `groupInfo`                                                                                | `epoch`, `leaf`                                                                                                                                                                                                                                                                                       |
| `group.commit`                      | `commit`, `groupInfo`                                                                      | `epoch`, `leaf` (the newcomer's own after an external commit, else null)                                                                                                                                                                                                                              |
| `group.refuse`                      | `epoch` (the epoch a newcomer's commit made in this member's own epoch would have started) | nothing, whatever the service makes of it                                                                                                                                                                                                                                                             |
| `transport.create`                  | `direction` (`send` or `recv`)                                                             | `transport`, `iceParameters`, `iceCandidates`, `dtlsParameters`                                                                                                                                                                                                                                       |
| `transport.connect`                 | `transport`, `dtlsParameters`                                                              | nothing                                                                                                                                                                                                                                                                                               |
| `transport.restart`                 | `transport`                                                                                | `iceParameters` (new ICE credentials; everything on the transport stands)                                                                                                                                                                                                                             |
| `produce`                           | `transport`, `rtpParameters`, `paused` (optional)                                          | `producer`                                                                                                                                                                                                                                                                                            |
| `producer.pause`, `producer.resume` | none                                                                                       | nothing                                                                                                                                                                                                                                                                                               |
| `consume`                           | `transport`, `producer`, `rtpCapabilities`                                                 | `consumer`, `producer`, `rtpParameters` (the consumer starts paused)                                                                                                                                                                                                                                  |
| `consumer.pause`, `consumer.resume` | `consumer`                                                                                 | nothing                                                                                                                                                                                                                                                                                               |
| `status`                            | `muted`, `deafened`, `listening` (optional)                                                | nothing; everyone else hears a `peer` notice if it changed                                                                                                                                                                                                                                            |

A refused `group.create` or `group.commit` carries `groupInfo`, the state to start again from: null to create the group, else join it (again).

**A refused join** (P1.5). The service cannot check a Room Secret, so it accepts a newcomer's external commit that every member then refuses. A member that cannot apply a commit made in its own epoch sends `group.refuse` with the epoch that commit started. The service keeps what the group was before each of the latest 16 newcomers' commits, for up to 60 seconds. Once more than half of the members of the epoch before (those still connected, the newcomer left out) have refused that newcomer's commit, the service goes back to that epoch, dropping the commit and every one after it: the newcomer is closed with `4412`, anyone who joined on top of it with `1012` (they come back), and removals still wanted are proposed again.

**Audio.** A client sends audio only once it holds a leaf in the group, and never with the RTP audio-level extension (`not-allowed`). One producer a client, and at most 16 producers not paused in a room at once (Q-5): a `produce` or `producer.resume` past that is refused `too-many`, and the client tries again when someone stops. A walkie-talkie's producer is made with `paused: true` and resumed while its key is held, so it counts only then. A client consumes at most one stream of each other person, and never someone either of them blocked.

| Notice            | Fields     | What it says                                                                                                                       |
| ----------------- | ---------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `mls`             | `message`  | A commit the service accepted, or a removal it proposes: apply it.                                                                 |
| `producer`        | `peer`     | Someone sends audio now (or again, under a new leaf).                                                                              |
| `consumer.closed` | `consumer` | A stream this client consumed has ended.                                                                                           |
| `left`            | `peer`     | Someone's socket closed. Their leaf, if they had one, is proposed for removal.                                                     |
| `peer`            | `peer`     | Someone said they muted themself, deafened or listen only, or no longer.                                                           |
| `media.reset`     | none       | The media server started again (its public address changed): every transport is gone. The group stands; make the transports again. |
| `silenced`        | `until`    | This person may not speak until then (ms), and their producer is closed; null: they may again.                                     |

A `peer` is `{ peer, leaf, producer, muted, deafened }`, with `listening: true` added while it is true. Who a leaf is, a client reads from its own copy of the group, never from the service.

**Errors.** `bad-request`, `unsupported-version`, `bad-token`, `not-member`, `unknown` (something this socket does not have), `too-many`, `not-allowed`, `full` (the service carries as many rooms or people as it is set to), `failed`, and the delivery service's MLS refusals: `malformed`, `no-group`, `group-exists`, `epoch-taken`, `bad-group-info`.

**Close codes.**

| Code   | Why                                                                                                                                         |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `1012` | The service is restarting, or the media worker carrying this room died. Come back: a new room and group are made.                           |
| `4400` | Not voice signalling v1, a frame too large, or no `hello` in time.                                                                          |
| `4401` | The token was refused.                                                                                                                      |
| `4403` | The room no longer has this person as a member (they left or were kicked, or the room closed).                                              |
| `4409` | The same member joined again from another socket.                                                                                           |
| `4410` | The group removed this client's leaf.                                                                                                       |
| `4412` | The room's members refused this client's join: its Room Secret, or its lack of one, does not match theirs. It does not come back by itself. |
| `4429` | Too many messages, or hellos from one guest.                                                                                                |
| `4503` | The service is full.                                                                                                                        |
| `4504` | Never sent: a client's own code for audio that could not reach the media server though signalling did, in two sessions running (`room.ts`). |

**Member lists.** `POST /members` on the service's loopback port takes the room server's list of who may be in a room's voice: `{ room, at, members: [{ member, publicRef }], blocks: [[ref, ref]], silenced: [[ref, untilMs]] }`, signed in `x-voice-time` and `x-voice-signature` (HMAC-SHA256 under the voice key over `voice-members:v1:<time>:<body>`, within 30 seconds of the service's clock). It answers 204, or 401 for anything not signed so. A list older than the one applied (`at`) changes nothing. Anyone the list no longer names is closed with `4403` and their leaf proposed for removal. The room server sends a list again, one second later and then twice as long each time up to thirty seconds, until it gets a 204 or a newer list replaces it.

**Limits.** A socket may send 60 messages at once and 20 a second after; a guest 120 at once and 40 a second across all their sockets, and 20 hellos then one every 3 seconds; an address (an IPv4 address or an IPv6 `/64`, by keyed hash) may open 30 sockets then one every 2 seconds. A room holds 50 people. `VOICE_MAX_ROOMS` and `VOICE_MAX_PEOPLE` cap the whole service. A socket that misses one 15-second ping is closed.
