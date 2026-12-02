#!/usr/bin/env bash
# Voice between the iPhone app and browsers (P5.6a): the
# app in the Simulator and people in Chromium, Firefox and WebKit in one room, through the
# voice service run from the source with a listener at the SFU that holds no key
# (web/voice/check/tap-server.ts). web/e2e/app-voice.crossplay.ts starts the site, makes
# the room in the browsers and puts them in its voice, and names the room; the app's
# VoiceCrossPlayUITests then joins it on a tone. This script holds what the app printed
# against what the browsers saw, and checks the listener kept nothing it could open.
# The coordinator's to run (AGENTS.md section 4), one mode at a time.
#
#   ios/voice-crossplay.sh              call: a Group Call. The app talks, and is heard in
#                                       Firefox; WebKit leaves voice and the app shows the
#                                       new code; the app hears the browsers
#   ios/voice-crossplay.sh ptt          a Walkie-Talkie channel: the app latches its key
#                                       and Firefox hears it; then Chromium is on the air,
#                                       the app hears it and its own key is busy
#   ios/voice-crossplay.sh psk          a channel locked with a Room Secret (#k=): the
#                                       app's code is the browsers', and Firefox hears it
#   ios/voice-crossplay.sh unreachable  the voice service announces an address nothing
#                                       answers at (TEST-NET-1): the app says why voice
#                                       cannot connect, and stays in the room
#   ios/voice-crossplay.sh interruption on the air, the app is handed the system's
#                                       interruption: Firefox stops hearing it, the app
#                                       stays in the room and in voice, and is heard again
#                                       once it resumes and keys up; then the background
#                                       keeps it in voice with the same safety code (P5.4)
#   ios/voice-crossplay.sh controls     a Group Call (P5.6): verifies mute, listen-only,
#                                       deafen (paused streams), and per-speaker volume
#                                       between the Simulator app and browsers
#
# HOLLERKEY_VOICE_CROSSPLAY_PORT  the proxy's port (4396); the Node server, the voice
#                                 service and the listener take the next three
# HOLLERKEY_SIMULATOR             the simulator ("HollerKey Test", as ios/test.sh makes it)
set -euo pipefail

mode=${1:-call}
case "$mode" in call | ptt | psk | unreachable | interruption | controls) ;; *)
	echo "usage: ios/voice-crossplay.sh [call|ptt|psk|unreachable|interruption|controls]" >&2
	exit 2
	;;
esac

here=$(cd "$(dirname "$0")" && pwd)
root=$(dirname "$here")
port=${HOLLERKEY_VOICE_CROSSPLAY_PORT:-4396}
simulator=${HOLLERKEY_SIMULATOR:-HollerKey Test}
logs="$here/DerivedData/logs"
work=$(mktemp -d)
mkdir -p "$logs"

web_pid=
log_pid=
cleanup() {
	for pid in "$web_pid" "$log_pid"; do
		if [ -n "$pid" ]; then kill "$pid" 2> /dev/null || true; fi
	done
	rm -rf "$work"
}
trap cleanup EXIT

if [ ! -f "$root/web/build/start.js" ] || [ ! -f "$root/web/build/voice/voice.js" ]; then
	echo "web/build is missing: run pnpm build in web/ first" >&2
	exit 1
fi
for one in $(seq "$port" $((port + 3))); do
	if lsof -nP -iTCP:"$one" -sTCP:LISTEN > /dev/null 2>&1; then
		echo "something already listens on 127.0.0.1:$one; set HOLLERKEY_VOICE_CROSSPLAY_PORT" >&2
		exit 1
	fi
done

udid=$(node "$here/simulator.mjs" udid "$simulator")
if [ -z "$udid" ]; then
	echo "no simulator called $simulator: run ios/test.sh app once to make it" >&2
	exit 1
fi
echo "mode: $mode; simulator: $simulator ($udid)"

# The app first, so it is ready by the time the browsers are in voice.
xcodebuild build-for-testing -project "$here/HollerKey.xcodeproj" -scheme HollerKey \
	-destination "id=$udid" -derivedDataPath "$here/DerivedData" -quiet \
	> "$logs/voice-crossplay-build.log" 2>&1 || {
	tail -40 "$logs/voice-crossplay-build.log" >&2
	exit 1
}

(cd "$root/web" && exec env CROSSPLAY_MODE="$mode" CROSSPLAY_PORT="$port" \
	CROSSPLAY_ROOM_FILE="$work/room.json" CROSSPLAY_RESULTS="$work/results.json" \
	CROSSPLAY_DONE_FILE="$work/done" \
	pnpm exec playwright test --config playwright.crossplay.config.ts) \
	> "$logs/voice-crossplay-web.log" 2>&1 &
web_pid=$!
for _ in $(seq 1 480); do
	if [ -s "$work/room.json" ]; then break; fi
	if ! kill -0 "$web_pid" 2> /dev/null; then
		cat "$logs/voice-crossplay-web.log" >&2
		exit 1
	fi
	sleep 0.5
