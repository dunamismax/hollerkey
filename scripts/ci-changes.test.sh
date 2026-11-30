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

none='quick=false e2e=false voice=false ios=false mls=false'
every='quick=true e2e=true voice=true ios=true mls=true'

expect "$none" BUILD.md
expect "$none" BUILD.md AGENTS.md docs/upstream.md docs/build-history.md licenses/ts-mls.txt LICENSE
expect "$none" ''
expect 'quick=true e2e=false voice=false ios=false mls=false' deploy/update.sh
expect 'quick=true e2e=false voice=false ios=false mls=false' scripts/upstream-check.sh BUILD.md
expect 'quick=true e2e=true voice=false ios=false mls=false' web/src/routes/+page.svelte
expect 'quick=true e2e=true voice=false ios=false mls=false' web/e2e/site.e2e.ts docs/design.md
expect 'quick=true e2e=true voice=true ios=false mls=false' web/src/lib/server/voice/media.ts
expect 'quick=true e2e=true voice=true ios=false mls=true' web/src/lib/voice/group.ts
expect 'quick=true e2e=true voice=true ios=false mls=true' web/src/lib/voice/psk.ts
expect 'quick=true e2e=true voice=true ios=false mls=true' web/scripts/mls-native.ts
expect 'quick=true e2e=true voice=true ios=false mls=false' web/src/lib/voice/room.ts
expect 'quick=true e2e=true voice=true ios=true mls=false' web/src/lib/voice/sframe.ts
expect 'quick=true e2e=true voice=true ios=true mls=false' web/src/lib/voice/signalling.ts
expect 'quick=true e2e=true voice=false ios=true mls=false' web/src/lib/protocol-v1.ts
expect 'quick=true e2e=true voice=false ios=true mls=false' web/server/api.ts
expect 'quick=true e2e=true voice=false ios=true mls=false' web/src/lib/server/room/rooms.ts
expect 'quick=true e2e=true voice=false ios=true mls=false' web/scripts/art/mark.js
expect 'quick=false e2e=false voice=false ios=true mls=false' ios/HollerKey/ContentView.swift
expect 'quick=false e2e=false voice=false ios=false mls=true' ios/mls/src/lib.rs
expect 'quick=false e2e=false voice=false ios=false mls=true' ios/mls/swift/Package.swift ios/mls/Cargo.lock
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
