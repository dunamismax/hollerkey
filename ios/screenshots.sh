#!/usr/bin/env bash
# Captures App Store master screenshots (P7.1, D-20):
# - 6.9" iPhone 17 Pro Max (1320 x 2868) -> ios/AppStore/screenshots/en-US/
# - 13" iPad Pro (2064 x 2752 portrait, 2752 x 2064 landscape split) -> ios/AppStore/screenshots/en-US/ipad/
#
# Starts a fresh local hollerkey-web + standalone hollerkey-voice SFU (so safety codes,
# MLS/SFrame telemetry, and VU meters are 100% live), uninstalls the app first, overrides
# the status bar to 9:41 with full signal and battery, runs ScreenshotUITests, captures
# each screen via `xcrun simctl io <udid> screenshot`, and checks every PNG's exact pixel
# dimensions with `sips`.
#
#   ios/screenshots.sh            capture both iPhone 6.9" and iPad 13" master sets
#   ios/screenshots.sh iphone     capture iPhone 6.9" only
#   ios/screenshots.sh ipad       capture iPad 13" only
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
root=$(dirname "$here")
what=${1:-all}
case "$what" in all | iphone | ipad) ;; *)
	echo "usage: ios/screenshots.sh [all|iphone|ipad]" >&2
	exit 2
	;;
esac

proxy_port=${HOLLERKEY_SCREENSHOTS_PORT:-4388}
web_port=$((proxy_port + 1))
voice_port=$((proxy_port + 2))
logs="$here/DerivedData/logs"
out_base="$here/AppStore/screenshots/en-US"
work=$(mktemp -d)
mkdir -p "$logs" "$out_base" "$out_base/ipad"

if [ ! -f "$root/web/build/start.js" ] || [ ! -f "$root/web/build/voice/voice.js" ]; then
	echo "web/build is missing: run pnpm build in web/ first" >&2
	exit 1
fi
for p in "$proxy_port" "$web_port" "$voice_port"; do
	if lsof -nP -iTCP:"$p" -sTCP:LISTEN > /dev/null 2>&1; then
		echo "something already listens on 127.0.0.1:$p; set HOLLERKEY_SCREENSHOTS_PORT" >&2
		exit 1
	fi
done

# Build HollerKeyMLS.xcframework if missing or stale.
framework="$here/mls/swift/Frameworks/HollerKeyMLS.xcframework"
if [ ! -f "$framework/Info.plist" ] || [ -n "$(find "$here/mls/src" "$here/mls/include" \
	"$here/mls/Cargo.toml" "$here/mls/Cargo.lock" -newer "$framework/Info.plist" -print -quit)" ]; then
	"$here/mls/build-apple.sh"
fi

proxy_pid=
web_pid=
voice_pid=
watcher_pid=
active_udid=
cleanup() {
	for pid in "$watcher_pid" "$proxy_pid" "$web_pid" "$voice_pid"; do
		if [ -n "$pid" ]; then kill "$pid" 2> /dev/null || true; fi
	done
	if [ -n "$active_udid" ]; then
		xcrun simctl status_bar "$active_udid" clear 2> /dev/null || true
	fi
	rm -rf "$work"
}
trap cleanup EXIT

# Fresh throwaway secret shared by the local room server and standalone voice SFU.
secret_file="$work/secret"
node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))' > "$secret_file"
chmod 600 "$secret_file"

# Start standalone voice SFU on loopback (ephemeral media port).
(cd "$root/web" && exec env HOST=127.0.0.1 PORT="$voice_port" \
	HOLLERKEY_SECRET_FILE="$secret_file" \
	VOICE_ORIGINS="http://127.0.0.1:$proxy_port" \
	VOICE_MEDIA_PORT=0 VOICE_WORKERS=1 VOICE_LISTEN_IPS=127.0.0.1 \
	node build/voice/voice.js) > "$logs/screenshots-voice.log" 2>&1 &
voice_pid=$!

for _ in $(seq 1 60); do
	if curl -sf -o /dev/null "http://127.0.0.1:$voice_port/healthz"; then break; fi
	if ! kill -0 "$voice_pid" 2> /dev/null; then
		cat "$logs/screenshots-voice.log" >&2
		exit 1
	fi
	sleep 0.5
