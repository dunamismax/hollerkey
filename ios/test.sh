#!/usr/bin/env bash
# The iPhone and iPad app's checks (P4.1, docs/ios.md): HollerKeyKit's tests on this
# Mac, then the app's UI tests in a simulator of its own, both against a local Node
# server started from web/build. CI's ios-package and ios-ui jobs run this script.
# It builds the Rust XCFramework the kit links first when it is missing or stale
# (ios/mls/build-apple.sh: Rust's rustup is needed).
#
#   ios/test.sh             the package, then the app (the coordinator's, AGENTS.md section 4)
#   ios/test.sh package     the package alone (swift test, about a minute)
#   ios/test.sh app         the app alone (xcodebuild test; the coordinator's)
#
# HOLLERKEY_SERVER       use a server that is already running instead of starting one
# HOLLERKEY_TEST_PORT    the port the started server listens on (4386; RiverMind Poker's
#                        checks use 4380 to 4384, so both can run on one Mac)
# HOLLERKEY_SIMULATOR    the simulator's name ("HollerKey Test"), made if missing
# HOLLERKEY_DEVICE_TYPE  its device type when made (iPhone 17)
# HOLLERKEY_ONLY         run only these UI tests: a class or class/method of
#                        HollerKeyUITests, several split by spaces (InviteUITests)
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
root=$(dirname "$here")
what=${1:-all}
port=${HOLLERKEY_TEST_PORT:-4386}
simulator=${HOLLERKEY_SIMULATOR:-HollerKey Test}
device_type=${HOLLERKEY_DEVICE_TYPE:-com.apple.CoreSimulator.SimDeviceType.iPhone-17}
logs="$here/DerivedData/logs"
mkdir -p "$logs"

case "$what" in all | package | app) ;; *)
	echo "usage: ios/test.sh [all|package|app]" >&2
	exit 2
	;;
esac

# The build the app names to the server (AppBuild.number) is its CFBundleVersion.
build=$(sed -n 's/.*public static let number = \([0-9][0-9]*\).*/\1/p' "$here/HollerKeyKit/Sources/HollerKeyKit/AppBuild.swift")
for version in $(sed -n 's/.*CURRENT_PROJECT_VERSION = \([^;]*\);.*/\1/p' "$here/HollerKey.xcodeproj/project.pbxproj"); do
	if [ "$version" != "$build" ]; then
		echo "CURRENT_PROJECT_VERSION is $version but AppBuild.number is $build: make them agree" >&2
		exit 1
	fi
done

# The app's MLS member and media transport (ios/mls, Rust), which HollerKeyKit links
# (P5.3): built when missing or older than the crate. About two minutes from clean.
framework="$here/mls/swift/Frameworks/HollerKeyMLS.xcframework"
if [ ! -f "$framework/Info.plist" ] || [ -n "$(find "$here/mls/src" "$here/mls/include" \
	"$here/mls/Cargo.toml" "$here/mls/Cargo.lock" -newer "$framework/Info.plist" -print -quit)" ]; then
	"$here/mls/build-apple.sh"
fi

server_pid=
cleanup() {
	if [ -n "$server_pid" ]; then kill "$server_pid" 2> /dev/null || true; fi
}
trap cleanup EXIT

if [ -z "${HOLLERKEY_SERVER:-}" ]; then
	if [ ! -f "$root/web/build/start.js" ]; then
		echo "web/build is missing: run pnpm build in web/ first" >&2
		exit 1
	fi
	if curl -s -o /dev/null "http://127.0.0.1:$port/"; then
		echo "something already answers on 127.0.0.1:$port; set HOLLERKEY_TEST_PORT" >&2
		exit 1
	fi
	# A server with no database and a throwaway secret, as the e2e suites run it.
	(cd "$root/web" && exec env PORT="$port" HOST=127.0.0.1 ORIGIN="http://127.0.0.1:$port" \
		HOLLERKEY_SECRET="a throwaway secret for the app's checks" DATABASE_URL= \
		node build/start.js) > "$logs/server.log" 2>&1 &
	server_pid=$!
	export HOLLERKEY_SERVER="http://127.0.0.1:$port"
	for _ in $(seq 1 60); do
		if curl -sf -o /dev/null "$HOLLERKEY_SERVER/api/config"; then break; fi
		if ! kill -0 "$server_pid" 2> /dev/null; then
			cat "$logs/server.log" >&2
			exit 1
		fi
		sleep 0.5
	done
	curl -sf -o /dev/null "$HOLLERKEY_SERVER/api/config" || {
		cat "$logs/server.log" >&2
		exit 1
	}
fi
echo "server: $HOLLERKEY_SERVER"

if [ "$what" != app ]; then
	# One owner of the phone's audio session (AGENTS.md section 8, P5.3): no other file
	# of the app or its kit may touch the system's session.
	owners=$(grep -rl 'AVAudioSession.sharedInstance()' "$here/HollerKey" "$here/HollerKeyKit/Sources" || true)
	if [ "$owners" != "$here/HollerKeyKit/Sources/HollerKeyKit/Voice/VoiceAudioSession.swift" ]; then
		echo "AVAudioSession.sharedInstance() outside VoiceAudioSession.swift: $owners" >&2
		exit 1
	fi
	(cd "$here/HollerKeyKit" && swift test -Xswiftc -warnings-as-errors)
fi

if [ "$what" != package ]; then
	# A simulator of this script's own, on the newest iOS runtime installed: other
	# projects on this Mac boot simulators too (AGENTS.md section 5).
	udid=$(xcrun simctl list -j devices available | python3 -c '
import json, sys
name = sys.argv[1]
for runtime, devices in json.load(sys.stdin)["devices"].items():
    for device in devices:
        if device["name"] == name and "iOS" in runtime:
            print(device["udid"]); raise SystemExit
' "$simulator")
	if [ -z "$udid" ]; then
		runtime=$(xcrun simctl list -j runtimes available | python3 -c '
import json, sys
ios = [r for r in json.load(sys.stdin)["runtimes"] if r["platform"] == "iOS" and r["isAvailable"]]
ios.sort(key=lambda r: [int(p) for p in r["version"].split(".")])
print(ios[-1]["identifier"])')
		udid=$(xcrun simctl create "$simulator" "$device_type" "$runtime")
		echo "made simulator $simulator ($udid) on $runtime"
	fi
	echo "simulator: $simulator ($udid)"
	only=()
	for test in ${HOLLERKEY_ONLY:-}; do only+=("-only-testing:HollerKeyUITests/$test"); done
	# xcodebuild hands TEST_RUNNER_ variables to the test runner without the prefix.
	status=0
	TEST_RUNNER_HOLLERKEY_SERVER="$HOLLERKEY_SERVER" xcodebuild test \
		-project "$here/HollerKey.xcodeproj" -scheme HollerKey \
		-destination "id=$udid" -derivedDataPath "$here/DerivedData" ${only[@]+"${only[@]}"} \
		-resultBundlePath "$here/DerivedData/results/$(date +%Y%m%dT%H%M%S).xcresult" \
		-quiet 2>&1 | tee "$logs/xcodebuild.log" || status=$?
	if [ "$status" -ne 0 ]; then exit "$status"; fi
	# The targets treat warnings as errors, but Swift keeps a concurrency diagnostic
	# about an API imported with @preconcurrency (XCTest's, say) a warning whatever
	# the flag: fail on any warning in this directory's sources too.
	if grep -E "^$here/[^:]+:[0-9]+:[0-9]+: warning:" "$logs/xcodebuild.log"; then
		echo "warnings in the app's sources" >&2
		exit 1
	fi
fi
