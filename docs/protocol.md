# The HollerKey room protocol

How a client talks to the room server: the HTTP API under `/api/` and the WebSocket on `/ws`. This is **protocol version 1**.

[`web/src/lib/protocol-v1.ts`](../web/src/lib/protocol-v1.ts) is the source of truth for every body and message. This page describes it in prose. The server checks what clients send against it ([`web/src/lib/server/api/protocol.ts`](../web/src/lib/server/api/protocol.ts)), and the iPhone and iPad app's Swift types are generated from it (`pnpm protocol:swift`, from `P4.1`).

Voice has its own protocol on `/voice`, spoken to the voice service: [voice signalling v1](#voice-signalling-v1), below, whose source is [`web/src/lib/voice/signalling.ts`](../web/src/lib/voice/signalling.ts).

**What is served so far.** The configuration, guest sessions, the socket's opening, rooms: making one, Drop a Line, joining and leaving, and voice tokens (`P2.1`), the floor of a Walkie-Talkie channel (`P2.3`), the invite suite: link policies, spoken codes, rotation and revocation (`P2.2`), and safety: mute, block and voice reports (`P2.5a`). Moderation joins this page with the step that builds it. Nothing here describes a message the server does not yet answer.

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
{ "protocol": 1, "callsign_min": 2, "callsign_max": 24, "oldest_app_build": 5 }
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

From that moment no session or socket opens as the guest. They leave every room they are in, and a room they leave empty closes at once; no room admits them by id again. Every socket of theirs receives an `error` with code `unauthorized` and closes with `4401`. Their row is erased, with every mute, block, report and suspension that names them, on either side. The next `POST /api/session` makes someone new.

## Rooms

A room is one of three modes (D-4): `walkie_talkie`, `call` or `meeting`. It is **ephemeral** unless made **persistent** (D-6):

- An **ephemeral room** lives in the room server's memory alone. It and its invites write no row to the database. It closes the moment its last member leaves, and its invites stop working. When the last member's socket drops instead (a reload, a lost network, a missed ping), it waits 20 seconds for them to come back first (`Q-16`). A room nobody joins within two minutes of being made closes too.
- A **Persistent Channel** is kept in the database: its row in `rooms`, and only the SHA-256 of each invite's code in `room_invites`. It survives a restart of the server: the first join through one of its invites after a restart loads it again. Each join keeps it 30 more days (`Q-9`); after 30 days with no join it is removed with its invites. An empty channel leaves the server's memory as an ephemeral room would, and stays stored.

A room holds 50 people (`Q-5`); a Drop a Line call holds two. A guest is in at most four rooms at once.

Rooms carry no name a person typed (D-1). The server names each one, such as `Channel Kilo 27`; people label their channels on their own devices (Saved Channel Presets, `P2.5`).

### Invites

An invite is a code of 16 base64url characters (96 random bits) and its link, `/r/<code>`. A Room Secret, when a room has one, is added by the client as `#k=…` and never reaches the server. An invite may also carry a **spoken code**, `XXXX-XXXX` from `23456789ABCDEFGHJKMNPQRSTVWXYZ` (30 characters, none of `0 O 1 I L U`; about 39 bits), to read aloud or type: it opens the same invite as its link, and a join through either counts against it once. The server keeps only `SHA-256("invite:v1:" + code)`, and `SHA-256("invite:v1:spoken:" + spoken)` for a spoken code in its `XXXX-XXXX` form, so a copy of its database or memory opens no room, and looks a code up by that hash. A code that is unknown, used up, expired, revoked or wrong in shape gets the same answer as a room that has closed: `not_found`.

A client joins by a spoken code exactly as by a link's code: `join` with `invite` set to what was typed. Either case, a hyphen, a space or neither between the halves (`ab3d ef7h`) are all read. Because a spoken code is short, each guest may try ten, then one a minute, and each network thirty, then one every 20 seconds, whether they open anything or not (`rate_limited` beyond that). A link's code is not counted.

An invite is one of four **kinds**:

| Kind | Stops working |
| --- | --- |
| `permanent` | When it is revoked or rotated away, or its ephemeral room burns. Every room gets one when it is made. |
| `expiring` | After 15 minutes, an hour or a day (`expires_at`). |
| `one_time` | After the first person joins through it. Drop a Line's link is one. |
| `max_uses` | After the n-th person joins through it (`max_uses`, up to 100). |

A one-time or counted invite may expire as well. An invite counts only for someone the room had not let in before: its maker opening their own link uses nothing up. Each invite has an `id`, derived from its hash, that names it for revocation and opens nothing. A room holds at most 64 invites that still work.

**Rotation and revocation.** The room's host may revoke one invite, or rotate: revoke every invite of the room and get one new permanent link. Either takes effect at once. Nobody already in the room leaves, and whoever the room admitted may still come back by its id. A revoked or rotated-away invite of a Persistent Channel leaves no row; the daily tidy removes rows of invites used up or expired.

### Who may join by the room's id

The room **admits** its maker, and everyone who joins through an invite. While the room runs, an admitted guest may join again by the room's id alone, as after a reload or from a second tab. Anyone else needs an invite. A guest who burns their identity is never admitted again. A persistent channel loaded after a restart has admitted nobody yet: everyone comes back through an invite.

### `POST /api/rooms`

Make a room. The maker is admitted and joins it on the socket by its id.

```json
{ "mode": "walkie_talkie", "persistent": false, "floor": { "control": "single", "seconds": 60 } }
```

`persistent` and `lobby` may be left out (`false`). `lobby` turns on the room's waiting lobby ([Moderation](#moderation)). `floor` sets how a Walkie-Talkie channel shares the air ([The floor](#the-floor-of-a-walkie-talkie-channel)); left out or `null`, a channel gets Single-Speaker Floor Control with a 60-second timer (`Q-18`). Other modes keep it for later and ignore it. A timer other than 15, 30, 60 or 120 seconds is a `400`. The answer is `201`:

```json
{
  "room": {
    "id": "r_Xq3k9TzA1bC7dE2f",
    "name": "Channel Kilo 27",
    "mode": "walkie_talkie",
    "persistent": false,
    "direct": false,
    "status": "open",
    "capacity": 50,
    "expires_at": null,
    "host": null,
    "floor": { "control": "single", "seconds": 60, "holder": null, "left_ms": null },
    "members": [],
    "locked": false,
    "lobby": false,
    "hands": [],
    "waiting": []
  },
  "invite": {
    "id": "Hq0wq3mZ8cFtYb1x",
    "code": "pQ7xT2mN9aBcDeF0",
    "path": "/r/pQ7xT2mN9aBcDeF0",
    "kind": "permanent",
    "spoken": null,
    "expires_at": null,
    "max_uses": null
  }
}
```

For a Persistent Channel `expires_at` is when it is removed if nobody joins, in seconds since the epoch, shown when it is made. A guest may make ten rooms at once, then one every 30 seconds (`429` with `Retry-After` beyond that). `503` says the server holds as many rooms as it can (2,000).

### `POST /api/rooms/quick`

**Drop a Line**: a 1-on-1 call in one tap. No body. The answer is as above, for an ephemeral `call` room with `direct: true`, `capacity: 2`, `status: "ringing"`, and a `one_time` invite to send to the other person. The room rings until they join, and is `open` from then.

### `POST /api/rooms/{id}/voice`

A member's way into the room's voice. No body. Only a guest in the room, with a socket in it, gets one (`403` otherwise); a server without a voice service answers `503`.

```json
{ "room": "r_Xq3k9TzA1bC7dE2f", "member": 0, "token": "v1.…", "url": "/voice" }
```

The token is single-use and lasts 60 seconds. The client opens `url` on the server's own origin and speaks [voice signalling v1](#voice-signalling-v1) with it. Before it answers, the server sends the voice service the room's member list again, so a voice service that has just restarted knows the room's people before the token reaches it.

### `POST /api/rooms/{id}/invites`

A member of the room makes another way in. Every field may be left out.

```json
{ "expires_in": 3600, "max_uses": 5, "spoken": true }
```

`expires_in` is `900`, `3600` or `86400` seconds, or `null` for as long as the room; `max_uses` is `1` (a one-time link) to `100`, or `null` for anyone; `spoken` asks for a spoken code too. The answer, `201`, is the new invite, its codes shown this once:

```json
{
  "id": "u2Vb8kQx0PzLm4Ra",
  "code": "Zt5nR8wq2LxYb7cA",
  "path": "/r/Zt5nR8wq2LxYb7cA",
  "kind": "max_uses",
  "spoken": "K7QM-4TZX",
  "expires_at": 1800003600,
  "max_uses": 5
}
```

`404` says the guest is not in the room, `403` that it is a Drop a Line call (which has its one link), `409` that the room holds 64 invites that work already, `400` a lifetime or count it does not offer. A guest may make 20 invites at once, then one every 10 seconds (`429` with `Retry-After`).

### `POST /api/rooms/{id}/invites/rotate`

The room's host replaces every invite of the room with one new permanent link, answered as above (`200`). The body may be left out; `{ "spoken": true }` gives the new link a spoken code. Only the host may (`403`), and not in a Drop a Line call. It counts as a new invite against the same limit.

### `DELETE /api/rooms/{id}/invites/{invite}`

The room's host revokes one invite, by its `id`. `204`, or `404` when the room has no such invite (one revoked already, or of another room), `403` for anyone but the host.

### What the voice service is told

After every change to who is in a room, the room server sends the voice service the room's member list on loopback (`POST /members`, signed with the voice key, `voice-members:v1:`): each member's number and `ref`, never their guest id. The voice service takes out at once whoever is no longer on it, which starts a new epoch of the room's MLS group. A list the voice service has not taken is sent again after 1 second, then twice as long each time up to 30 seconds, until it arrives or a newer list replaces it. When a room closes, its last list is empty. Each list also names the pairs of members who blocked each other, and whoever's speaking is suspended and until when ([Safety](#safety)).

## Safety

People name each other by `ref`, the reference a room shows for each member. A guest can mute, block or report only someone who is in a running room with them.

- A **mute** is the muter's own. Their page or app turns that person down to silence. Nothing else changes, and the muted person is told nothing.
- A **block** stops audio both ways in every room the two share: the voice service hears the pair in each member list and gives neither a consumer of the other. Nobody leaves a room. A block replaces a mute of the same person.
- A **voice report** says someone said something in a room's voice that should not be said. Voice is never recorded, so it carries no audio: who, about whom, in which room, and the reporter's network as a keyed hash, never an address. A reporter counts once per person and room. Reports from three people, in three rooms, from three networks within a day suspend that person's speaking for a day (`Q-19`): the voice service refuses their audio (`not-allowed`) and they may still listen. So a few friends in one room, or one person with guests on one network, cannot silence anyone. Every report is also kept for the review the owner does by hand within 7 days (`Q-8`). Burning an identity erases its mutes, blocks, reports and suspension.

### `GET /api/relations`

Everyone this guest muted or blocked:

```json
{ "relations": [{ "ref": "9f2c41d07a6be853", "kind": "block" }] }
```

### `PUT /api/relations/{ref}`

Mute or block someone in a room with this guest: `{ "kind": "mute" }` or `{ "kind": "block" }`. `204`, or `404` when nobody by that reference is in a room with them (themselves included).

### `DELETE /api/relations/{ref}`

Undo a mute or a block, whether or not the two still share a room. `204`, or `404` when there was none.

### `POST /api/reports`

```json
{ "room": "r_Xq3k9TzA1bC7dE2f", "ref": "9f2c41d07a6be853" }
```

Both must be in the room (`404` otherwise). The answer is `204` whether the report counted, repeated an earlier one, or suspended someone: the reporter learns nothing of the others. Five reports at once, then one a minute, for each guest (`429`).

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
| `join` | `room` or `invite`, the other `null` or left out | Join a room through an invite's code (a link's, or a spoken `XXXX-XXXX`), or by its id if the room admitted the guest before. |
| `leave` | `room` | Leave the room. Every socket of the guest leaves it with this one. |
| `floor.claim` | `room` | The key went down: ask to transmit on a Walkie-Talkie channel. |
| `floor.release` | `room` | The key came up. Ignored unless the guest holds the floor. |
| `floor.break_in` | `room` | The host takes the floor from whoever holds it. |
| `floor.policy` | `room`, `control`, `seconds` | The host changes the channel's floor: `single` or `open`, and the timer. |
| `hand.raise` | `room` | Raise the guest's hand: the end of the room's queue. |
| `hand.lower` | `room` | Lower the guest's own hand. |
| `hand.dismiss` | `room`, `member` | The host lowers someone's hand. |
| `host.transfer` | `room`, `member` | The host hands the room to another member. |
| `room.lock` | `room`, `locked` | The host locks or unlocks the room. |
| `room.lobby` | `room`, `lobby` | The host turns the waiting lobby on or off. Off lets in whoever waits, as far as the room has space. |
| `lobby.admit` | `room`, `ref` | The host lets someone waiting in. |
| `lobby.decline` | `room`, `ref` | The host turns someone waiting down. |
| `mute.all` | `room` | The host asks everyone else to mute. |
| `unmute.ask` | `room`, `member` | The host asks one member to unmute. |
| `room.mode` | `room`, `mode` | The host switches the room's mode live. Not in a Drop a Line call. |
| `member.kick` | `room`, `member` | The host removes a member, who cannot come back while the room runs. |

Any other message is answered with `error`, code `bad_request`.

A guest is a **member** of a room while at least one of their sockets is in it: a second tab joins as the same person, and only that socket hears the room's state. A socket that closes takes its guest out of every room where it was their last. Each member has a **member number** for the room's voice, kept while they stay and not given to anyone else while the room runs.

### Server to client

| Message | Fields | Meaning |
| --- | --- | --- |
| `welcome` | `protocol: 1`, `ref`, `callsign` | The answer to `hello`. |
| `guest` | `ref`, `callsign` | The guest's own callsign changed, perhaps in another tab. |
| `room` | `room`: the room's whole state | Sent to every socket in the room after each change: someone joined or left, took a new callsign, or answered a Drop a Line call. Also the answer to a `join`. |
| `left` | `room`, `reason` | This socket is no longer in the room: `left` when the guest left it (or stopped knocking), `closed` when the room closed with them waiting in its lobby, `kicked` when the host removed them, `declined` when the host turned their knock down. |
| `waiting` | `room`, `name` | The join knocked: the socket waits in the room's lobby, outside the room and its voice, until a `room` message (admitted) or a `left` (`declined`, `closed`). |
| `muted` | `room` | The host asked everyone to mute: the client mutes its microphone, or lets go of its key. |
| `unmute.asked` | `room` | The host asks this guest to unmute. The client shows it; only the person's own gesture unmutes them. |
| `floor.granted` | `room`, `left_ms` | The answer to a claim or a break-in that succeeded, on that socket alone: it may transmit now, for `left_ms` more milliseconds (`null` with Open PTT). |
| `floor.busy` | `room`, `holder` | The answer to a claim while someone else holds the floor, on that socket alone: it may not transmit. |
| `floor.state` | `room`, `floor` | The floor changed and nothing else did; sent to every socket in the room. A `room` message carries the floor too. |
| `floor.revoked` | `room`, `reason` | The server took the floor back from this guest, sent to each of their sockets in the room: `timeout` when the timer ran out, `break_in` when the host took it. Stop transmitting. |
| `error` | `code`, `message` | A message was refused. `message` is a sentence for the person. |

A room's state:

| Field | What |
| --- | --- |
| `id` | `r_` and 16 base64url characters. Members see it; it lets nobody in who was not admitted. |
| `name` | The name the server gave it. |
| `mode` | `walkie_talkie`, `call` or `meeting`. |
| `persistent` | A Persistent Channel. |
| `direct` | A Drop a Line call. |
| `status` | `ringing` for a Drop a Line call nobody has answered yet, else `open`. |
| `capacity` | 50, or 2 for a Drop a Line call. |
| `expires_at` | For a Persistent Channel, when it is removed if nobody joins, in seconds since the epoch; else `null`. |
| `host` | The member number of the room's host ([Moderation](#moderation)). `null` while nobody is in the room. |
| `floor` | A Walkie-Talkie channel's floor: `{ "control", "seconds", "holder", "left_ms" }`. `null` in the other modes. |
| `members` | `{ "member", "ref", "callsign" }` for each person, in the order they joined. |
| `locked` | Nobody new gets in. |
| `lobby` | Newcomers knock and wait for the host. |
| `hands` | The member numbers of raised hands, the first raised first. |
| `waiting` | `{ "ref", "callsign" }` of each guest waiting in the lobby, the first to knock first, in the host's state alone; everyone else sees `[]`. |

### Moderation

Moderation (`P2.4`, `D-4`) works in every mode except where noted. Every message but `hand.raise` and `hand.lower` is the host's alone (`not_allowed` from anyone else); one that names the host themselves (a transfer, a kick, an unmute asked) is `bad_request`, and a member number nobody holds is `not_found`.

- **The host.** The room's maker is its host. When the host leaves or their last socket drops, whoever has been in the room longest becomes host (`Q-17`), so a meeting never stalls locked or unmoderated. The host may hand the room on (`host.transfer`). A maker who returns takes the host back, unless they handed it on themselves. A Persistent Channel keeps a hash of its id and its maker's guest id (`rooms.host_token_hash`, the "host token"): after a restart, the guest whose session matches it takes the host on returning. The row names nobody.
- **Hands.** Any member raises or lowers their hand; the queue is in the room's state for everyone (`hands`). A hand goes down with whoever leaves.
- **The lock.** A locked room refuses anyone it has not admitted before with `room_locked`. Its members, and whoever it admitted (after a reload, say), come back. The lock is not kept: a Persistent Channel that leaves memory opens unlocked.
- **The waiting lobby.** With `lobby` on, a guest the room has not admitted who joins through an invite **knocks**: the invite counts as used, and the socket hears `waiting`. They are not a member, are not in the voice service's list, and get no voice token (`403`) until the host sends `lobby.admit` with their `ref`; then every socket they knocked from is in the room, and everyone hears `room`. `lobby.decline` sends them `left` with `declined`; they never entered the room's MLS group. The room's maker never knocks, nor does anyone the room admitted before, nor someone joining a room with nobody in it (there is no host to answer). A lobby holds 50 people. A Persistent Channel keeps its lobby setting (`rooms.options.lobby`).
- **Mute all, and asking to unmute.** `mute.all` sends `muted` to every other member's sockets; the client mutes. `unmute.ask` sends `unmute.asked` to one member; the client shows it and waits for the person. The server never unmutes anyone, and these change nothing in the room's state.
- **Switching the mode.** `room.mode` switches between `walkie_talkie`, `call` and `meeting` live: nobody leaves the room or its voice, and the MLS group carries on. Leaving Walkie-Talkie mode frees the floor. A Persistent Channel keeps its new mode.
- **A kick.** `member.kick` sends each socket of that member `left` with `kicked`, and the voice service hears the room's list without them at once: it proposes their MLS `Remove`, the next commit moves the epoch on, and they cannot open a single later frame ([voice.md](voice.md)). They may not come back while the room runs: through any invite they are refused `not_allowed`, and by the room's id `not_found`.

### The floor of a Walkie-Talkie channel

A Walkie-Talkie channel shares the air in one of two ways (`D-4`, `Q-18`), which its host chooses and may change at any time:

- **Single-Speaker Floor Control** (`single`, the default): one member at a time holds the floor. A claim is granted when nobody holds it and answered `floor.busy` when someone else does. A holder who claims again keeps their turn and the time it has left.
- **Open PTT** (`open`): nobody holds the floor. Every claim is granted at once, and anyone keys up, up to the voice service's speaker cap (16, or 8 in a room of more than 25 people: `Q-15`, [voice.md](voice.md)).

The holder keeps the floor until they send `floor.release`, leave the room, burn their identity, or **the socket that claimed it closes** (a reload, a lost network, or a ping it did not answer within 15 seconds). A turn never lasts longer than the channel's **transmission timer**: 15, 30, 60 or 120 seconds, 60 by default. When it runs out, the server takes the floor back (`floor.revoked`, `timeout`), so a stuck key or a dropped connection never locks a channel. The host may **break in**: they take the floor at once, with a fresh turn, and the holder hears `floor.revoked` with `break_in`. Switching to Open PTT frees the floor; a new timer applies from the next turn. A Persistent Channel keeps its floor policy across restarts (`rooms.options`).

A client never sends audio for a claim before `floor.granted` arrives, and stops the moment it hears `floor.revoked`, or a `floor.state` that names someone else as holder (`web/src/lib/room/talk-key.ts`). Floor messages in a room of another mode are `bad_request`; from a socket not in the room, `not_found`.

```json
{ "type": "floor.claim", "room": "r_Xq3k9TzA1bC7dE2f" }
{ "type": "floor.granted", "room": "r_Xq3k9TzA1bC7dE2f", "left_ms": 60000 }
{ "type": "floor.state", "room": "r_Xq3k9TzA1bC7dE2f", "floor": { "control": "single", "seconds": 60, "holder": 0, "left_ms": 60000 } }
```

### Error codes

| Code | Meaning |
| --- | --- |
| `bad_request` | The message is not JSON, has no `type`, breaks a rule, or is not served here. |
| `unauthorized` | There is no session, or the identity was burned. The socket closes. |
| `rate_limited` | Too many messages, too many sockets for one guest, or too many rooms at once. |
| `not_found` | No open room by that id admits the guest, or the invite opens no room. The two are not told apart. |
| `room_full` | The room holds as many people as it can, or its lobby is full. |
| `not_allowed` | Only the room's host may do that (moderation, break in, change the floor); a Drop a Line call stays a call; or the host removed this guest from the room. |
| `room_locked` | The room is locked: nobody new gets in. |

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
| New rooms | 10 at once, then 1 every 30 seconds, for each guest |
| New invites and rotations | 20 at once, then 1 every 10 seconds, for each guest |
| Spoken codes tried | 10 at once, then 1 a minute, for each guest; 30 at once, then 1 every 20 seconds, for each network |
| Invites that work, in one room | 64 |
| Voice reports | 5 at once, then 1 a minute, for each guest |
| Rooms one guest is in | 4 at once |
| Rooms in memory | 2,000 |

A **network** is an IPv4 address, or an IPv6 `/64`: a phone on IPv6 holds a whole `/64` and moves within it. The server never keeps or logs an address or a network as text. Limits are kept under a keyed hash of the network.

## Other paths the server answers

| Path | What |
| --- | --- |
| `/healthz` | `{"status":"ok","revision":"<commit>","database":"ok"}`, never cached. `503` when a check fails or the server is stopping. `database` is there when the server has one. |
| `/.well-known/apple-app-site-association` | Which links open the app: `/r/*`, a room's invite. Served only when `HOLLERKEY_APPLE_APP_IDS` is set. |
| `/voice-files.json` | The SHA-256 of every file the release's pages run, from `P1.4`. Served only when the release has one. |

### A release candidate

A deploy starts the new release beside the live one, with `HOLLERKEY_CANDIDATE=1`, before it swaps them. A candidate answers `/healthz` and serves pages, and nothing else of the room server: `/api/*` is not answered and `/ws` closes with `1013`. It connects to the same database and only reads. Its `/healthz` adds `schema`, which says every table the release reads is there, and `rooms`, which says every open Persistent Channel restores in this release. It never reads or makes the secret file, and it never finishes a burn or removes an old guest: those are the live server's to do.

## Voice signalling v1

What a client and the voice service (`hollerkey-voice`, P1.4) say to each other on the WebSocket at `/voice`. [`web/src/lib/voice/signalling.ts`](../web/src/lib/voice/signalling.ts) is the source of truth; [docs/voice.md](voice.md#the-voice-service-as-built-p14) describes the design. It is apart from room protocol v1, which it never changes, and has a version of its own: `VOICE_PROTOCOL` is 1, and the service answers no other.

**Messages.** Every message is one JSON text frame of at most 32 KiB; a binary frame or a larger one closes the socket (`4400`). A client sends requests, each with an `id` of its own choosing and a `type`, and the service answers each with the same `id` and `ok`, in the order they arrived: `{ "id": 3, "ok": true, ... }`, or `{ "id": 3, "ok": false, "error": "too-many" }`. The service also sends notices, which have `notice` and no `id`. MLS messages and GroupInfos travel as base64 (with padding) of their RFC 9420 TLS encoding.

**Who may come in.** The first message is `hello` with `v`, `room` and `token`, sent within 10 seconds. The token comes from the room server (P2.1) to a member of the room and reads `v1.<room>.<member>.<publicRef>.<expires>.<nonce>.<hmac>`: HMAC-SHA256 under the voice key (derived from the site's secret with the label `hollerkey voice token key v1`) over the same fields, the signed text starting `voice:v1:`. It lasts 60 seconds and admits one socket. A guest's id is never in it. The room server tells the service who the room's members are (`POST /members` on loopback, below), and the service lets in nobody else. One socket a member: a second one for the same member number replaces the first (`4409`).

| Request | Fields | Answer |
| --- | --- | --- |
| `hello` | `v`, `room`, `token` | `peer` (this socket's name), `member` and `publicRef` (what the token says), `service` and `group` (for the MLS group), `groupInfo` (null: create the group), `routerRtpCapabilities` (without the audio-level extension), `peers`, `silenced` (until when this person may not speak, in ms, or null) |
| `group.create` | `groupInfo` | `epoch`, `leaf` |
| `group.commit` | `commit`, `groupInfo` | `epoch`, `leaf` (the newcomer's own after an external commit, else null) |
| `group.refuse` | `epoch` (the epoch a newcomer's commit made in this member's own epoch would have started) | nothing, whatever the service makes of it |
| `transport.create` | `direction` (`send` or `recv`) | `transport`, `iceParameters`, `iceCandidates`, `dtlsParameters` |
| `transport.connect` | `transport`, `dtlsParameters` | nothing |
| `transport.restart` | `transport` | `iceParameters` (new ICE credentials; everything on the transport stands) |
| `produce` | `transport`, `rtpParameters`, `paused` (optional) | `producer` |
| `producer.pause`, `producer.resume` | none | nothing |
| `consume` | `transport`, `producer`, `rtpCapabilities` | `consumer`, `producer`, `rtpParameters` (the consumer starts paused) |
| `consumer.pause`, `consumer.resume` | `consumer` | nothing |
| `status` | `muted`, `deafened`, `listening` (optional) | nothing; everyone else hears a `peer` notice if it changed |

A refused `group.create` or `group.commit` carries `groupInfo`, the state to start again from: null to create the group, else join it (again).

**A refused join** (P1.5). The service cannot check a Room Secret, so it accepts a newcomer's external commit that every member then refuses. A member that cannot apply a commit made in its own epoch sends `group.refuse` with the epoch that commit started. The service keeps what the group was before each of the latest 16 newcomers' commits, for up to 60 seconds. Once more than half of the members of the epoch before (those still connected, the newcomer left out) have refused that newcomer's commit, the service goes back to that epoch, dropping the commit and every one after it: the newcomer is closed with `4412`, anyone who joined on top of it with `1012` (they come back), and removals still wanted are proposed again.

**Audio.** A client sends audio only once it holds a leaf in the group, and never with the RTP audio-level extension (`not-allowed`). One producer a client, and at most 16 producers not paused in a room at once (Q-5): a `produce` or `producer.resume` past that is refused `too-many`, and the client tries again when someone stops. A walkie-talkie's producer is made with `paused: true` and resumed while its key is held, so it counts only then. A client consumes at most one stream of each other person, and never someone either of them blocked.

| Notice | Fields | What it says |
| --- | --- | --- |
| `mls` | `message` | A commit the service accepted, or a removal it proposes: apply it. |
| `producer` | `peer` | Someone sends audio now (or again, under a new leaf). |
| `consumer.closed` | `consumer` | A stream this client consumed has ended. |
| `left` | `peer` | Someone's socket closed. Their leaf, if they had one, is proposed for removal. |
| `peer` | `peer` | Someone said they muted themself, deafened or listen only, or no longer. |
| `media.reset` | none | The media server started again (its public address changed): every transport is gone. The group stands; make the transports again. |
| `silenced` | `until` | This person may not speak until then (ms), and their producer is closed; null: they may again. |

A `peer` is `{ peer, leaf, producer, muted, deafened }`, with `listening: true` added while it is true. Who a leaf is, a client reads from its own copy of the group, never from the service.

**Errors.** `bad-request`, `unsupported-version`, `bad-token`, `not-member`, `unknown` (something this socket does not have), `too-many`, `not-allowed`, `full` (the service carries as many rooms or people as it is set to), `failed`, and the delivery service's MLS refusals: `malformed`, `no-group`, `group-exists`, `epoch-taken`, `bad-group-info`.

**Close codes.**

| Code | Why |
| --- | --- |
| `1012` | The service is restarting, or the media worker carrying this room died. Come back: a new room and group are made. |
| `4400` | Not voice signalling v1, a frame too large, or no `hello` in time. |
| `4401` | The token was refused. |
| `4403` | The room no longer has this person as a member (they left or were kicked, or the room closed). |
| `4409` | The same member joined again from another socket. |
| `4410` | The group removed this client's leaf. |
| `4412` | The room's members refused this client's join: its Room Secret, or its lack of one, does not match theirs. It does not come back by itself. |
| `4429` | Too many messages, or hellos from one guest. |
| `4503` | The service is full. |
| `4504` | Never sent: a client's own code for audio that could not reach the media server though signalling did, in two sessions running (`room.ts`). |

**Member lists.** `POST /members` on the service's loopback port takes the room server's list of who may be in a room's voice: `{ room, at, members: [{ member, publicRef }], blocks: [[ref, ref]], silenced: [[ref, untilMs]] }`, signed in `x-voice-time` and `x-voice-signature` (HMAC-SHA256 under the voice key over `voice-members:v1:<time>:<body>`, within 30 seconds of the service's clock). It answers 204, or 401 for anything not signed so. A list older than the one applied (`at`) changes nothing. Anyone the list no longer names is closed with `4403` and their leaf proposed for removal. The room server sends a list again, one second later and then twice as long each time up to thirty seconds, until it gets a 204 or a newer list replaces it.

**Limits.** A socket may send 60 messages at once and 20 a second after; a guest 120 at once and 40 a second across all their sockets, and 20 hellos then one every 3 seconds; an address (an IPv4 address or an IPv6 `/64`, by keyed hash) may open 30 sockets then one every 2 seconds. A room holds 50 people. `VOICE_MAX_ROOMS` and `VOICE_MAX_PEOPLE` cap the whole service. A socket that misses one 15-second ping is closed.

