#!/usr/bin/env bash
# A release build of the iPhone and iPad app (P5.6a, docs/ios.md):
# archived, signed with the owner's team and exported for App Store Connect from the
# command line, then checked. The coordinating session runs it, never a build run (AGENTS.md
# section 4).
#
#   ios/release.sh             archive and export to ios/DerivedData/release/export
#   ios/release.sh upload      the same, then upload the .ipa to App Store Connect (TestFlight)
#
# HOLLERKEY_TEAM         the team id (D9QMP3LP8H, the owner's: Q-3). The project names no team,
#                        so CI and the Simulator need none.
# HOLLERKEY_ASC_KEY_ID   the owner's App Store Connect API key id (FL7FBMC22J, D-15), and
# HOLLERKEY_ASC_ISSUER   its issuer id, for the upload alone; altool finds the key's .p8 in
#                        ~/.appstoreconnect/private_keys (CONTRIBUTING.md).
#
# Signing is manual and never touches Xcode's accounts: the archive and the export use the
# Apple Distribution certificate in the login keychain and the App Store profile
# “HollerKey App Store”, both made through the App Store Connect API with the key (D-15), and
# the upload is altool's with the key. Never pass -allowProvisioningUpdates or an
# -authentication* flag to xcodebuild: with them it has loaded the Apple ID signed
# in to Xcode, found its keychain entry invalid and signed the owner out of Xcode, every time
# (AGENTS.md section 3). Around each xcodebuild the script compares Xcode's signed-in
# accounts and stops if one went.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
root=$(dirname "$here")
what=${1:-export}
case "$what" in export | upload) ;; *) echo "usage: ios/release.sh [export|upload]" >&2; exit 2 ;; esac

out="$here/DerivedData/release"
archive="$out/HollerKey.xcarchive"
exported="$out/export"
logs="$out/logs"

team=${HOLLERKEY_TEAM:-D9QMP3LP8H}
key_id=${HOLLERKEY_ASC_KEY_ID:-FL7FBMC22J}
profile="HollerKey App Store"
identity="Apple Distribution"
bundle=com.hollerkey.app

# The same version checks as ios/test.sh: the build the app names to the server is its
# CFBundleVersion, and every build the server must keep reading has a recorded session.
build=$(sed -n 's/.*public static let number = \([0-9][0-9]*\).*/\1/p' "$here/HollerKeyKit/Sources/HollerKeyKit/AppBuild.swift")
for version in $(sed -n 's/.*CURRENT_PROJECT_VERSION = \([^;]*\);.*/\1/p' "$here/HollerKey.xcodeproj/project.pbxproj"); do
	if [ "$version" != "$build" ]; then
		echo "CURRENT_PROJECT_VERSION is $version but AppBuild.number is $build: make them agree" >&2
		exit 1
	fi
done
if [ ! -f "$root/web/src/lib/server/api/app-sessions/build-$build.json" ]; then
	echo "build $build has no recorded session (web/src/lib/server/api/app-sessions): record one first (P4.3a)" >&2
	exit 1
fi