done
if [ ! -s "$work/room.json" ]; then
	tail -40 "$logs/voice-crossplay-web.log" >&2
	echo "the browsers never made the room" >&2
	exit 1
fi
read_room() { node -e 'const room = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); const value = room[process.argv[2]]; console.log(Array.isArray(value) ? value.join("|") : value)' "$work/room.json" "$1"; }
server=$(read_room server)
code=$(read_room code)
fragment=$(read_room fragment)
names=$(read_room names)
echo "server: $server; room $code; with $names"

# A fresh install each run: a new guest, and no settings kept from before.
xcrun simctl uninstall "$udid" com.hollerkey.app 2> /dev/null || true
# The app's own log, for the audio session's and the Main Thread Checker's complaints.
xcrun simctl spawn "$udid" log stream --style compact --level debug \
	--predicate 'process == "HollerKey"' > "$logs/voice-crossplay-device.log" 2>&1 &
log_pid=$!

case "$mode" in
call) only=testCall ;;
ptt) only=testPushToTalk ;;
psk) only=testRoomSecret ;;
unreachable) only=testUnreachable ;;
interruption) only=testInterruption ;;
controls) only=testControls ;;
esac
status=0
TEST_RUNNER_HOLLERKEY_CROSSPLAY="$mode" TEST_RUNNER_HOLLERKEY_SERVER="$server" \
	TEST_RUNNER_HOLLERKEY_CROSSPLAY_CODE="$code" TEST_RUNNER_HOLLERKEY_CROSSPLAY_FRAGMENT="$fragment" \
	TEST_RUNNER_HOLLERKEY_CROSSPLAY_NAMES="$names" \
	xcodebuild test-without-building -project "$here/HollerKey.xcodeproj" -scheme HollerKey \
	-destination "id=$udid" -derivedDataPath "$here/DerivedData" -collect-test-diagnostics never \
	-only-testing:"HollerKeyUITests/VoiceCrossPlayUITests/$only" \
	> "$logs/voice-crossplay-app.log" 2>&1 || status=$?
touch "$work/done"
web_status=0
wait "$web_pid" || web_status=$?
web_pid=
kill "$log_pid" 2> /dev/null || true
log_pid=
if [ -f "$work/results.json" ]; then cp "$work/results.json" "$logs/voice-crossplay-results.json"; fi
if [ "$status" -ne 0 ] || [ "$web_status" -ne 0 ]; then
	grep -E "error:|failed|VOICE-" "$logs/voice-crossplay-app.log" >&2 || true
	tail -40 "$logs/voice-crossplay-web.log" >&2
	if [ -f "$work/results.json" ]; then cat "$work/results.json" >&2; fi
	echo "voice cross-play ($mode) failed: the app $status, the browsers $web_status" >&2
	exit 1
fi

# Held together: what the app printed, what the browsers saw, the listener, the app's log.
node - "$mode" "$work/results.json" "$logs/voice-crossplay-app.log" "$logs/voice-crossplay-device.log" << 'EOF'
const { readFileSync } = require('node:fs');
const [mode, resultsFile, appFile, deviceFile] = process.argv.slice(2);
const web = JSON.parse(readFileSync(resultsFile, 'utf8'));
const app = readFileSync(appFile, 'utf8').split('\n');
const device = readFileSync(deviceFile, 'utf8').split('\n');
const problems = [];
const lines = (tag) => app.filter((line) => line.startsWith(`${tag} `)).map((line) => line.slice(tag.length + 1));
const steps = Object.fromEntries(lines('VOICE-STEP').map((line) => line.split(' ')).map(([name, t]) => [name, Number(t)]));
const codes = lines('VOICE-CODES').map((line) => JSON.parse(line)).at(-1) ?? [];

// The system's complaints about the audio session, and the Main Thread Checker's.
const complaints = device.filter((line) => /Main Thread Checker|AVAudioSession.*(error|Error|failed)|AVAudioSessionClient.*error/.test(line));
if (complaints.length) problems.push(`the app's log complains:\n  ${complaints.slice(0, 10).join('\n  ')}`);