done
curl -sf -o /dev/null "http://127.0.0.1:$voice_port/healthz" || {
	cat "$logs/screenshots-voice.log" >&2
	exit 1
}

# Start fresh local room server wired to the voice SFU (no database: ephemeral only).
(cd "$root/web" && exec env HOST=127.0.0.1 PORT="$web_port" \
	ORIGIN="http://127.0.0.1:$proxy_port" \
	HOLLERKEY_SECRET_FILE="$secret_file" \
	HOLLERKEY_VOICE_URL="http://127.0.0.1:$voice_port" \
	DATABASE_URL= \
	node build/start.js) > "$logs/screenshots-web.log" 2>&1 &
web_pid=$!

for _ in $(seq 1 60); do
	if curl -sf -o /dev/null "http://127.0.0.1:$web_port/api/config"; then break; fi
	if ! kill -0 "$web_pid" 2> /dev/null; then
		cat "$logs/screenshots-web.log" >&2
		exit 1
	fi
	sleep 0.5
done
curl -sf -o /dev/null "http://127.0.0.1:$web_port/api/config" || {
	cat "$logs/screenshots-web.log" >&2
	exit 1
}

# Single-origin reverse proxy matching Caddy: /voice -> voice_port, everything else -> web_port.
node - "$proxy_port" "$web_port" "$voice_port" > "$logs/screenshots-proxy.log" 2>&1 << 'EOF' &
const http = require('node:http');
const net = require('node:net');
const [proxyPort, webPort, voicePort] = process.argv.slice(2).map(Number);
const targetOf = (url) => (url && url.startsWith('/voice') ? voicePort : webPort);
const server = http.createServer((req, res) => {
	const upstream = http.request(
		{ hostname: '127.0.0.1', port: targetOf(req.url), method: req.method, path: req.url, headers: req.headers },
		(up) => {
			res.writeHead(up.statusCode ?? 502, up.headers);
			up.pipe(res);
		}
	);
	upstream.on('error', () => {
		if (!res.headersSent) res.writeHead(502);
		res.end();
	});
	req.pipe(upstream);
});
server.on('upgrade', (req, socket, head) => {
	const up = net.connect(targetOf(req.url), '127.0.0.1', () => {
		const raw = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
		for (let i = 0; i < req.rawHeaders.length; i += 2) raw.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
		up.write(raw.join('\r\n') + '\r\n\r\n');
		if (head.length) up.write(head);
		up.pipe(socket);
		socket.pipe(up);
	});
	up.on('error', () => socket.destroy());
	socket.on('error', () => up.destroy());
});
server.listen(proxyPort, '127.0.0.1');
EOF
proxy_pid=$!

for _ in $(seq 1 30); do
	if curl -sf -o /dev/null "http://127.0.0.1:$proxy_port/api/config"; then break; fi
	sleep 0.2
done
curl -sf -o /dev/null "http://127.0.0.1:$proxy_port/api/config" || {
	cat "$logs/screenshots-proxy.log" >&2
	exit 1
}

echo "local server: http://127.0.0.1:$proxy_port (web: $web_port, voice: $voice_port)"

ensure_sim() {
	local name=$1 device_type=$2 udid runtime
	udid=$(node "$here/simulator.mjs" udid "$name")
	if [ -z "$udid" ]; then
		runtime=$(node "$here/simulator.mjs" runtime)
		udid=$(xcrun simctl create "$name" "$device_type" "$runtime")
		echo "made simulator $name ($udid) on $runtime" >&2
	fi
	echo "$udid"
}

check_png() {
	local file=$1 want_w=$2 want_h=$3 alt_w=${4:-} alt_h=${5:-} w h
	w=$(sips -g pixelWidth "$file" | awk '/pixelWidth:/{print $2}')
	h=$(sips -g pixelHeight "$file" | awk '/pixelHeight:/{print $2}')
	if [ "$w" = "$want_w" ] && [ "$h" = "$want_h" ]; then
		echo "  ok: $(basename "$file") (${w}x${h})"
		return 0
	fi
	if [ -n "$alt_w" ] && [ "$w" = "$alt_w" ] && [ "$h" = "$alt_h" ]; then
		echo "  ok: $(basename "$file") (${w}x${h})"
		return 0
	fi
	echo "wrong screenshot dimensions for $file: got ${w}x${h}, expected ${want_w}x${want_h}" >&2
	return 1
}

