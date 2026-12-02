import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, noOverflow, test } from './fixtures.ts';

// The Instant Channel Console (P3.1): a guest made on the first visit with no
// form, a room made and entered in one tap, the room options, the callsign
// and Burn Identity, and an invite's page as a messaging app and a second
// guest see it.

const callsignOf = (page: Page) => page.getByTestId('callsign');

async function ready(page: Page): Promise<string> {
	await page.goto('/');
	await expect(page.getByText('On the air')).toBeVisible();
	const callsign = (await callsignOf(page).textContent())?.trim() ?? '';
	expect(callsign).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+ \d{2}$/);
	return callsign;
}

const axe = async (page: Page) =>
	(
		await new AxeBuilder({ page })
			.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
			.analyze()
	).violations;

test('enters a new Walkie-Talkie channel in one tap, as a guest made with no form', async ({
	page,
	cspViolations
}) => {
	const callsign = await ready(page);
	await noOverflow(page);
	expect(await axe(page)).toEqual([]);
	// One click, and the guest is in the channel.
	// Verify Tailwind responsive breakpoints compile (sm:grid-cols-2 on desktop vs 1 column on phone).
	const walkieBox = await page.getByRole('button', { name: /New Walkie-Talkie/ }).boundingBox();
	const lineBox = await page.getByRole('button', { name: /Drop a Line/ }).boundingBox();
	expect(walkieBox && lineBox).toBeTruthy();
	const width = page.viewportSize()?.width ?? 0;
	if (width >= 640) {
		expect(Math.abs(walkieBox!.y - lineBox!.y)).toBeLessThan(8);
		expect(lineBox!.x).toBeGreaterThan(walkieBox!.x + 40);
	} else {
		expect(lineBox!.y).toBeGreaterThan(walkieBox!.y + 40);
		// Primary room actions sit immediately above the fold on phones.
		expect(walkieBox!.y + walkieBox!.height).toBeLessThan(page.viewportSize()!.height);
	}
	await page.getByRole('button', { name: /New Walkie-Talkie/ }).click();
	await expect(page).toHaveURL(/\/r\/[A-Za-z0-9_-]{16}$/);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^Channel [A-Z][a-z]+ \d{2}$/);
	const members = page.getByRole('region', { name: 'Members' });
	await expect(members.getByRole('listitem')).toHaveCount(1);
	await expect(members.getByRole('listitem')).toContainText(callsign);
	await expect(members.getByRole('listitem')).toContainText('You');
	await expect(members.getByRole('listitem')).toContainText('Host');
	await expect(page.getByTestId('callout')).toHaveText('Channel clear.');
	await expect(page.getByText('Ephemeral', { exact: true })).toBeVisible();
	await noOverflow(page);
	expect(await axe(page)).toEqual([]);
	await page.getByRole('button', { name: 'Leave' }).click();
	await expect(page).toHaveURL(/\/$/);
	expect(cspViolations).toEqual([]);
});

test('makes each kind of room from the console', async ({ page }) => {
	await ready(page);
	await page.getByRole('button', { name: /Drop a Line/ }).click();
	await expect(page.getByText('Drop a Line', { exact: true })).toBeVisible();
	await expect(page.getByText('Ringing', { exact: true })).toBeVisible();
	await page.getByRole('button', { name: 'Leave' }).click();
	for (const [button, tag] of [
		[/Start Group Call/, 'Group Call'],
		[/Start Group Meeting/, 'Group Meeting']
	] as const) {
		await page.getByRole('button', { name: button }).click();
		await expect(page.getByText(tag, { exact: true })).toBeVisible();
		await expect(page.getByTestId('callout')).toHaveText('Not in voice yet.');
		await page.getByRole('button', { name: 'Leave' }).click();
		await expect(page).toHaveURL(/\/$/);
	}
});

