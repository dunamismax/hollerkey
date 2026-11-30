import { describe, expect, it } from 'vitest';
import { clientAddress, isLoopbackAddress, networkOf, networkTag } from './network.ts';

describe('networkOf', () => {
	it('keeps an IPv4 address whole', () => {
		expect(networkOf('203.0.113.7')).toBe('203.0.113.7');
		expect(networkOf(' 203.0.113.7 ')).toBe('203.0.113.7');
	});

	it('reads an IPv4-mapped IPv6 address as its IPv4 address', () => {
		expect(networkOf('::ffff:203.0.113.7')).toBe('203.0.113.7');
		expect(networkOf('::ffff:cb00:7107')).toBe('203.0.113.7');
	});

	it('cuts any other IPv6 address to its /64', () => {
		expect(networkOf('2001:db8:0:1:aaaa:bbbb:cccc:dddd')).toBe('2001:db8:0:1::/64');
		expect(networkOf('2001:db8:0:1::1')).toBe('2001:db8:0:1::/64');
		expect(networkOf('[2001:DB8:0:1::2]')).toBe('2001:db8:0:1::/64');
		expect(networkOf('fe80::1%en0')).toBe('fe80:0:0:0::/64');
		// A neighbouring /64 is another network.
		expect(networkOf('2001:db8:0:2::1')).toBe('2001:db8:0:2::/64');
	});

	it('leaves what is not an address as it is', () => {
		expect(networkOf('unknown')).toBe('unknown');
		expect(networkOf('')).toBe('');
	});
});

describe('isLoopbackAddress', () => {
	it('knows this machine by any of its loopback addresses', () => {
		for (const address of ['127.0.0.1', '127.8.9.10', '::1', '[::1]', '::ffff:127.0.0.1']) {
			expect(isLoopbackAddress(address), address).toBe(true);
		}
		for (const address of ['10.0.0.1', '128.0.0.1', '::2', '2001:db8::1', 'localhost', '']) {
			expect(isLoopbackAddress(address), address).toBe(false);
		}
	});
});

describe('clientAddress', () => {
	it('trusts the last forwarded address from a loopback peer alone', () => {
		// Caddy on this machine appends the client it saw.
		expect(clientAddress('127.0.0.1', '198.51.100.9, 203.0.113.7')).toBe('203.0.113.7');
		expect(clientAddress('::1', '203.0.113.7')).toBe('203.0.113.7');
		// A client that reaches the server directly cannot choose its own address.
		expect(clientAddress('198.51.100.9', '203.0.113.7')).toBe('198.51.100.9');
		expect(clientAddress('127.0.0.1', null)).toBe('127.0.0.1');
		expect(clientAddress('127.0.0.1', ' , ')).toBe('127.0.0.1');
		expect(clientAddress(null, '203.0.113.7')).toBe('unknown');
	});
});

describe('networkTag', () => {
	const secret = Buffer.from('a secret for the network tests');

	it('matches addresses of one network and tells networks apart', () => {
		expect(networkTag(secret, '2001:db8:0:1::1')).toBe(networkTag(secret, '2001:db8:0:1:9::2'));
		expect(networkTag(secret, '::ffff:203.0.113.7')).toBe(networkTag(secret, '203.0.113.7'));
		expect(networkTag(secret, '203.0.113.7')).not.toBe(networkTag(secret, '203.0.113.8'));
	});

	it('is a keyed hash that holds no address', () => {
		const tag = networkTag(secret, '203.0.113.7');
		expect(tag).toMatch(/^[0-9a-f]{24}$/);
		expect(tag).not.toContain('203');
		expect(networkTag(Buffer.from('another secret'), '203.0.113.7')).not.toBe(tag);
	});
});