run_device() {
	local label=$1 sim_name=$2 device_type=$3 dest_dir=$4 want_w=$5 want_h=$6 alt_w=${7:-} alt_h=${8:-}
	local udid ipc status
	udid=$(ensure_sim "$sim_name" "$device_type")
	active_udid=$udid
	echo "capturing $label on $sim_name ($udid)"

	xcrun simctl boot "$udid" 2> /dev/null || true
	xcrun simctl bootstatus "$udid" -b
	# Clean slate: uninstall before capture and override status bar to 9:41 full bars/battery.
	xcrun simctl uninstall "$udid" com.hollerkey.app 2> /dev/null || true
	xcrun simctl status_bar "$udid" override \
		--time 9:41 \
		--dataNetwork wifi --wifiMode active --wifiBars 3 \
		--cellularMode active --cellularBars 4 \
		--batteryState charged --batteryLevel 100

	rm -f "$dest_dir"/*.png
	ipc="$work/ipc-$label"
	mkdir -p "$ipc"

	# Background capture watcher: handles each capture.req from ScreenshotUITests.
	(
		while true; do
			if [ -f "$ipc/capture.req" ]; then
				name=$(cat "$ipc/capture.req")
				rm -f "$ipc/capture.req"
				xcrun simctl io "$udid" screenshot --type=png "$dest_dir/$name" > /dev/null 2>&1
				touch "$ipc/capture.ack"
			fi
			sleep 0.1
		done
	) &
	watcher_pid=$!

	status=0
	TEST_RUNNER_HOLLERKEY_SERVER="http://127.0.0.1:$proxy_port" \
		TEST_RUNNER_HOLLERKEY_SCREENSHOTS_IPC="$ipc" \
		xcodebuild test \
		-project "$here/HollerKey.xcodeproj" -scheme HollerKey \
		-destination "id=$udid" -derivedDataPath "$here/DerivedData" \
		-collect-test-diagnostics never \
		-only-testing:HollerKeyUITests/ScreenshotUITests \
		> "$logs/screenshots-$label.log" 2>&1 || status=$?

	kill "$watcher_pid" 2> /dev/null || true
	wait "$watcher_pid" 2> /dev/null || true
	watcher_pid=
	xcrun simctl status_bar "$udid" clear 2> /dev/null || true
	active_udid=

	if [ "$status" -ne 0 ]; then
		grep -E 'error:|failed|Assertion|XCTAssert' "$logs/screenshots-$label.log" | tail -n 30 >&2 || tail -n 30 "$logs/screenshots-$label.log" >&2
		echo "ScreenshotUITests failed on $label (exit $status)" >&2
		exit "$status"
	fi

	# Verify every captured PNG's exact master pixel dimensions.
	local count=0 png
	for png in "$dest_dir"/*.png; do
		[ -f "$png" ] || continue
		check_png "$png" "$want_w" "$want_h" "$alt_w" "$alt_h"
		count=$((count + 1))
	done
	if [ "$count" -lt 5 ]; then
		echo "expected at least 5 screenshots in $dest_dir, found $count" >&2
		exit 1
	fi
}

if [ "$what" = all ] || [ "$what" = iphone ]; then
	run_device iphone "HollerKey Shot 6.9" \
		com.apple.CoreSimulator.SimDeviceType.iPhone-17-Pro-Max \
		"$out_base" 1320 2868
fi

if [ "$what" = all ] || [ "$what" = ipad ]; then
	run_device ipad "HollerKey Shot 13" \
		com.apple.CoreSimulator.SimDeviceType.iPad-Pro-13-inch-M5-12GB \
		"$out_base/ipad" 2064 2752 2752 2064
fi

echo "screenshots captured in $out_base"
