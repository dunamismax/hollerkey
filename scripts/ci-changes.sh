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
#           deploy relies on (deploy/ci-status.py)
#   e2e     Playwright, one job per browser engine, desktop and phone
#   voice   pnpm voice:check
#   ios     ios/test.sh (its job arrives with P4.1)
#   mls     ios-mls: pnpm voice:mls, ios/mls/build-apple.sh and HollerKeyMLS's
#           swift test, only for the MLS member's own files (P5.1, D-18)
#
# A change to the text alone (the manuals, docs/, licences) calls for nothing.
# When BASE is missing, all zeros (a new branch) or not in the checkout (a
# force push), or a path is one this script does not know, every group runs:
# an unneeded run costs minutes, a missed one a broken deploy. Keep the lists
# in step with AGENTS.md section 4 ("Before each push") and section 6.
set -euo pipefail

quick=false e2e=false voice=false ios=false mls=false
all() { quick=true e2e=true voice=true ios=true mls=true; }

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
		# Text only.
		*.md | docs/* | licenses/* | LICENSE | .gitignore | .gitattributes) ;;
		# Shell and the deploy's helpers: the quick job's shellcheck and Vitest.
		scripts/* | deploy/*) quick=true ;;
		# The app's Rust MLS member, held to ts-mls by voice:mls.
		ios/mls/*) mls=true ;;
		ios/*) ios=true ;;
		web/*)
			quick=true e2e=true
			case $file in
				# Dependencies can change anything.
				web/package.json | web/pnpm-lock.yaml | web/pnpm-workspace.yaml | web/patches/*) all ;;
				# What the app speaks to or is generated from (AGENTS.md section 4).
				web/src/lib/protocol-v1.ts | web/src/lib/server/api/* | web/src/lib/server/room/* | \
					web/server/* | \
					web/scripts/protocol-swift.ts | web/scripts/ios-fixtures.ts | \
					web/scripts/art/* | web/scripts/generate-art.js | web/voice/app/*)
					ios=true ;;
			esac
			case $file in
				# The voice stack: SFrame, MLS, signalling, the SFU and its checks.
				web/src/lib/voice/* | web/src/lib/server/voice/* | web/voice/* | \
					web/vite.voice.config.ts | web/playwright.voice-check.config.ts | \
					web/scripts/sframe-vectors.ts | web/scripts/mls-native.ts | web/scripts/voice-*)
					voice=true ;;
			esac
			# Voice signalling and SFrame are ported to Swift.
			case $file in
				web/src/lib/voice/signalling.ts | web/src/lib/voice/sframe*) ios=true ;;
			esac
			# The MLS design the app's Rust member is held to.
			case $file in
				web/src/lib/voice/group.ts | web/src/lib/voice/delivery.ts | web/src/lib/voice/psk.ts | \
					web/scripts/mls-native.ts) mls=true ;;
			esac
			;;
		*) all ;;
	esac
done <<< "$files"

printf 'quick=%s\ne2e=%s\nvoice=%s\nios=%s\nmls=%s\n' "$quick" "$e2e" "$voice" "$ios" "$mls"
