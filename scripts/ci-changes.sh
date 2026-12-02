#!/usr/bin/env bash
# Which CI jobs does a push's change call for? (.github/workflows/test.yml, P1.0)
#
#   scripts/ci-changes.sh BASE HEAD   # the files changed from BASE to HEAD
#   scripts/ci-changes.sh -           # a list of changed files on stdin (tests)
#
# Prints one line per job group, `name=true` or `name=false`, ready for
# $GITHUB_OUTPUT:
#
#   quick   install, check, lint, Vitest with the database, the build: the job a
#           deploy relies on (deploy/ci-status.mjs)
#   e2e     Playwright, one job per browser engine, desktop and phone
#   voice   pnpm voice:check
#   ios_package  ios-package: ios/test.sh package (HollerKeyKit's swift test), for the
#           app or anything it talks to or is generated from (P4.1)
#   ios_ui  ios-ui: ios/test.sh app (the UI tests in a simulator), only for the app's
#           own sources: its screens, its UI tests, the kit's sources, the project,
#           its configuration, the script and the Rust crate it links (P4.1, D-18, P5.3)
#   mls     ios-mls: pnpm voice:mls, pnpm voice:transport, ios/mls/build-apple.sh
#           and HollerKeyMLS's swift test, only for the crate's own files and
#           what it is held to (P5.1, P5.3, D-18)
#
# A change to the text alone (the manuals, docs/, licences) calls for nothing.
# When BASE is missing, all zeros (a new branch) or not in the checkout (a
# force push), or a path is one this script does not know, every group runs:
# an unneeded run costs minutes, a missed one a broken deploy. Keep the lists
# in step with AGENTS.md section 4 ("Before each push") and section 6.
set -euo pipefail

quick=false e2e=false voice=false ios_package=false ios_ui=false mls=false
all() { quick=true e2e=true voice=true ios_package=true ios_ui=true mls=true; }

if [[ ${1:-} == - ]]; then
	files=$(cat)
elif (($# == 2)) && [[ $1 =~ ^[0-9a-f]{40}$ && ! $1 =~ ^0+$ ]] &&
	git cat-file -e "$1^{commit}" 2> /dev/null; then
	files=$(git diff --name-only "$1" "$2")
else
	echo "ci-changes: no base to compare (${1:-none}), so every job runs" >&2
	files=
	all
fi

while IFS= read -r file; do
	[[ -n $file ]] || continue
	case $file in
		# CI itself: run everything to prove the change.
		.github/* | scripts/ci-changes.sh | scripts/ci-changes.test.sh) all ;;
		# The notices of the packages the pages bundle: the build fails on one they
		# do not list (P7.2).
		licenses/browser-packages.txt) quick=true e2e=true ;;
		# Text only (including App Store metadata and screenshots).
		*.md | docs/* | licenses/* | LICENSE | .gitignore | .gitattributes | ios/AppStore/*) ;;
		# Shell and the deploy's helpers: the quick job's shellcheck and Vitest.
		scripts/* | deploy/* | ios/screenshots.sh) quick=true ;;
		# The app's Rust MLS member and media transport, held to ts-mls and
		# mediasoup by voice:mls and voice:transport, and linked into the app (P5.3).
		ios/mls/*) mls=true ios_package=true ios_ui=true ;;
		ios/HollerKey/* | ios/HollerKeyUITests/* | ios/HollerKeyKit/Sources/* | \
			ios/HollerKey.xcodeproj/* | ios/Config/* | ios/test.sh | ios/simulator.mjs)
			ios_package=true ios_ui=true ;;
		# The App Store tool, tested in Vitest (web/scripts/appstore.spec.ts, P7.1).
		ios/appstore.mjs) quick=true ;;
		ios/*) ios_package=true ;;
		web/*)
			quick=true e2e=true
			case $file in
				# Dependencies can change anything.
				web/package.json | web/pnpm-lock.yaml | web/pnpm-workspace.yaml | web/patches/*) all ;;
				# What the app speaks to or is generated from (AGENTS.md section 4).
				web/src/lib/protocol-v1.ts | web/src/lib/server/api/* | web/src/lib/server/room/* | \
					web/server/* | web/src/lib/room/words.ts | web/src/lib/room/ios-*.spec.ts | \
					web/src/lib/art/ios-art.spec.ts | web/src/styles/theme.css | web/src/styles/kit.css | \
					web/src/styles/contrast.ts | web/scripts/protocol-swift.ts | \
					web/scripts/art/* | web/scripts/generate-art.js)
					ios_package=true ;;
			esac
			case $file in
				# The voice stack: SFrame, MLS, signalling, the SFU and its checks.
				web/src/lib/voice/* | web/src/lib/server/voice/* | web/voice/* | \
					web/vite.voice.config.ts | web/playwright.voice-check.config.ts | \
					web/scripts/sframe-vectors.ts | web/scripts/mls-native.ts | web/scripts/voice-*)
					voice=true ;;
			esac
			# Voice signalling, SFrame and the safety code are ported to Swift.
			case $file in
				web/src/lib/voice/signalling.ts | web/src/lib/voice/sframe* | \
					web/src/lib/voice/voice-code* | web/src/lib/voice/voice-words.json) ios_package=true ;;
			esac
			# The MLS design the app's Rust member is held to, and the media
			# server its transport is (P5.3).
			case $file in
				web/src/lib/voice/group.ts | web/src/lib/voice/delivery.ts | web/src/lib/voice/psk.ts | \
					web/scripts/mls-native.ts | web/scripts/transport-native.ts | \
					web/src/lib/server/voice/media.ts) mls=true ;;
			esac
			;;
		*) all ;;
	esac
done <<< "$files"

printf 'quick=%s\ne2e=%s\nvoice=%s\nios_package=%s\nios_ui=%s\nmls=%s\n' \
	"$quick" "$e2e" "$voice" "$ios_package" "$ios_ui" "$mls"
