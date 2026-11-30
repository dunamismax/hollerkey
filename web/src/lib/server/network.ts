// Where a request came from, and the network that address belongs to, for
// limits and records kept per network (P0.3): an IPv4 address whole, an
// IPv4-mapped IPv6 address as its IPv4 address, and any other IPv6 address as
// its /64.
//
// A phone or a home on IPv6 holds a whole /64 and changes its address inside
// it at will (privacy addresses), so keyed by the whole address it could pass
// any limit on new guests and count as three networks in a voice suspension.
// The media port's firewall counts IPv6 by /64 too (deploy/voice-firewall.nft).
//
// Nothing keeps an address or its network as text: limits and records use
// `networkTag`, a keyed hash, and no log line names either.
//
// The room server and the voice service both import this file, so it uses
// relative imports and only erasable TypeScript.
import { createHmac } from 'node:crypto';
import { isIPv4, isIPv6 } from 'node:net';

// An address without the brackets of a URL or the zone of a link-local address
// (`fe80::1%eth0`), which names the interface, not the network.
function bare(address: string): string {
	let host = address.trim();
	if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
	const zone = host.indexOf('%');
	return zone === -1 ? host : host.slice(0, zone);
}

/** The key an address is limited and tagged under: `1.2.3.4`, or `2001:db8:0:1::/64`. */
export function networkOf(address: string): string {
	const host = bare(address);
	if (isIPv4(host)) return host;
	if (!isIPv6(host)) return address;
	const groups = expand(host.toLowerCase());
	if (groups === null) return address;
	if (groups.slice(0, 5).every((one) => one === 0) && groups[5] === 0xffff) {
		return [groups[6] >> 8, groups[6] & 0xff, groups[7] >> 8, groups[7] & 0xff].join('.');
	}
	return `${groups
		.slice(0, 4)
		.map((one) => one.toString(16))
		.join(':')}::/64`;
}

// The eight groups of a valid IPv6 address, a dotted IPv4 tail included.
function expand(host: string): number[] | null {
	let text = host;
	const dotted = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text);
	if (dotted) {
		const [a, b, c, d] = dotted.slice(1).map(Number);
		text = `${text.slice(0, dotted.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
	}
	const [head, tail] = text.includes('::') ? text.split('::') : [text, null];
	const left = head ? head.split(':') : [];
	const right = tail ? tail.split(':') : [];
	const missing = 8 - left.length - right.length;
	if (tail === null ? missing !== 0 : missing < 1) return null;
	const groups = [...left, ...Array<string>(tail === null ? 0 : missing).fill('0'), ...right];
	const numbers = groups.map((one) => parseInt(one, 16));
	return numbers.every((one) => Number.isInteger(one) && one >= 0 && one <= 0xffff)
		? numbers
		: null;
}

/** Whether an IP address is a loopback address (127.0.0.0/8 or ::1, also IPv4-mapped). */
export function isLoopbackAddress(address: string): boolean {
	const network = networkOf(address);
	if (isIPv4(network)) return network.startsWith('127.');
	const host = bare(address);
	if (!isIPv6(host)) return false;
	const groups = expand(host.toLowerCase());
	return groups !== null && groups.slice(0, 7).every((one) => one === 0) && groups[7] === 1;
}

/**
 * The address a request came from.
 *
 * Caddy, on the same machine, puts the client's address last in
 * `X-Forwarded-For` (it replaces whatever the client sent). The header is
 * trusted only from a loopback peer, so a client reaching the server directly
 * cannot choose its own address.
 */
export function clientAddress(
	peer: string | null | undefined,
	forwardedFor: string | null | undefined
): string {
	const from = peer || 'unknown';
	if (forwardedFor && isLoopbackAddress(from)) {
		const last = forwardedFor.slice(forwardedFor.lastIndexOf(',') + 1).trim();
		if (last) return last;
	}
	return from;
}

/**
 * A keyed hash of an address's network ({@link networkOf}). Addresses of one
 * network match, and neither the address nor its network is kept. `secret` is
 * the site's, so a tag in the database means nothing to a copy of the database.
 */
export function networkTag(secret: Uint8Array, address: string): string {
	return createHmac('sha256', secret)
		.update(`network:${networkOf(address)}`, 'utf8')
		.digest('hex')
		.slice(0, 24);
}
