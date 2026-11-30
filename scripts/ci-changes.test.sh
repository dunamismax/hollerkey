#!/usr/bin/env bash
# Checks scripts/ci-changes.sh against fixed file lists (run by CI's quick job).
set -euo pipefail
cd "$(dirname "$0")/.."

failed=0
expect() {
	local want=$1 got
	shift
	got=$(printf '%s\n' "$@" | scripts/ci-changes.sh - | tr '\n' ' ')
	if [[ $got != "$want " ]]; then
		echo "FAIL [$*]: got '$got', want '$want'"
		failed=1
	fi
}

none='quick=false e2e=false voice=false ios=false'
every='quick=true e2e=true voice=true ios=true'

expect "$none" BUILD.md
expect "$none" BUILD.md AGENTS.md docs/upstream.md docs/build-history.md licenses/ts-mls.txt LICENSE
expect "$none" ''
expect 'quick=true e2e=false voice=false ios=false' deploy/update.sh
expect 'quick=true e2e=false voice=false ios=false' scripts/upstream-check.sh BUILD.md
expect 'quick=true e2e=true voice=false ios=false' web/src/routes/+page.svelte
expect 'quick=true e2e=true voice=false ios=false' web/e2e/site.e2e.ts docs/design.md
expect 'quick=true e2e=true voice=true ios=false' web/src/lib/server/voice/media.ts
expect 'quick=true e2e=true voice=true ios=true' web/src/lib/voice/sframe.ts
expect 'quick=true e2e=true voice=true ios=true' web/src/lib/voice/signalling.ts
expect 'quick=true e2e=true voice=false ios=true' web/src/lib/protocol-v1.ts
expect 'quick=true e2e=true voice=false ios=true' web/server/api.ts
expect 'quick=true e2e=true voice=false ios=true' web/src/lib/server/room/rooms.ts
expect 'quick=true e2e=true voice=false ios=true' web/scripts/art/mark.js
expect 'quick=false e2e=false voice=false ios=true' ios/HollerKey/ContentView.swift
expect 'quick=false e2e=false voice=true ios=true' ios/mls/src/lib.rs
expect "$every" web/pnpm-lock.yaml
expect "$every" .github/workflows/test.yml
expect "$every" scripts/ci-changes.sh
expect "$every" Makefile

# No base to compare: everything runs.
got=$(scripts/ci-changes.sh 0000000000000000000000000000000000000000 HEAD 2> /dev/null | tr '\n' ' ')
[[ $got == "$every " ]] || { echo "FAIL [zero base]: got '$got'"; failed=1; }
got=$(scripts/ci-changes.sh 2> /dev/null | tr '\n' ' ')
[[ $got == "$every " ]] || { echo "FAIL [no arguments]: got '$got'"; failed=1; }

if ((failed)); then exit 1; fi
echo "ci-changes: all cases pass"
