/**
 * Callsigns: the names guests go by (P0.3, D-3).
 *
 * A first visit gives a guest a random callsign such as `Echo Heron 42`, a word
 * from the radio and a word from outdoors. It is theirs to change, and need
 * not be unique: people are told apart by their public reference, never by
 * what they call themselves.
 *
 * {@link cleanCallsign} is the only way a typed callsign reaches a guest. It
 * is the one piece of free text a person can put in front of others (D-1), so
 * it is short, a single line of letters and digits, and checked against
 * blocked words with letter swaps undone and spaced-out letters read together.
 */
import { randomInt } from 'node:crypto';

/** The fewest and the most characters a callsign has. */
export const CALLSIGN_MIN = 2;
export const CALLSIGN_MAX = 24;

/** The spelling alphabet, and words heard on a radio. */
export const RADIO = [
	'Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf', 'Hotel', 'India', 'Juliet',
	'Kilo', 'Lima', 'Mike', 'November', 'Oscar', 'Papa', 'Quebec', 'Romeo', 'Sierra', 'Tango',
	'Uniform', 'Victor', 'Whiskey', 'Xray', 'Yankee', 'Zulu', 'Amber', 'Beacon', 'Carrier', 'Copper',
	'Dial', 'Dipole', 'Dynamo', 'Ember', 'Filament', 'Harbor', 'Lantern', 'Longwave', 'Midnight',
	'Morse', 'Relay', 'Roger', 'Shortwave', 'Signal', 'Skywave', 'Solar', 'Static', 'Summit',
	'Tower', 'Vector'
] as const; // prettier-ignore

/** Animals, trees and places outdoors. */
export const NATURE = [
	'Alder', 'Aspen', 'Badger', 'Birch', 'Bison', 'Canyon', 'Cedar', 'Condor', 'Coyote', 'Crane',
	'Creek', 'Delta', 'Dune', 'Eagle', 'Elk', 'Falcon', 'Fern', 'Finch', 'Fox', 'Glacier',
	'Hare', 'Hawk', 'Heron', 'Juniper', 'Kestrel', 'Lark', 'Lynx', 'Maple', 'Marten', 'Meadow',
	'Mesa', 'Moose', 'Osprey', 'Otter', 'Owl', 'Pine', 'Puffin', 'Raven', 'Ridge', 'River',
	'Robin', 'Sparrow', 'Spruce', 'Stag', 'Swift', 'Tern', 'Thistle', 'Willow', 'Wolf', 'Wren'
] as const; // prettier-ignore

/** A callsign like `Echo Heron 42`: one of 225,000, chosen with `node:crypto`. */
export function randomCallsign(): string {
	for (;;) {
		const radio = RADIO[randomInt(RADIO.length)];
		const nature = NATURE[randomInt(NATURE.length)];
		// `Delta` is in both lists; `Delta Delta` reads as a stutter.
		if (radio === nature) continue;
		const callsign = `${radio} ${nature} ${10 + randomInt(90)}`;
		if (cleanCallsign(callsign) === callsign) return callsign;
	}
}

/** Fragments no word of a callsign may contain once letter swaps are undone. */
const BLOCKED_WORDS = [
	'anal', 'anus', 'arse', 'bastard', 'bitch', 'bollock', 'boner', 'boob', 'cock', 'coon',
	'crap', 'cunt', 'dick', 'dildo', 'dyke', 'fag', 'fuck', 'gook', 'homo', 'jizz', 'kike',
	'nazi', 'nigg', 'nigr', 'penis', 'piss', 'porn', 'pussy', 'rape', 'retard', 'shit', 'slut',
	'spic', 'tits', 'twat', 'vagina', 'wank', 'whore', 'hitler', 'kkk'
]; // prettier-ignore
/** Ordinary words that contain a blocked fragment. */
const ALLOWED_WORDS = [
	'peacock',
	'cockatoo',
	'cockpit',
	'woodcock',
	'scunthorpe',
	'grape',
	'drape',
	'therapist',
	'cocktail'
];
/**
 * Whole words a callsign may not be made of: a guest is nobody's host,
 * moderator or staff by name, since a room's host is a role the server gives.
 */
const RESERVED_WORDS = new Set([
	'admin',
	'administrator',
	'hollerkey',
	'host',
	'mod',
	'moderator',
	'official',
	'staff',
	'support',
	'system'
]);
const SWAPS: Record<string, string> = {
	'0': 'o',
	'1': 'i',
	'3': 'e',
	'4': 'a',
	'5': 's',
	'7': 't',
	'8': 'b'
};

/** The callsign's words with accents dropped and letter swaps undone, and letters spelled out one by one joined. */
function words(text: string): string[] {
	const plain = text
		.normalize('NFKD')
		.replace(/[\u0080-￿]/g, '')
		.toLowerCase()
		.replace(/[0-9]/g, (c) => SWAPS[c] ?? c);
	const found: string[] = [];
	let spelled = '';
	for (const token of plain.split(/[^a-z]+/)) {
		if (token.length === 1) {
			spelled += token;
			continue;
		}
		if (spelled) {
			found.push(spelled);
			spelled = '';
		}
		if (token) found.push(token);
	}
	if (spelled) found.push(spelled);
	return found;
}

/** Letters and digits of any script, with single spaces, hyphens, apostrophes and full stops between them. */
const SHAPE = /^[\p{L}\p{N}](?:[ '’.-]?[\p{L}\p{M}\p{N}])*\.?$/u;

/**
 * A typed callsign as it is kept, or null if it may not be used.
 *
 * Kept: Unicode-normalized (NFKC), trimmed, with runs of spaces made one.
 * Refused: fewer than {@link CALLSIGN_MIN} or more than {@link CALLSIGN_MAX}
 * characters, anything but letters and digits with single separators between
 * them (so no line breaks, symbols, emoji or links), a blocked word, or a
 * reserved word such as `Host`. Each word is checked on its own (so
 * `Lunar Seal` is not read as `lunarseal`), and letters spaced or dotted apart
 * are read as one word.
 */
export function cleanCallsign(text: string): string | null {
	if (text.length > CALLSIGN_MAX * 8) return null;
	const callsign = text.normalize('NFKC').trim().replace(/\s+/g, ' ');
	const length = [...callsign].length;
	if (length < CALLSIGN_MIN || length > CALLSIGN_MAX || !SHAPE.test(callsign)) return null;
	for (let word of words(callsign)) {
		if (RESERVED_WORDS.has(word)) return null;
		for (const allowed of ALLOWED_WORDS) word = word.replaceAll(allowed, '');
		if (BLOCKED_WORDS.some((blocked) => word.includes(blocked))) return null;
	}
	return callsign;
}