if (mode !== 'unreachable') {
	if (!codes.includes(web.withApp)) problems.push(`the app never showed the browsers' code ${web.withApp}: ${JSON.stringify(codes)}`);
	// The listener at the SFU: every packet sealed, no audio level, the app's stream among them.
	const tap = web.tap ?? [];
	if (tap.length < 2) problems.push(`the listener kept ${tap.length} streams`);
	for (const one of tap) {
		if (one.unsealed) problems.push(`the listener could read ${one.unsealed} of producer ${one.producer}'s packets`);
		if (one.extensions.some((uri) => uri.includes('ssrc-audio-level'))) problems.push(`producer ${one.producer} carried an audio level`);
		console.log(`listener: producer ${one.producer.slice(0, 8)}, ${one.packets} packets, senders ${one.senders}, ${one.unsealed} unsealed`);
	}
}
if (mode === 'call') {
	if (!codes.includes(web.afterLeave)) problems.push(`the app never showed the code after WebKit left, ${web.afterLeave}: ${JSON.stringify(codes)}`);
	else if (codes.indexOf(web.withApp) > codes.indexOf(web.afterLeave)) problems.push(`the app showed the codes out of order: ${JSON.stringify(codes)}`);
	if (new Set([web.before, web.withApp, web.afterLeave, web.afterApp]).size !== 4) problems.push(`a code stayed as the group changed: ${JSON.stringify(web)}`);
}
if (mode === 'psk' && codes[0] !== web.withApp) problems.push(`the app's code ${codes[0]} is not the browsers' ${web.withApp}`);
if (mode === 'unreachable' && !lines('VOICE-FAILURE').length) problems.push('the app said nothing of why voice failed');
if (mode === 'interruption') {
	const timeline = web.timeline ?? [];
	const heard = (from, to) => timeline.filter(({ t }) => t >= from && t <= to);
	const judge = (name, from, to, hears) => {
		const seen = heard(from, to);
		const count = seen.filter(({ speaking }) => speaking).length;
		console.log(`  ${name.padEnd(22)} Firefox heard the app in ${count} of ${seen.length} samples`);
		if (!seen.length) problems.push(`${name}: Firefox recorded nothing`);
		else if (hears && count === 0) problems.push(`${name}: Firefox never heard the app`);
		else if (!hears && count > 0) problems.push(`${name}: Firefox heard the app in ${count} samples`);
	};
	judge('talking', steps.talking + 2000, steps.interrupted, true);
	judge('interrupted', steps.interrupted + 3000, steps.resumed, false);
	judge('talkingAgain', steps.talkingAgain + 2000, steps.background, true);
	const dropped = timeline.filter(({ t, voice }) => t >= steps.background && t <= steps.back && voice === 'out');
	if (dropped.length) problems.push(`Firefox saw the app leave voice in the background (${dropped.length} samples)`);
	judge('talkingAfterBackground', steps.talkingAfterBackground + 2000, steps.talkingAfterBackground + 6000, true);
}
if (mode === 'controls') {
	const timeline = web.timeline ?? [];
	const heard = (from, to) => timeline.filter(({ t }) => t >= from && t <= to);
	const judge = (name, from, to, hears, expectedVoice) => {
		const seen = heard(from, to);
		const count = seen.filter(({ speaking }) => speaking).length;
		const voices = [...new Set(seen.map(({ voice }) => voice))];
		console.log(`  ${name.padEnd(14)} Firefox heard the app in ${count} of ${seen.length} samples (voice: ${voices.join(',')})`);
		if (!seen.length) problems.push(`${name}: Firefox recorded nothing`);
		else if (hears && count === 0) problems.push(`${name}: Firefox never heard the app`);
		else if (!hears && count > 0) problems.push(`${name}: Firefox heard the app in ${count} samples`);
		if (expectedVoice && !seen.some(({ voice }) => voice === expectedVoice)) {
			problems.push(`${name}: Firefox never saw voice=${expectedVoice} (saw ${voices.join(',')})`);
		}
	};
	judge('talking', steps.talking + 1500, steps.muted, true);
	judge('muted', steps.muted + 2000, steps.mutedEnd, false, 'muted');
	judge('unmuted', steps.unmuted + 1500, steps.listening, true);
	judge('listening', steps.listening + 2000, steps.listeningEnd, false, 'listening');
	judge('talkingAgain', steps.talkingAgain + 1500, steps.deafened, true);
	const deafSeen = heard(steps.deafened + 1500, steps.undeafened);
	if (!deafSeen.some(({ voice }) => voice === 'deafened')) {
		problems.push(`deafened: Firefox never saw voice=deafened`);
	}
}
if (problems.length) {
	console.error(`voice cross-play (${mode}) failed:\n- ${problems.join('\n- ')}`);
	process.exit(1);
}
const said = {
	call: `the app shared "${web.withApp}" with Chromium, Firefox and WebKit, then "${web.afterLeave}" once WebKit left; Firefox heard it; after it left, "${web.afterApp}"`,
	ptt: `the app was heard on the air in Firefox, then heard Chromium with its own key busy (${lines('VOICE-BUSY').join('')})`,
	psk: `the app bound the link's Room Secret: one code with the browsers, "${web.withApp}", and Firefox heard it`,
	unreachable: `the app said: ${lines('VOICE-FAILURE').join('')}`,
	interruption: 'the interruption silenced the app without leaving voice, it was heard again after resuming, and it stayed in voice in the background and talked again on return',
	controls: 'mute, listen-only, deafen (paused streams), and per-speaker volume all worked between the app and browsers'
}[mode];
console.log(`voice cross-play (${mode}): ${said}; ${lines('VOICE-HEARD').map((line) => `the app heard ${line}`).join('; ')}`);
EOF
