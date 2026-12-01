import AxeBuilder from '@axe-core/playwright';
import { WebSocket as NodeSocket } from 'ws';
import type { RoomState, ServerMessage } from '../src/lib/protocol-v1.ts';
import { expect, noOverflow, test } from './fixtures.ts';

// Everyone at once (P3.3b): a meeting of thirteen, the page's guest and twelve
// guests on raw room sockets, each from a network of its own (TEST-NET-2
// through the loopback's X-Forwarded-For, as Caddy sends it). The page's
// Everyone sheet holds a tile for each in a compact grid, raised hands first in
// their order, and the screen still fits a phone with nothing to scroll.

type Guest = { socket: NodeSocket; heard: ServerMessage[]; room: () => RoomState | null };

async function guest(origin: string, invite: string, n: number): Promise<Guest> {
	const forwarded = { 'x-forwarded-for': `198.51.100.${n}` };
	const made = await fetch(`${origin}/api/session`, {
		method: 'POST',
		headers: { origin, ...forwarded }
	});
	expect(made.status).toBe(200);
	const cookie = made.headers.getSetCookie()[0].split(';')[0];
	const socket = new NodeSocket(`${origin.replace(/^http/, 'ws')}/ws`, {
		headers: { origin, cookie, ...forwarded }
	});
	const heard: ServerMessage[] = [];
	// Listeners in the same tick the socket is made (AGENTS.md section 9).
	socket.on('message', (data) => heard.push(JSON.parse(String(data)) as ServerMessage));
	await new Promise((resolve, reject) => {
		socket.once('open', resolve);
		socket.once('error', reject);
	});
	socket.send(JSON.stringify({ type: 'hello', protocol: 1 }));
	socket.send(JSON.stringify({ type: 'join', room: null, invite }));
	const room = () => {
		const last = heard.findLast((one) => one.type === 'room');
		return last && last.type === 'room' ? last.room : null;
	};
	await expect.poll(() => room() !== null, { timeout: 10_000 }).toBe(true);
	return { socket, heard, room };
}

test('a meeting of thirteen: a tile for each, raised hands first, and nothing to scroll', async ({
	page,
	baseURL,
	cspViolations
}) => {
	await page.goto('/');
	await expect(page.getByText('On the air')).toBeVisible();
	await page.getByRole('button', { name: /Start Group Meeting/ }).click();
	await expect(page).toHaveURL(/\/r\/[A-Za-z0-9_-]{16}$/);
	const invite = new URL(page.url()).pathname.split('/').pop()!;
	const guests: Guest[] = [];
	try {
		for (let n = 1; n <= 12; n += 1) guests.push(await guest(baseURL!, invite, n));
		await expect(page.getByTestId('member')).toHaveCount(13);
		const id = guests[0].room()!.id;
		// Two hands, the later-joined first.
		guests[9].socket.send(JSON.stringify({ type: 'hand.raise', room: id }));
		await expect.poll(() => guests[0].room()?.hands.length).toBe(1);
		guests[4].socket.send(JSON.stringify({ type: 'hand.raise', room: id }));
		await expect.poll(() => guests[0].room()?.hands.length).toBe(2);
		const [first, second] = guests[0].room()!.hands;
		const name = (member: number) =>
			guests[0].room()!.members.find((one) => one.member === member)!.callsign;

		await page.getByTestId('people-toggle').click();
		const sheet = page.getByRole('region', { name: 'Everyone here' });
		await expect(sheet).toBeVisible();
		await expect(sheet.getByRole('heading')).toHaveText('13 of 50 here');
		const tiles = sheet.getByTestId('person-tile');
		await expect(tiles).toHaveCount(13);
		await expect(tiles.nth(0)).toContainText(name(first));
		await expect(tiles.nth(0)).toContainText('Hand 1');
		await expect(tiles.nth(1)).toContainText(name(second));
		await expect(tiles.nth(1)).toContainText('Hand 2');
		// Not in voice: no lamps, and no spatial toggle to give.
		await expect(sheet.getByTestId('quality-lamp')).toHaveCount(0);
		await expect(sheet.getByTestId('spatial-toggle')).toHaveCount(0);
		await noOverflow(page);
		const found = await new AxeBuilder({ page })
			.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
			.analyze();
		expect(found.violations).toEqual([]);

		// A name opens that person's sheet in place of the grid.
		await tiles
			.nth(1)
			.getByRole('button', { name: name(second) })
			.click();
		await expect(sheet).toBeHidden();
		await expect(page.getByTestId('person-sheet')).toBeVisible();
		await page.keyboard.press('Escape');

		// The room screen itself still fits, the strip scrolling inside itself.
		const [height, view] = await page.evaluate(() => [
			document.documentElement.scrollHeight,
			innerHeight
		]);
		expect(height).toBeLessThanOrEqual(view);
		expect(cspViolations).toEqual([]);
	} finally {
		for (const one of guests) one.socket.close();
	}
});
