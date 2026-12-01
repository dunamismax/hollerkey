// The iPhone and iPad app's link fixture (P4.2): what the room page makes of an
// invite link's fragment (`readFragment` in psk.ts), for HollerKeyKit's
// `RoomSecretFragment` to answer the same of every one (RoomLinkTests.swift):
// no Room Secret, a link secret's bytes, or a fragment that names one wrongly.
// And (P4.2b) what the console makes of a code typed or pasted to join a room
// (`enteredCode` in codes.ts), for the app's `EnteredCode` to read the same.
//
// This test fails while the committed fixture is stale. `pnpm ios:fixtures`
// writes it again. A change to either side lands in both in the same commit.
import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { fragmentOf, readFragment, toBase64Url } from '../voice/psk.ts';
import { enteredCode } from './codes.ts';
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
	const typed = [
		'K7QM-4TZX',
		'k7qm-4tzx',
		'K7QM 4TZX',
		' k7qm4tzx ',
		'\tZZ22-9999\n',
		'K7QM--4TZX',
		'K7QM  4TZX',
		'K7QM-4TZ',
		'K7QM-4TZXA',
		'K0QM-4TZX',
		'KOQM-4TZX',
		'K1QM-4TZX',
		'KIQM-4TZX',
		'KLQM-4TZX',
		'KUQM-4TZX',
		'K7QM_4TZX',
		'pQ7xT2mN9aBcDeF0',
		'pQ7xT2mN9aBcDeF',
		'pQ7xT2mN9aBcDeF0A',
		'pQ7xT2mN9aBc+eF0',
		'https://hollerkey.com/r/pQ7xT2mN9aBcDeF0',
		'https://hollerkey.com/r/pQ7xT2mN9aBcDeF0/',
		`https://hollerkey.com/r/pQ7xT2mN9aBcDeF0${fragmentOf(bytes(16))}`,
		`  https://radio.example.org:8443/r/pQ7xT2mN9aBcDeF0/${fragmentOf(bytes(32, 5))}  `,
		'hollerkey.com/r/pQ7xT2mN9aBcDeF0#x=1',
		'/r/pQ7xT2mN9aBcDeF0',
		'https://hollerkey.com/r/pQ7xT2mN9aBcDeF0?x=1',
		'https://hollerkey.com/r/short',
		'https://hollerkey.com/r/K7QM-4TZX',
		'https://example.com/',
		'hello there',
		''
	];
	return {
		note: 'Written by pnpm ios:fixtures (web/src/lib/room/ios-links.spec.ts). Never edit by hand.',
		entered: typed.map((text) => ({ typed: text, read: enteredCode(text) })),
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
