#!/bin/sh
# Self-host diagnostic check for HollerKey's Docker Compose kit (P6B.1, D-12).
#
#   ./doctor.sh              run every check against ./.env and the running stack
#   ./doctor.sh --insecure   skip TLS certificate verification (automatic for localhost)
#   ./doctor.sh --env FILE   read settings from FILE instead of ./.env
#
# Verifies:
#   1. .env settings and running Compose containers (caddy, postgres, web, voice)
#   2. Caddyfile privacy (no access log) and live HTTPS security headers + CSP
#   3. /healthz on web (public + internal) and voice (internal)
#   4. PostgreSQL readiness and applied Drizzle migrations
#   5. Secret and voice-key separation between web and voice containers
#   6. End-to-end UDP and TCP media port (default 3479) reachability via real
#      authenticated STUN Binding probes against the voice SFU, cleaning up its
#      ephemeral room and guest identity afterward (zero database trace)
#
# Uses POSIX sh + Node only (no Python). Falls back to Node inside the voice
# container when Node is not installed on the host.
set -eu

SCRIPT_DIR=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
ENV_FILE="$SCRIPT_DIR/.env"
INSECURE=0

usage() {
	cat <<'EOF'
Usage: ./doctor.sh [--insecure] [--env FILE]

Checks a Docker Compose HollerKey installation:
  - .env settings and container health
  - Caddyfile (no access log) and live HTTPS headers / CSP
  - /healthz on web and voice
  - PostgreSQL migrations
  - secret vs voice-key isolation
  - UDP + TCP media port reachability (real STUN probes)
EOF
}

while [ "$#" -gt 0 ]; do
	case "$1" in
		--insecure) INSECURE=1 ;;
		--env)
			shift
			[ "$#" -gt 0 ] || { echo "doctor: --env needs a file path" >&2; exit 2; }
			ENV_FILE=$1
			;;
		-h | --help)
			usage
			exit 0
			;;
		*)
			echo "doctor: unknown option: $1" >&2
			usage >&2
			exit 2
			;;
	esac
	shift
done

PASS=0
WARN=0
FAIL=0

pass() {
	PASS=$((PASS + 1))
	printf '[PASS] %s\n' "$1"
}

warn() {
	WARN=$((WARN + 1))
	printf '[WARN] %s\n' "$1"
}

fail() {
	FAIL=$((FAIL + 1))
	printf '[FAIL] %s\n' "$1"
}

fix() {
	printf '       Fix: %s\n' "$1"
}

read_env() {
	key=$1
	default=${2:-}
	if [ ! -f "$ENV_FILE" ]; then
		printf '%s' "$default"
		return 0
	fi
	val=$(awk -v k="$key" '
		/^[[:space:]]*#/ || /^[[:space:]]*$/ { next }
		{
			line = $0
			sub(/^[[:space:]]*export[[:space:]]+/, "", line)
			idx = index(line, "=")
			if (idx == 0) next
			name = substr(line, 1, idx - 1)
			gsub(/^[[:space:]]+|[[:space:]]+$/, "", name)
			if (name == k) {
				v = substr(line, idx + 1)
				gsub(/^[[:space:]]+|[[:space:]]+$/, "", v)
				if ((substr(v, 1, 1) == "\"" && substr(v, length(v), 1) == "\"") ||
				    (substr(v, 1, 1) == "'"'"'" && substr(v, length(v), 1) == "'"'"'")) {
					v = substr(v, 2, length(v) - 2)
				}
				found = v
			}
		}
		END { if (found != "") print found }
	' "$ENV_FILE")
	if [ -n "$val" ]; then
		printf '%s' "$val"
	else
		printf '%s' "$default"
	fi
}

echo "HollerKey self-host doctor"
echo "=========================="

# 1. Check Docker Compose and .env
if ! command -v docker >/dev/null 2>&1; then
	fail "Docker is not installed or not in PATH"
	fix "Install Docker Engine with the Compose plugin: https://docs.docker.com/engine/install/"
	exit 1
fi
if ! docker compose version >/dev/null 2>&1; then
	fail "Docker Compose plugin is missing"
	fix "Install the docker-compose-plugin package so 'docker compose' works."
	exit 1
fi
pass "Docker Compose available ($(docker compose version --short 2>/dev/null || echo ok))"

if [ ! -f "$ENV_FILE" ]; then
	fail "Missing $ENV_FILE"
	fix "Run: cp .env.example .env && set HOLLERKEY_DOMAIN and POSTGRES_PASSWORD"
	exit 1
fi

DOMAIN=$(read_env HOLLERKEY_DOMAIN "")
PG_PASS=$(read_env POSTGRES_PASSWORD "")
HTTPS_PORT=$(read_env HOLLERKEY_HTTPS_PORT "443")
MEDIA_PORT=$(read_env HOLLERKEY_MEDIA_PORT "3479")
ORIGIN=$(read_env HOLLERKEY_ORIGIN "")
ANNOUNCED=$(read_env HOLLERKEY_ANNOUNCED_ADDRESS "")
CADDYFILE=$(read_env HOLLERKEY_CADDYFILE "./Caddyfile.example")
REGISTRY=$(read_env HOLLERKEY_IMAGE_REGISTRY "ghcr.io/dunamismax")
IMAGE_TAG=$(read_env HOLLERKEY_IMAGE_TAG "latest")

if [ -z "$ORIGIN" ]; then
	if [ "$HTTPS_PORT" = "443" ]; then
		ORIGIN="https://$DOMAIN"
	else
		ORIGIN="https://$DOMAIN:$HTTPS_PORT"
	fi
fi

if [ "$DOMAIN" = "localhost" ]; then
	INSECURE=1
fi

if [ -z "$DOMAIN" ] || [ "$DOMAIN" = "radio.example.org" ]; then
	fail "HOLLERKEY_DOMAIN is unset or still the placeholder ($DOMAIN)"
	fix "Set HOLLERKEY_DOMAIN in $ENV_FILE to your real DNS name (or 'localhost' for local testing)."
else
	pass "HOLLERKEY_DOMAIN=$DOMAIN (origin: $ORIGIN, media port: $MEDIA_PORT)"
fi

if [ -z "$PG_PASS" ]; then
	fail "POSTGRES_PASSWORD is empty in $ENV_FILE"
	fix "Run: openssl rand -hex 24 and set POSTGRES_PASSWORD in $ENV_FILE."
else
	case "$PG_PASS" in
		*[!A-Za-z0-9_-]*)
			fail "POSTGRES_PASSWORD contains characters that break PostgreSQL URLs"
			fix "Use letters and digits only (e.g. openssl rand -hex 24)."
			;;
		*)
			pass "POSTGRES_PASSWORD is set and URL-safe"
			;;
	esac
