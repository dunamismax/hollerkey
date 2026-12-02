// What the voice tests of the room page share (P3.2): a person in a browser
// context of their own, with a microphone that is a tone made in the page, and
// the steps a person takes on the Walkie-Talkie screen. e2e/voice.e2e.ts runs
// them against the site on this machine, e2e/voice.live.ts against the live one.
import { expect, type Browser, type BrowserContext, type Page } from '@playwright/test';

// The microphone: a 733 Hz tone made in the page, and RNNoise off, which
// treats a steady tone as noise (its own checks are `pnpm voice:check`'s).
export const MICROPHONE = `(() => {
	try { localStorage.setItem('hollerkey.voice', JSON.stringify({ denoise: false })); } catch {}
	navigator.mediaDevices.getUserMedia = async () => {
		const context = new AudioContext();
		const tone = new OscillatorNode(context, { frequency: 733 });
		const level = new GainNode(context, { gain: 0.25 });
		const out = context.createMediaStreamDestination();
		tone.connect(level).connect(out);
		tone.start();
		await context.resume().catch(() => {});
		return out.stream;
	};
})();`;

// What a page sent, received or printed.
export type Record = { where: string; text: string };

export async function person(
	browser: Browser,
	seen?: Record[]
): Promise<{ context: BrowserContext; page: Page }> {
	const context = await browser.newContext({
		permissions: ['microphone', 'clipboard-read', 'clipboard-write'],
		viewport: { width: 390, height: 844 },
		hasTouch: true
	});
	await context.addInitScript(MICROPHONE);
	// Content-Security-Policy violations, which the tests expect none of.
	await context.addInitScript(() => {
		const found: string[] = [];
		(window as unknown as { __csp: string[] }).__csp = found;
		document.addEventListener('securitypolicyviolation', (event) =>
			found.push(`${event.violatedDirective} ${event.blockedURI}`)
		);
	});
	const page = await context.newPage();
	if (seen) {
		page.on('request', (request) => {
			seen.push({
				where: `request ${request.method()} ${request.url()}`,
				text: `${request.url()}\n${JSON.stringify(request.headers())}\n${request.postData() ?? ''}`
			});
		});
		page.on('websocket', (socket) => {
			seen.push({ where: `socket ${socket.url()}`, text: socket.url() });
			socket.on('framesent', (frame) =>
				seen.push({ where: `sent on ${socket.url()}`, text: String(frame.payload) })
			);
			socket.on('framereceived', (frame) =>
				seen.push({ where: `received on ${socket.url()}`, text: String(frame.payload) })
			);
		});
		page.on('console', (message) => seen.push({ where: 'console', text: message.text() }));
	}
	return { context, page };
}

export async function newChannel(page: Page, origin: string, locked = false): Promise<string> {
	await page.goto(origin);
	if (locked) {
		await page.getByRole('button', { name: 'Room options' }).click();
		await page.getByRole('button', { name: 'Lock with a secret' }).click();
	}
	await page.getByRole('button', { name: /New Walkie-Talkie/ }).click();
	await page.waitForURL(/\/r\/[A-Za-z0-9_-]+/);
	await expect(page.getByTestId('talk-key')).toBeEnabled();
	return page.url();
}

export async function joinVoice(page: Page, passphrase?: string): Promise<void> {
	if (passphrase) {
		await page.getByTestId('passphrase-toggle').click();
		await page.getByTestId('passphrase').fill(passphrase);
	}
	await page.getByTestId('talk-key').click();
	await expect(page.locator('main')).toHaveAttribute('data-phase', 'in', { timeout: 30_000 });
}

export async function safetyCode(page: Page): Promise<string> {
	if ((await page.getByTestId('safety-toggle').getAttribute('aria-expanded')) !== 'true') {
		await page.getByTestId('safety-toggle').click();
	}
	const code = page.getByTestId('safety-code');
	await expect(code).toHaveText(/^\S+ \S+ \S+ \S+$/, { timeout: 30_000 });
	const words = (await code.textContent()) ?? '';
	// Closed again, so the sheet (P3.4) leaves the key and the controls clear.
	await page.getByTestId('safety-close').click();
	return words;
}

// Both pages show the same code, once both are in the same epoch.
export async function sameCode(a: Page, b: Page): Promise<string> {
	let codes: string[] = [];
	await expect
		.poll(
			async () => {
				codes = [await safetyCode(a), await safetyCode(b)];
				return codes[0] === codes[1];
			},
			{ timeout: 30_000 }
		)
		.toBe(true);
	return codes[0];
}

export const memberRow = (page: Page, callsign: string) =>
	page.getByTestId('member').filter({ hasText: callsign });

export async function callsignOf(page: Page): Promise<string> {
	return (
		(await page
			.getByTestId('member')
			.filter({ hasText: 'You' })
			.locator('span.font-semibold')
			.textContent()) ?? ''
	);
}

export const violations = (page: Page) =>
	page.evaluate(() => (window as unknown as { __csp: string[] }).__csp);
