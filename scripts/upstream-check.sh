#!/usr/bin/env bash
# Which RiverMind Poker commits since the last review touch what HollerKey
# inherited? (AGENTS.md section 2, Orient; docs/upstream.md)
#
#   scripts/upstream-check.sh            # commits since docs/upstream.md's last reviewed commit
#   scripts/upstream-check.sh <commit>   # commits since another RiverMind commit
#
# RIVERMIND_DIR names the RiverMind checkout (default: ../rivermind-poker beside
# this repository). It is read only: nothing is fetched, checked out or changed
# there. Fetch it yourself first (git -C ../rivermind-poker fetch) if it may be
# behind its origin.
#
# Prints one line per commit (hash, date, subject) with the inherited paths it
# touched, then the other commits by subject alone (poker work, and BUILD.md
# entries, which can carry a process step worth mirroring), then a count.
# Exits 0 whenever the checkout can be read: the list is for triage, not a gate. Record each relevant commit in
# docs/upstream.md as ported, skipped or deferred, then move the
# "Last reviewed" line to the newest commit you triaged.
set -euo pipefail

here=$(cd "$(dirname "$0")/.." && pwd)
upstream=${RIVERMIND_DIR:-$here/../rivermind-poker}
ledger=$here/docs/upstream.md

[[ -d $upstream/.git ]] || { echo "upstream-check: no RiverMind checkout at $upstream (set RIVERMIND_DIR)" >&2; exit 2; }
upstream=$(cd "$upstream" && pwd)

since=
case ${1:-} in
	-h | --help) sed -n '2,19p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
	*) since=${1:-} ;;
esac

if [[ -z $since ]]; then
	# The ledger's line reads: **Last reviewed:** `<hash>` (...)
	# shellcheck disable=SC2016 # the backticks are the ledger's text
	since=$(sed -n 's/^\*\*Last reviewed:\*\* `\([0-9a-f]\{7,40\}\)`.*/\1/p' "$ledger" | head -n 1)
	[[ -n $since ]] || { echo "upstream-check: no **Last reviewed:** line in $ledger" >&2; exit 2; }
fi
git -C "$upstream" rev-parse --verify --quiet "$since^{commit}" > /dev/null ||
	{ echo "upstream-check: $since is not a commit in $upstream (fetch it?)" >&2; exit 2; }

# What HollerKey inherited from RiverMind: the voice and crypto stack, the
# server skeleton and its safety pieces, the deploy kit, the test harness, CI,
# the app's API, voice and build scripts, licences, and the manuals whose
# pitfalls were carried over. Poker (engine, bots, tables, cards) is left out.
paths=(
	AGENTS.md CONTRIBUTING.md .github/ deploy/ licenses/
	web/src/lib/voice/ web/src/lib/server/voice/ web/voice/
	web/src/lib/server/api/ web/src/lib/server/db/ web/src/lib/server/csp.ts
	web/src/lib/server/head.ts web/src/lib/server/network.ts web/src/hooks.server.ts
	web/server/ web/patches/ web/drizzle.config.ts
	web/scripts/check-inline-code.js web/scripts/db-migrate.ts web/scripts/generate-art.js
	web/scripts/art/ web/scripts/visual-compare.ts web/scripts/protocol-swift.ts
	web/scripts/sframe-vectors.ts web/scripts/mls-native.ts web/scripts/voice-files.js
	web/scripts/voice-load.ts web/scripts/voice-check-linux.sh web/scripts/voice-measure-linux.sh
	web/e2e/server.ts web/e2e/global-setup.ts web/e2e/fixtures.ts web/e2e/visual/
	web/e2e/restart-server.ts web/e2e/voice.e2e.ts web/e2e/voice.live.ts web/e2e/site.live.ts
	web/playwright.config.ts web/playwright.live.config.ts web/playwright.visual.config.ts
	web/playwright.voice-check.config.ts web/vite.config.ts web/vite.server.config.ts
	web/vite.voice.config.ts web/package.json web/pnpm-workspace.yaml web/eslint.config.js
	web/prettier.config.js web/tsconfig.json web/.node-version
	ios/mls/ ios/test.sh ios/release.sh ios/voice-crossplay.sh ios/screenshots.sh
	ios/Config/ ios/RiverMindKit/Package.swift ios/RiverMindKit/Sources/RiverMindKit/Voice/
	ios/RiverMindKit/Sources/RiverMindKit/API.swift ios/RiverMindKit/Sources/RiverMindKit/Session.swift
	ios/RiverMindKit/Sources/RiverMindKit/Server.swift ios/RiverMindKit/Sources/RiverMindKit/AppBuild.swift
	ios/RiverMindKit/Sources/RiverMindKit/Look/
)

echo "RiverMind Poker at $upstream, since $(git -C "$upstream" log -1 --format='%h (%ad, %s)' --date=short "$since")"
echo "HEAD is $(git -C "$upstream" log -1 --format='%h (%ad)' --date=short HEAD)"
echo

count=0
while read -r hash; do
	[[ -n $hash ]] || continue
	count=$((count + 1))
	git -C "$upstream" log -1 --format='%h %ad %s' --date=short "$hash"
	git -C "$upstream" show --format= --name-only "$hash" -- "${paths[@]}" | sed 's/^/    /'
done < <(git -C "$upstream" log --reverse --format=%H "$since..HEAD" -- "${paths[@]}")

total=$(git -C "$upstream" rev-list --count "$since..HEAD")
if ((total > count)); then
	echo
	echo "Not touching inherited paths (check BUILD.md entries for process steps):"
	inherited=$(git -C "$upstream" log --format=%H "$since..HEAD" -- "${paths[@]}")
	while read -r hash; do
		grep -qx "$hash" <<< "$inherited" && continue
		git -C "$upstream" log -1 --format='  %h %ad %s' --date=short "$hash"
	done < <(git -C "$upstream" log --reverse --format=%H "$since..HEAD")
fi

echo
echo "$count of $total commits since $since touch inherited paths."