fi

# 2. Check Caddyfile has no access log
case "$CADDYFILE" in
	/*) CADDYFILE_PATH=$CADDYFILE ;;
	*) CADDYFILE_PATH="$SCRIPT_DIR/$CADDYFILE" ;;
esac
if [ ! -f "$CADDYFILE_PATH" ]; then
	fail "Caddyfile not found at $CADDYFILE_PATH"
	fix "Keep ./Caddyfile.example or set HOLLERKEY_CADDYFILE to a valid Caddyfile."
elif awk '
	/^[[:space:]]*#/ { next }
	/^[[:space:]]*log([[:space:]]|\{|$)/ { found = 1 }
	END { exit(found ? 0 : 1) }
' "$CADDYFILE_PATH"; then
	fail "Caddyfile enables a 'log' directive (access log records visitor IPs and invite links)"
	fix "Remove the 'log' block from $CADDYFILE_PATH to preserve HollerKey's zero-access-log privacy."
else
	pass "Caddyfile keeps no access log ($CADDYFILE)"
fi

# 3. Check running Compose services
compose() {
	docker compose --project-directory "$SCRIPT_DIR" --env-file "$ENV_FILE" -f "$SCRIPT_DIR/compose.yaml" "$@"
}

ALL_UP=1
for svc in caddy postgres web voice; do
	cid=$(compose ps -q "$svc" 2>/dev/null || true)
	if [ -z "$cid" ]; then
		fail "Service '$svc' is not running"
		ALL_UP=0
		continue
	fi
	state=$(docker inspect --format '{{.State.Status}}' "$cid" 2>/dev/null || echo unknown)
	if [ "$state" != "running" ]; then
		fail "Service '$svc' state is '$state' (expected running)"
		ALL_UP=0
	fi
done
if [ "$ALL_UP" -eq 1 ]; then
	pass "All four long-running services are up (caddy, postgres, web, voice)"
else
	fix "Run: docker compose up -d && docker compose logs --tail=50"
	printf '\nSummary: %d passed, %d warnings, %d failed\n' "$PASS" "$WARN" "$FAIL"
	exit 1
fi

# 4. Internal /healthz checks (web + voice)
WEB_HEALTH=$(compose exec -T web node -e "
	fetch('http://127.0.0.1:4324/healthz')
		.then(async (r) => { console.log(r.status + ' ' + await r.text()); })
		.catch((e) => { console.error(e.message); process.exit(1); });
" 2>/dev/null || true)
case "$WEB_HEALTH" in
	200*'status":"ok'*'database":"ok'*)
		pass "Internal web /healthz ok ($WEB_HEALTH)"
		;;
	*)
		fail "Internal web /healthz failed (${WEB_HEALTH:-no response})"
		fix "Check: docker compose logs --tail=50 web"
		;;
esac

VOICE_HEALTH=$(compose exec -T voice node -e "
	fetch('http://127.0.0.1:4325/healthz')
		.then(async (r) => { console.log(r.status + ' ' + await r.text()); })
		.catch((e) => { console.error(e.message); process.exit(1); });
" 2>/dev/null || true)
case "$VOICE_HEALTH" in
	200*'status":"ok'*)
		pass "Internal voice /healthz ok ($VOICE_HEALTH)"
		;;
	*)
		fail "Internal voice /healthz failed (${VOICE_HEALTH:-no response})"
		fix "Check: docker compose logs --tail=50 voice"
		;;
esac

# 5. PostgreSQL readiness and applied Drizzle migrations
if compose exec -T postgres pg_isready -U hollerkey -d hollerkey >/dev/null 2>&1; then
	MIG_COUNT=$(compose exec -T postgres psql -U hollerkey -d hollerkey -tAc \
		'SELECT count(*) FROM drizzle.__drizzle_migrations' 2>/dev/null | tr -d '[:space:]' || true)
	case "$MIG_COUNT" in
		'' | *[!0-9]* | 0)
			fail "PostgreSQL is up, but Drizzle migrations have not been applied"
			fix "Run: docker compose run --rm migrate"
			;;
		*)
			pass "PostgreSQL 18 ready ($MIG_COUNT Drizzle migrations applied)"
			;;
	esac
else
	fail "PostgreSQL is not accepting connections"
	fix "Check: docker compose logs --tail=50 postgres"
fi

# 6. Secret and voice-key separation
WEB_KEY_INFO=$(compose exec -T web node -e "
	const fs = require('node:fs');
	const crypto = require('node:crypto');
	const hasVoice = fs.existsSync('/keys/voice-key');
	const raw = fs.readFileSync('/keys/secret', 'utf8').trim();
	const mode = (fs.statSync('/keys/secret').mode & 0o777).toString(8);
	const sha = crypto.createHash('sha256').update(raw).digest('hex').slice(0, 12);
	console.log([raw.length, mode, hasVoice ? 'leak' : 'isolated', sha].join(' '));
" 2>/dev/null || true)

VOICE_KEY_INFO=$(compose exec -T voice node -e "
	const fs = require('node:fs');
	const crypto = require('node:crypto');
	const hasSite = fs.existsSync('/keys/secret');
	const raw = fs.readFileSync('/keys/voice-key', 'utf8').trim();
	const mode = (fs.statSync('/keys/voice-key').mode & 0o777).toString(8);
	const sha = crypto.createHash('sha256').update(raw).digest('hex').slice(0, 12);
	console.log([raw.length, mode, hasSite ? 'leak' : 'isolated', sha].join(' '));
" 2>/dev/null || true)

set -- $WEB_KEY_INFO
WEB_LEN=${1:-0}; WEB_MODE=${2:-}; WEB_ISO=${3:-}; WEB_SHA=${4:-}
set -- $VOICE_KEY_INFO
VOICE_LEN=${1:-0}; VOICE_MODE=${2:-}; VOICE_ISO=${3:-}; VOICE_SHA=${4:-}

if [ "$WEB_LEN" -ge 64 ] && [ "$VOICE_LEN" -ge 32 ] &&
   [ "$WEB_MODE" = "400" ] && [ "$VOICE_MODE" = "400" ] &&
   [ "$WEB_ISO" = "isolated" ] && [ "$VOICE_ISO" = "isolated" ] &&
   [ "$WEB_SHA" != "$VOICE_SHA" ]; then
	pass "Key isolation ok (web has 0400 site secret, voice has distinct 0400 derived voice-key)"
else
	fail "Key isolation check failed (web='$WEB_KEY_INFO', voice='$VOICE_KEY_INFO')"
	fix "Re-run key derivation: docker compose run --rm keys && docker compose restart web voice"
fi

# 7. Public HTTPS headers, CSP, /healthz, and end-to-end UDP + TCP media reachability
run_node_probe() {
	if [ "${DOCTOR_USE_DOCKER:-0}" != "1" ] && command -v node >/dev/null 2>&1 &&
	   node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 20 ? 0 : 1)' 2>/dev/null; then
		DOCTOR_ORIGIN="$ORIGIN" \
		DOCTOR_DOMAIN="$DOMAIN" \
		DOCTOR_MEDIA_PORT="$MEDIA_PORT" \
		DOCTOR_ANNOUNCED="$ANNOUNCED" \
		DOCTOR_INSECURE="$INSECURE" \
		node -
	else
		VOICE_IMAGE="$REGISTRY/hollerkey-voice:$IMAGE_TAG"
		docker run --rm -i --network host \
			-e DOCTOR_ORIGIN="$ORIGIN" \
			-e DOCTOR_DOMAIN="$DOMAIN" \
			-e DOCTOR_MEDIA_PORT="$MEDIA_PORT" \
			-e DOCTOR_ANNOUNCED="$ANNOUNCED" \
			-e DOCTOR_INSECURE="$INSECURE" \
			--entrypoint node "$VOICE_IMAGE" -
	fi
}

PROBE_OUT=$(run_node_probe <<'NODE'
'use strict';
const crypto = require('node:crypto');
const dgram = require('node:dgram');
const dns = require('node:dns').promises;
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const tls = require('node:tls');

const origin = process.env.DOCTOR_ORIGIN;
const domain = process.env.DOCTOR_DOMAIN;
const mediaPort = Number(process.env.DOCTOR_MEDIA_PORT || '3479');
const announcedEnv = process.env.DOCTOR_ANNOUNCED || '';
const insecure = process.env.DOCTOR_INSECURE === '1';

const results = [];
const emit = (level, msg, hint) => results.push({ level, msg, hint: hint || '' });

function request(method, path, { cookie, body } = {}) {
	return new Promise((resolve, reject) => {
		const url = new URL(path, origin);
		const mod = url.protocol === 'https:' ? https : http;
		const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
		const headers = { Origin: origin, Host: url.host };
		if (cookie) headers.Cookie = cookie;
		if (payload) {
			headers['Content-Type'] = 'application/json';
			headers['Content-Length'] = String(payload.length);
		}
		const req = mod.request(
			url,
			{ method, headers, rejectUnauthorized: !insecure, timeout: 10000 },
			(res) => {
				const chunks = [];
				res.on('data', (c) => chunks.push(c));
				res.on('end', () =>
					resolve({
						status: res.statusCode || 0,
						headers: res.headers,
						body: Buffer.concat(chunks).toString('utf8')
					})
				);
			}
		);
		req.on('error', reject);
		req.on('timeout', () => req.destroy(new Error('HTTP timeout')));
		if (payload) req.write(payload);
		req.end();
	});
}

// Minimal RFC 6455 client WebSocket over TLS/TCP with custom Origin & Cookie.
function connectWs(path, { cookie } = {}) {
	return new Promise((resolve, reject) => {
		const url = new URL(path, origin);
		const isTls = url.protocol === 'https:';
		const port = Number(url.port) || (isTls ? 443 : 80);
		const host = url.hostname;
		const key = crypto.randomBytes(16).toString('base64');
		const sock = isTls
			? tls.connect({ host, port, servername: host, rejectUnauthorized: !insecure })
			: net.connect({ host, port });

		let buf = Buffer.alloc(0);
		let upgraded = false;
		const listeners = [];
		let closed = false;

		const timer = setTimeout(() => {
			sock.destroy();
			reject(new Error(`WebSocket ${path} handshake timed out`));
		}, 10000);

		function sendFrame(opcode, payloadBuf) {
			const mask = crypto.randomBytes(4);
			const len = payloadBuf.length;
			let header;
			if (len < 126) {
				header = Buffer.alloc(2);
				header[0] = 0x80 | opcode;
				header[1] = 0x80 | len;
			} else if (len < 65536) {
				header = Buffer.alloc(4);
				header[0] = 0x80 | opcode;
				header[1] = 0x80 | 126;
				header.writeUInt16BE(len, 2);
			} else {
				throw new Error('Frame too large');
			}
			const masked = Buffer.alloc(len);
			for (let i = 0; i < len; i++) masked[i] = payloadBuf[i] ^ mask[i & 3];
			sock.write(Buffer.concat([header, mask, masked]));
		}

		const ws = {
			send(obj) {
				sendFrame(0x1, Buffer.from(JSON.stringify(obj), 'utf8'));
			},
			next(predicate, ms = 8000) {
				return new Promise((res, rej) => {
					const t = setTimeout(() => rej(new Error(`Timed out waiting on ${path}`)), ms);
					listeners.push({
						predicate,
						resolve: (m) => {
							clearTimeout(t);
							res(m);
						},
						reject: (e) => {
							clearTimeout(t);
							rej(e);
						}
					});
				});
			},
			close() {
				if (closed) return;
				closed = true;
				try {
					sendFrame(0x8, Buffer.alloc(0));
				} catch {}
				sock.end();
			}
		};

		const queue = [];
		function deliver(msg) {
			for (let i = 0; i < listeners.length; i++) {
				if (listeners[i].predicate(msg)) {
					const [item] = listeners.splice(i, 1);
					item.resolve(msg);
					return;
				}
			}
			queue.push(msg);
		}
		const origNext = ws.next;
		ws.next = (predicate, ms = 8000) => {
			for (let i = 0; i < queue.length; i++) {
				if (predicate(queue[i])) return Promise.resolve(queue.splice(i, 1)[0]);
			}
			return origNext(predicate, ms);
		};

		function drainFrames() {
			while (buf.length >= 2) {
				const b0 = buf[0];
				const b1 = buf[1];
				const opcode = b0 & 0x0f;
				const masked = (b1 & 0x80) !== 0;
				let len = b1 & 0x7f;
				let off = 2;
				if (len === 126) {
					if (buf.length < 4) return;
					len = buf.readUInt16BE(2);
					off = 4;
				} else if (len === 127) {
					if (buf.length < 10) return;
					len = Number(buf.readBigUInt64BE(2));
					off = 10;
				}
				const maskLen = masked ? 4 : 0;
				if (buf.length < off + maskLen + len) return;
				const payload = Buffer.from(buf.subarray(off + maskLen, off + maskLen + len));
				if (masked) {
					const m = buf.subarray(off, off + 4);
					for (let i = 0; i < payload.length; i++) payload[i] ^= m[i & 3];
				}
				buf = buf.subarray(off + maskLen + len);
				if (opcode === 0x9) {
					sendFrame(0xa, payload);
				} else if (opcode === 0x1) {
					try {
						deliver(JSON.parse(payload.toString('utf8')));
					} catch {}
				} else if (opcode === 0x8) {
					closed = true;
					sock.end();
				}
			}
		}

		sock.on(isTls ? 'secureConnect' : 'connect', () => {
			const lines = [
				`GET ${url.pathname}${url.search} HTTP/1.1`,
				`Host: ${url.host}`,
				`Origin: ${origin}`,
				'Upgrade: websocket',
				'Connection: Upgrade',
				`Sec-WebSocket-Key: ${key}`,
				'Sec-WebSocket-Version: 13'
			];
			if (cookie) lines.push(`Cookie: ${cookie}`);
			sock.write(lines.join('\r\n') + '\r\n\r\n');
		});

		sock.on('data', (chunk) => {
			buf = Buffer.concat([buf, chunk]);
			if (!upgraded) {
				const idx = buf.indexOf('\r\n\r\n');
				if (idx === -1) return;
				const head = buf.subarray(0, idx).toString('utf8');
				buf = buf.subarray(idx + 4);
				const statusLine = head.split('\r\n')[0] || '';
				if (!statusLine.includes(' 101 ')) {
					clearTimeout(timer);
					sock.destroy();
					reject(new Error(`WebSocket ${path} rejected: ${statusLine}`));
					return;
				}
				upgraded = true;
				clearTimeout(timer);
				resolve(ws);
			}
			drainFrames();
		});

		sock.on('error', (err) => {
			clearTimeout(timer);
			if (!upgraded) reject(err);
			else for (const l of listeners.splice(0)) l.reject(err);
		});
	});
}

// IEEE CRC-32 for STUN FINGERPRINT (RFC 5389 section 15.5).
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
	let c = n;
	for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
	CRC_TABLE[n] = c >>> 0;
}
function crc32(buf) {
	let c = 0xffffffff;
	for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

// Build an RFC 5389 / RFC 8445 ICE STUN Binding Request with USERNAME,
// PRIORITY, ICE-CONTROLLING, MESSAGE-INTEGRITY, and FINGERPRINT.
function buildStunBinding(ufrag, password) {
	const txId = crypto.randomBytes(12);
	const userBytes = Buffer.from(`${ufrag}:hkdoc`, 'utf8');
	const pad = (4 - (userBytes.length % 4)) % 4;
	const userAttr = Buffer.alloc(4 + userBytes.length + pad);
	userAttr.writeUInt16BE(0x0006, 0);
	userAttr.writeUInt16BE(userBytes.length, 2);
	userBytes.copy(userAttr, 4);

	const prioAttr = Buffer.alloc(8);
	prioAttr.writeUInt16BE(0x0024, 0); // PRIORITY
	prioAttr.writeUInt16BE(4, 2);
	prioAttr.writeUInt32BE(0x6e7f1eff, 4);

	const ctrlAttr = Buffer.alloc(12);
	ctrlAttr.writeUInt16BE(0x802a, 0); // ICE-CONTROLLING
	ctrlAttr.writeUInt16BE(8, 2);
	crypto.randomBytes(8).copy(ctrlAttr, 4);

	const attrs = Buffer.concat([userAttr, prioAttr, ctrlAttr]);
	const header = Buffer.alloc(20);
	header.writeUInt16BE(0x0001, 0); // Binding Request
	header.writeUInt16BE(attrs.length + 24, 2); // length incl. MESSAGE-INTEGRITY
	header.writeUInt32BE(0x2112a442, 4); // Magic Cookie
	txId.copy(header, 8);

	const miInput = Buffer.concat([header, attrs]);
	const hmac = crypto.createHmac('sha1', Buffer.from(password, 'utf8')).update(miInput).digest();
	const miAttr = Buffer.alloc(24);
	miAttr.writeUInt16BE(0x0008, 0);
	miAttr.writeUInt16BE(20, 2);
	hmac.copy(miAttr, 4);

	header.writeUInt16BE(attrs.length + 24 + 8, 2); // length incl. FINGERPRINT
	const fpInput = Buffer.concat([header, attrs, miAttr]);
	const fpAttr = Buffer.alloc(8);
	fpAttr.writeUInt16BE(0x8028, 0);
	fpAttr.writeUInt16BE(4, 2);
	fpAttr.writeUInt32BE((crc32(fpInput) ^ 0x5354554e) >>> 0, 4);

	return { packet: Buffer.concat([fpInput, fpAttr]), txId };
}

function stunResponseInfo(buf, txId) {
	if (buf.length < 20) return { ok: false, detail: `short reply (${buf.length} bytes)` };
	const type = buf.readUInt16BE(0);
	const magic = buf.readUInt32BE(4);
	if (magic !== 0x2112a442 || !buf.subarray(8, 20).equals(txId)) {
		return { ok: false, detail: `non-matching STUN reply (type=0x${type.toString(16)})` };
	}
	if (type === 0x0101) return { ok: true, detail: 'STUN Binding Success' };
	return { ok: false, detail: `STUN reply type 0x${type.toString(16)} (${buf.subarray(20).toString('hex')})` };
}

function probeUdp(ip, port, ufrag, password) {
	return new Promise((resolve) => {
		const family = net.isIP(ip) === 6 ? 'udp6' : 'udp4';
		const sock = dgram.createSocket(family);
		const { packet, txId } = buildStunBinding(ufrag, password);
		const started = Date.now();
		let done = false;
		const finish = (ok, detail) => {
			if (done) return;
			done = true;
			clearTimeout(timer);
			try { sock.close(); } catch {}
			resolve({ ok, ms: Date.now() - started, detail });
		};
		const timer = setTimeout(() => finish(false, 'timed out after 3000 ms'), 3000);
		sock.on('error', (err) => finish(false, err.code || err.message));
		sock.on('message', (msg) => {
			const res = stunResponseInfo(msg, txId);
			finish(res.ok, res.detail);
		});
		sock.send(packet, port, ip, (err) => {
			if (err) finish(false, err.code || err.message);
		});
	});
}

function probeTcp(ip, port, ufrag, password) {
	return new Promise((resolve) => {
		const { packet, txId } = buildStunBinding(ufrag, password);
		const framed = Buffer.alloc(2 + packet.length);
		framed.writeUInt16BE(packet.length, 0);
		packet.copy(framed, 2);
		const started = Date.now();
		let done = false;
		let buf = Buffer.alloc(0);
		const sock = net.connect({ host: ip, port });
		const finish = (ok, detail) => {
			if (done) return;
			done = true;
			clearTimeout(timer);
			sock.destroy();
			resolve({ ok, ms: Date.now() - started, detail });
		};
		const timer = setTimeout(() => finish(false, 'timed out after 3000 ms'), 3000);
		sock.on('error', (err) => finish(false, err.code || err.message));
		sock.on('connect', () => sock.write(framed));
		sock.on('data', (chunk) => {
			buf = Buffer.concat([buf, chunk]);
			if (buf.length >= 2) {
				const len = buf.readUInt16BE(0);
				if (buf.length >= 2 + len) {
					const res = stunResponseInfo(buf.subarray(2, 2 + len), txId);
					finish(res.ok, res.detail);
				}
			}
		});
	});
}

async function main() {
	// A. Live HTTPS / and /healthz headers
	try {
		const home = await request('GET', '/');
		if (home.status !== 200) {
			emit('fail', `HTTPS GET / returned ${home.status}`, `Check Caddy logs: docker compose logs --tail=50 caddy`);
		} else {
			const h = home.headers;
			const issues = [];
			if (!h['strict-transport-security']) issues.push('missing Strict-Transport-Security');
			if (h['x-content-type-options'] !== 'nosniff') issues.push('X-Content-Type-Options != nosniff');
			if (h['x-frame-options'] !== 'DENY') issues.push('X-Frame-Options != DENY');
			const pp = String(h['permissions-policy'] || '');
			if (!pp.includes('camera=()') || !pp.includes('microphone=(self)')) {
				issues.push(`Permissions-Policy must lock camera=() and allow microphone=(self) (got: ${pp || 'none'})`);
			}
			const csp = String(h['content-security-policy'] || '');
			if (!csp.includes("default-src 'self'") || !csp.includes("'wasm-unsafe-eval'")) {
				issues.push('Content-Security-Policy missing expected directives on /');
			}
			if (h.server) issues.push(`Server header exposed (${h.server})`);
			if (issues.length) {
				emit('fail', `HTTPS security headers on /: ${issues.join('; ')}`, 'Restore deploy/docker/Caddyfile.example and restart caddy.');
			} else {
				emit('pass', `Public HTTPS / ok (HSTS, CSP, Permissions-Policy: camera=(), no Server header)`);
			}
		}
	} catch (err) {
		emit(
			'fail',
			`Could not reach ${origin}/ (${err.code || err.message})`,
			`Check DNS for ${domain}, open TCP 80 and 443 in your firewall/router, and inspect: docker compose logs --tail=50 caddy`
		);
		for (const r of results) {
			const clean = (s) => String(s || '').replace(/[\r\n\t]+/g, ' ').trim();
			console.log(`${r.level}\t${clean(r.msg)}`);
			if (r.hint) console.log(`fix\t${clean(r.hint)}`);
		}
		return;
	}

	try {
		const hz = await request('GET', '/healthz');
		const data = JSON.parse(hz.body);
		if (hz.status === 200 && data.status === 'ok' && data.database === 'ok') {
			emit('pass', `Public ${origin}/healthz ok (revision: ${data.revision || 'untagged'}, cache-control: ${hz.headers['cache-control'] || 'none'})`);
		} else {
			emit('fail', `Public /healthz returned ${hz.status}: ${hz.body}`, 'Inspect web and postgres logs.');
		}
	} catch (err) {
		emit('fail', `Public /healthz failed (${err.message})`, 'Check Caddy proxy to 127.0.0.1:4324.');
	}

	// B. End-to-end session -> ephemeral room -> /ws -> /voice -> UDP & TCP STUN Binding probe
	let cookie = null;
	let roomWs = null;
	let voiceWs = null;
	let roomId = null;
	try {
		const sess = await request('POST', '/api/session');
		if (sess.status !== 200 && sess.status !== 201) {
			throw new Error(`POST /api/session returned ${sess.status}`);
		}
		const setCookie = (sess.headers['set-cookie'] || []).find((c) => c.startsWith('hk_session='));
		if (!setCookie) throw new Error('POST /api/session set no hk_session cookie');
		cookie = setCookie.split(';')[0];

		const apiCsp = String(sess.headers['content-security-policy'] || '');
		if (!apiCsp.includes("default-src 'self'")) {
			emit('warn', 'Missing strict CSP on /api/* responses', 'Ensure Caddyfile sets Content-Security-Policy on handle /api/*.');
		}

		const created = await request('POST', '/api/rooms', {
			cookie,
			body: { mode: 'walkie_talkie', persistent: false }
		});
		if (created.status !== 201 && created.status !== 200) {
			throw new Error(`POST /api/rooms returned ${created.status}`);
		}
		const roomData = JSON.parse(created.body);
		roomId = roomData.room.id;

		roomWs = await connectWs('/ws', { cookie });
		roomWs.send({ type: 'hello', protocol: 1 });
		await roomWs.next((m) => m.type === 'welcome');
		roomWs.send({ type: 'join', room: roomId });
		await roomWs.next((m) => m.type === 'room');

		const tokRes = await request('POST', `/api/rooms/${roomId}/voice`, { cookie, body: {} });
		if (tokRes.status !== 200) throw new Error(`POST /api/rooms/${roomId}/voice returned ${tokRes.status}`);
		const { token } = JSON.parse(tokRes.body);

		voiceWs = await connectWs('/voice');
		voiceWs.send({ id: 1, type: 'hello', v: 1, room: roomId, token });
		const helloAns = await voiceWs.next((m) => m.id === 1);
		if (!helloAns.ok) throw new Error(`/voice hello refused: ${helloAns.error}`);

		voiceWs.send({ id: 2, type: 'transport.create', direction: 'recv' });
		const txAns = await voiceWs.next((m) => m.id === 2);
		if (!txAns.ok) throw new Error(`/voice transport.create refused: ${txAns.error}`);

		const { iceParameters, iceCandidates } = txAns;
		const udpCand = iceCandidates.find((c) => c.protocol === 'udp');
		const tcpCand = iceCandidates.find((c) => c.protocol === 'tcp');
		if (!udpCand || !tcpCand) {
			throw new Error(`Voice service advertised incomplete ICE candidates: ${JSON.stringify(iceCandidates)}`);
		}

		const targetIp = udpCand.ip;
		const targetPort = udpCand.port;
		if (!announcedEnv && domain !== 'localhost') {
			try {
				const resolved = await dns.lookup(domain);
				if (resolved.address !== targetIp) {
					emit(
						'warn',
						`Voice announces ${targetIp}, while ${domain} currently resolves to ${resolved.address}`,
						'Wait up to 60s for DNS refresh, or set HOLLERKEY_ANNOUNCED_ADDRESS in .env.'
					);
				}
			} catch {}
		}

		const [udpRes, tcpRes] = await Promise.all([
			probeUdp(udpCand.ip, udpCand.port, iceParameters.usernameFragment, iceParameters.password),
			probeTcp(tcpCand.ip, tcpCand.port, iceParameters.usernameFragment, iceParameters.password)
		]);

		const fixMedia =
			`Open UDP and TCP ${mediaPort} in your firewall (e.g. 'sudo ufw allow ${mediaPort}/udp && sudo ufw allow ${mediaPort}/tcp' ` +
			`and cloud security group), and forward UDP+TCP ${mediaPort} on your router if behind NAT. ` +
			`(If running doctor.sh from inside a home LAN whose router lacks hairpin NAT, test from a phone on cellular too.)`;

		if (udpRes.ok) {
			emit('pass', `UDP ${targetIp}:${targetPort} reachable (${udpRes.detail} in ${udpRes.ms} ms)`);
		} else {
			const localUdp = targetIp !== '127.0.0.1'
				? await probeUdp('127.0.0.1', targetPort, iceParameters.usernameFragment, iceParameters.password)
				: null;
			const extra = localUdp && localUdp.ok ? ' (127.0.0.1 responds, so the service is up and the firewall/NAT is blocking external UDP)' : '';
			emit('fail', `UDP ${targetIp}:${targetPort} unreachable: ${udpRes.detail}${extra}`, fixMedia);
		}

		if (tcpRes.ok) {
			emit('pass', `TCP ${targetIp}:${targetPort} reachable (${tcpRes.detail} in ${tcpRes.ms} ms)`);
		} else {
			const localTcp = targetIp !== '127.0.0.1'
				? await probeTcp('127.0.0.1', targetPort, iceParameters.usernameFragment, iceParameters.password)
				: null;
			const extra = localTcp && localTcp.ok ? ' (127.0.0.1 responds, so the service is up and the firewall/NAT is blocking external TCP)' : '';
			emit('fail', `TCP ${targetIp}:${targetPort} unreachable: ${tcpRes.detail}${extra}`, fixMedia);
		}
	} catch (err) {
		emit(
			'fail',
			`End-to-end /ws + /voice probe failed: ${err.message}`,
			'Check docker compose logs web voice caddy, and ensure HOLLERKEY_ORIGIN matches the URL you open.'
		);
	} finally {
		if (voiceWs) voiceWs.close();
		if (roomWs && roomId) {
			try { roomWs.send({ type: 'leave', room: roomId }); } catch {}
		}
		if (roomWs) roomWs.close();
		if (cookie) {
			try { await request('DELETE', '/api/guest', { cookie }); } catch {}
		}
	}

	for (const r of results) {
		const clean = (s) => String(s || '').replace(/[\r\n\t]+/g, ' ').trim();
		console.log(`${r.level}\t${clean(r.msg)}`);
		if (r.hint) console.log(`fix\t${clean(r.hint)}`);
	}
}

main().catch((err) => {
	console.log(`fail\tProbe crashed: ${String(err.message || err).replace(/[\r\n\t]+/g, ' ')}`);
	process.exit(0);
});
NODE
)

if [ -n "$PROBE_OUT" ]; then
	TAB=$(printf '\t')
	while IFS="$TAB" read -r level msg; do
		case "$level" in
			pass) pass "$msg" ;;
			warn) warn "$msg" ;;
			fail) fail "$msg" ;;
			fix) fix "$msg" ;;
			*) ;;
		esac
	done <<EOF
$PROBE_OUT
EOF
else
	fail "HTTPS and UDP/TCP reachability probe produced no output"
	fix "Ensure Node 20+ or the HollerKey voice image is available and re-run ./doctor.sh."
fi

echo "=========================="
printf 'Summary: %d passed, %d warnings, %d failed\n' "$PASS" "$WARN" "$FAIL"
[ "$FAIL" -eq 0 ]