# The certificate and the profile must be here already; nothing makes them on the fly.
security find-identity -v -p codesigning | grep -q "Apple Distribution: .*($team)" || {
	echo "No Apple Distribution identity for team $team in the keychain (BUILD.md, P5.6a)" >&2
	exit 1
}
profiles_dir="$HOME/Library/MobileDevice/Provisioning Profiles"
found=
for candidate in "$profiles_dir"/*.mobileprovision; do
	[ -f "$candidate" ] || continue
	if security cms -D -i "$candidate" 2>/dev/null | plutil -extract Name raw -o - - 2>/dev/null | grep -qx "$profile"; then
		found=$candidate
	fi
done
[ -n "$found" ] || { echo "No provisioning profile named '$profile' in $profiles_dir" >&2; exit 1; }
if [ "$what" = upload ] && [ -z "${HOLLERKEY_ASC_ISSUER:-}" ]; then
	echo "The upload needs HOLLERKEY_ASC_ISSUER, the API key's issuer id (CONTRIBUTING.md)" >&2
	exit 1
fi

# Xcode's signed-in accounts, as its defaults list them. An xcodebuild that drops one has
# signed the owner out: stop there, and sign nothing more from the command line. An empty
# list before is no reason to stop (the owner may be signed out already).
accounts() { defaults read com.apple.dt.Xcode DVTDeveloperAccountManagerAppleIDLists 2>/dev/null | grep -c 'identifier' || true; }
before=$(accounts)
check_accounts() {
	if [ "$(accounts)" -lt "$before" ]; then
		echo "Xcode's signed-in accounts went from $before to $(accounts) during $1: stop command-line signing and tell the owner" >&2
		exit 1
	fi
}

rm -rf "$out"
mkdir -p "$logs"

# The app's MLS member and media transport (ios/mls, Rust), for the iPhone, as ios/test.sh
# builds it when it is missing or older than the crate.
framework="$here/mls/swift/Frameworks/HollerKeyMLS.xcframework"
if [ ! -f "$framework/Info.plist" ] || [ -n "$(find "$here/mls/src" "$here/mls/include" \
	"$here/mls/Cargo.toml" "$here/mls/Cargo.lock" -newer "$framework/Info.plist" -print -quit)" ]; then
	echo "Building HollerKeyMLS"
	"$here/mls/build-apple.sh" >"$logs/mls.log" 2>&1 || { tail -40 "$logs/mls.log" >&2; exit 1; }
fi

echo "Archiving build $build for team $team"
xcodebuild archive \
	-project "$here/HollerKey.xcodeproj" \
	-scheme HollerKey \
	-configuration Release \
	-destination 'generic/platform=iOS' \
	-archivePath "$archive" \
	DEVELOPMENT_TEAM="$team" \
	CODE_SIGN_STYLE=Manual \
	CODE_SIGN_IDENTITY="$identity" \
	PROVISIONING_PROFILE_SPECIFIER="$profile" \
	>"$logs/archive.log" 2>&1 || { check_accounts archive; tail -40 "$logs/archive.log" >&2; exit 1; }
check_accounts archive

# Export to an .ipa, so the checks below read the app as it is uploaded.
cat >"$out/ExportOptions.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>method</key>
	<string>app-store-connect</string>
	<key>destination</key>
	<string>export</string>
	<key>teamID</key>
	<string>$team</string>
	<key>signingStyle</key>
	<string>manual</string>
	<key>signingCertificate</key>
	<string>$identity</string>
	<key>provisioningProfiles</key>
	<dict>
		<key>$bundle</key>
		<string>$profile</string>
	</dict>
	<key>uploadSymbols</key>
	<true/>
	<key>manageAppVersionAndBuildNumber</key>
	<false/>
</dict>
</plist>
PLIST
echo "Exporting for App Store Connect"
xcodebuild -exportArchive \
	-archivePath "$archive" \
	-exportPath "$exported" \
	-exportOptionsPlist "$out/ExportOptions.plist" \
	>"$logs/export.log" 2>&1 || {
	check_accounts export
	grep -E 'error:' "$logs/export.log" >&2 || tail -40 "$logs/export.log" >&2
	exit 1
}
check_accounts export

# What a release must be, read from the exported .ipa's app.
ipa=$(ls "$exported"/*.ipa 2>/dev/null | head -1)
[ -n "$ipa" ] || { echo "release check failed: no .ipa exported" >&2; exit 1; }
rm -rf "$out/ipa"
mkdir -p "$out/ipa"
unzip -q "$ipa" -d "$out/ipa"
app="$out/ipa/Payload/HollerKey.app"
plist="$app/Info.plist"
fail() { echo "release check failed: $1" >&2; exit 1; }
read_plist() { /usr/libexec/PlistBuddy -c "Print :$1" "$plist" 2>/dev/null || true; }

[ "$(read_plist CFBundleIdentifier)" = "$bundle" ] || fail "bundle id is $(read_plist CFBundleIdentifier)"
[ "$(read_plist CFBundleVersion)" = "$build" ] || fail "CFBundleVersion is $(read_plist CFBundleVersion), not $build"
version=$(read_plist CFBundleShortVersionString)
[ -n "$(read_plist NSMicrophoneUsageDescription)" ] || fail "no microphone usage description"
# Background audio keeps rooms live with the screen locked (P5.4).
if ! /usr/libexec/PlistBuddy -c "Print :UIBackgroundModes" "$plist" 2>/dev/null | grep -qw audio; then
	fail "UIBackgroundModes does not include audio"
fi
# Only a debug build may speak plain HTTP to a local server, or answer the debug scheme
# (AGENTS.md section 8).
[ -z "$(read_plist NSAppTransportSecurity)" ] || fail "the release allows plain HTTP"
if /usr/libexec/PlistBuddy -c "Print :CFBundleURLTypes" "$plist" 2>/dev/null | grep -q hollerkey-test; then
	fail "the release answers the debug scheme hollerkey-test://"
fi
# Export compliance is answered in the Info.plist (Q-3: France left out of the territories).
[ "$(read_plist ITSAppUsesNonExemptEncryption)" = false ] || fail "ITSAppUsesNonExemptEncryption is not false"
# The app embeds no web view that plays or captures audio (D-11, AGENTS.md section 8).
[ ! -d "$app/Voice.bundle" ] || fail "a Voice.bundle web page is in the app"
# A debug build's switches and hooks are compiled out of the release.
for switch in HOLLERKEY_VOICE_TONE HOLLERKEY_SERVER HOLLERKEY_DISPLAY_ORIGIN HOLLERKEY_OPEN HOLLERKEY_VOICE HOLLERKEY_SCAN HOLLERKEY_JOIN HOLLERKEY_SHEET HOLLERKEY_INVITE_DO hollerkey-test; do
	if strings "$app/HollerKey" | grep -q "$switch"; then fail "a debug-only switch is in the binary: $switch"; fi
done
codesign --verify --deep --strict "$app" || fail "the signature does not verify"
authority=$(codesign -dvv "$app" 2>&1 | sed -n 's/^Authority=\(Apple Distribution.*\)/\1/p' | head -1)
[ -n "$authority" ] || fail "not signed for distribution: $(codesign -dvv "$app" 2>&1 | grep Authority | head -1)"
codesign -d --entitlements - --xml "$app" 2>/dev/null | plutil -p - >"$out/entitlements.txt" || true
grep -q '"get-task-allow" => false' "$out/entitlements.txt" || fail "the build can be debugged (get-task-allow)"
# Invite links open the app (P4.2).
grep -q 'applinks:hollerkey.com' "$out/entitlements.txt" || fail "no Associated Domains entitlement for the site"
size=$(du -h "$ipa" | cut -f1)
echo "HollerKey $version ($build), signed by $authority: $ipa ($size)"
if [ "$what" = upload ]; then
	# altool with the API key: no xcodebuild, so nothing loads Xcode's accounts.
	echo "Uploading to App Store Connect"
	xcrun altool --upload-app --type ios --file "$ipa" \
		--apiKey "$key_id" --apiIssuer "$HOLLERKEY_ASC_ISSUER" \
		>"$logs/upload.log" 2>&1 || { check_accounts upload; tail -40 "$logs/upload.log" >&2; exit 1; }
	check_accounts upload
	echo "HollerKey $version ($build): uploaded to App Store Connect"
fi
