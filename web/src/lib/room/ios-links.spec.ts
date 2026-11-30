// The iPhone and iPad app's link fixture (P4.2): what the room page makes of an
// invite link's fragment (`readFragment` in psk.ts), for HollerKeyKit's
// `RoomSecretFragment` to answer the same of every one (RoomLinkTests.swift):
// no Room Secret, a link secret's bytes, or a fragment that names one wrongly.
//
// This test fails while the committed fixture is stale. `pnpm ios:fixtures`
// writes it again. A change to either side lands in both in the same commit.
import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { fragmentOf, readFragment, toBase64Url } from '../voice/psk.ts';
import { hex } from '../voice/sframe-vectors.ts';

const FIXTURE = new URL('../../../../ios/HollerKeyKit/Fixtures/links.json', import.meta.url);

const bytes = (length: number, from = 0) =>
	Uint8Array.from({ length }, (_, at) => (from + at * 37) & 0xff);

export function links() {
	const sixteen = toBase64Url(bytes(16));
	const hashes = [
		'',
		'#',
		'#x=1',
		fragmentOf(bytes(16)),
		fragmentOf(bytes(32, 5)),
		fragmentOf(bytes(64, 9)),
		fragmentOf(bytes(15)),
		fragmentOf(bytes(65)),
		fragmentOf(bytes(17, 200)),
		fragmentOf(bytes(18, 201)),
		`${fragmentOf(bytes(16))}&x=1`,
		`#x=1&k=${sixteen}`,
		`#k=${sixteen}&k=${sixteen}`,
		`#k=${sixteen}=`,
		`#k=${sixteen.slice(0, -1)}B`,
		`#k=${sixteen.replace(/./u, '+')}`,
		`#k=${sixteen}A`,
		'#k=',
		'#K=' + sixteen,
		`k=${sixteen}`
	];
	return {
		note: 'Written by pnpm ios:fixtures (web/src/lib/room/ios-links.spec.ts). Never edit by hand.',
		fragments: hashes.map((hash) => {
			const read = readFragment(hash);
			return {
				hash,
				kind: read.kind,
				secret: read.kind === 'secret' ? hex(read.secret) : null
			};
		})
	};
}

it('links.json is what the room page reads from a fragment', () => {
	const text = JSON.stringify(links(), null, '\t') + '\n';
	if (process.env.IOS_FIXTURES === 'write') writeFileSync(FIXTURE, text);
	expect(readFileSync(FIXTURE, 'utf8') === text, 'links.json is stale: run pnpm ios:fixtures').toBe(
		true
	);
});