test('keeps a Room Secret in the link’s fragment alone, with the options chosen', async ({
	page,
	browser,
	baseURL
}) => {
	const sent: string[] = [];
	page.on('request', (request) => sent.push(`${request.url()} ${request.postData() ?? ''}`));
	page.on('websocket', (socket) =>
		socket.on('framesent', (frame) => sent.push(String(frame.payload)))
	);
	await ready(page);
	await page.getByRole('button', { name: 'Room options' }).click();
	await page.getByRole('button', { name: 'Persistent' }).click();
	await page.getByRole('button', { name: 'Open PTT' }).click();
	await page.getByRole('button', { name: 'Lock with a secret' }).click();
	await expect(page.getByRole('button', { name: 'Lock with a secret' })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	await page.getByRole('button', { name: /New Walkie-Talkie/ }).click();
	await expect(page).toHaveURL(/\/r\/[A-Za-z0-9_-]{16}#k=[A-Za-z0-9_-]{22}$/);
	await expect(page.getByText('Room Secret', { exact: true })).toBeVisible();
	await expect(page.getByText('Persistent', { exact: true })).toBeVisible();
	await expect(page.getByTestId('callout')).toContainText('Open PTT');
	const link = page.url();
	const secret = new URL(link).hash.slice('#k='.length);

	// A second guest opens the link: both are in the channel.
	const context = await browser.newContext({ baseURL });
	const other = await context.newPage();
	other.on('request', (request) => sent.push(`${request.url()} ${request.postData() ?? ''}`));
	other.on('websocket', (socket) =>
		socket.on('framesent', (frame) => sent.push(String(frame.payload)))
	);
	await other.goto(link);
	await expect(other.getByRole('region', { name: 'Members' }).getByRole('listitem')).toHaveCount(2);
	await expect(page.getByRole('region', { name: 'Members' }).getByRole('listitem')).toHaveCount(2);
	await expect(other.getByText('Room Secret', { exact: true })).toBeVisible();
	// The secret never left either browser.
	expect(sent.length).toBeGreaterThan(4);
	expect(sent.filter((line) => line.includes(secret))).toEqual([]);
	await context.close();
});

test('changes, randomizes and burns the callsign', async ({ page, context }) => {
	const first = await ready(page);
	await page.getByRole('button', { name: 'Edit' }).click();
	await page.getByLabel('New callsign').fill('Night Owl 7');
	await page.getByRole('button', { name: 'Save' }).click();
	await expect(callsignOf(page)).toHaveText('Night Owl 7');
	await page.getByRole('button', { name: 'Randomize' }).click();
	await expect(callsignOf(page)).not.toHaveText('Night Owl 7');
	const second = (await callsignOf(page).textContent())?.trim() ?? '';
	const before = (await context.cookies()).find((cookie) => cookie.name === 'hk_session')?.value;
	await page.getByRole('button', { name: 'Burn identity' }).click();
	await expect(page.getByRole('group', { name: 'Burn identity' })).toBeVisible();
	await page.getByRole('button', { name: 'Burn it' }).click();
	// A new guest, with a callsign of its own.
	await expect
		.poll(async () => {
			const now = (await callsignOf(page).textContent())?.trim() ?? '';
			return /^[A-Z][a-z]+ [A-Z][a-z]+ \d{2}$/.test(now) && now !== second && now !== first;
		})
		.toBe(true);
	const after = (await context.cookies()).find((cookie) => cookie.name === 'hk_session')?.value;
	expect(after).toBeTruthy();
	expect(after).not.toBe(before);
});

test('serves an invite’s page unindexed, previewing nothing of the room', async ({
	page,
	request
}) => {
	await ready(page);
	await page.getByRole('button', { name: /Start Group Call/ }).click();
	await expect(page).toHaveURL(/\/r\//);
	const name = (await page.getByRole('heading', { level: 1 }).textContent()) ?? '';
	const path = new URL(page.url()).pathname;
	const response = await request.get(path);
	expect(response.status()).toBe(200);
	expect(response.headers()['x-robots-tag']).toBe('noindex, nofollow');
	const html = await response.text();
	expect(html).toContain('<meta name="robots" content="noindex, nofollow" />');
	expect(html).toContain('<meta property="og:title" content="HollerKey" />');
	expect(html).not.toContain(name);
	// The console is a page like any other.
	expect((await request.get('/')).headers()['x-robots-tag']).toBeUndefined();
	// A link to no open room says so, with a way back.
	await page.goto('/r/AAAAAAAAAAAAAAAA');
	await expect(page.getByRole('alert')).toContainText('That room is not open');
	await expect(page.getByRole('link', { name: 'Back to the console' })).toBeVisible();
});
