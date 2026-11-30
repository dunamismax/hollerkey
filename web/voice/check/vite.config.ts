import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';

// The voice checks' page (`pnpm voice:check`, P1.1): built as the site's client
// is, with the worker a bundled module of its own, and served with the site's
// Content-Security-Policy, so a check that passes here passes under it.
// Ports 4591 and up: RiverMind Poker's checks use 4391 and up on the same Mac.
export const PORT = 4591;
export const ORIGIN = `http://127.0.0.1:${PORT}`;
// The voice service the room page talks to (playwright.voice-check.config.ts
// starts it), and one the room checks start and restart themselves (P1.5).
export const VOICE_PORT = 4592;
export const VOICE_URL = `ws://127.0.0.1:${VOICE_PORT}/voice`;
export const RESTART_PORT = 4593;
// The test build of the voice service with a keyless listener at its SFU
// (tap-server.ts, P1.6), and the port it tells the check what it heard on.
export const TAP_PORT = 4594;
export const TAP_READ_PORT = 4595;
// A voice service whose media reaches the pages only through a relay that
// loses, delays and cuts packets (relay.ts, P1.6): its signalling port, and
// the one media port it listens on behind the relay.
export const RELAYED_PORT = 4596;
export const RELAYED_MEDIA_PORT = 4597;
// The voice service the PSK check reads the log of (psk.check.ts, P1.6).
export const PSK_PORT = 4598;
// The site secret they run with, from which the checks sign their voice tokens.
export const VOICE_SECRET = 'the HollerKey voice checks’ own secret';

// The site's policy (vite.config.ts and src/hooks.server.ts), with the check
// voice services' origins in connect-src as the site has its own host's.
const csp = [
	"default-src 'self'",
	"img-src 'self' data:",
	"style-src 'self'",
	"script-src 'self' 'wasm-unsafe-eval'",
	`connect-src 'self' ${[VOICE_PORT, RESTART_PORT, TAP_PORT, RELAYED_PORT, PSK_PORT].map((port) => `ws://127.0.0.1:${port}`).join(' ')}`,
	"object-src 'none'",
	"frame-ancestors 'none'",
	"base-uri 'self'",
	"form-action 'self'"
].join('; ');

// A browser run by hand posts what it found (page.ts), and the server prints
// it. It also keeps them, newest last, for `GET /results`: what an app's web
// view can be read back by.
const kept: unknown[] = [];
const results: Plugin = {
	name: 'voice-check:results',
	configurePreviewServer(server) {
		server.middlewares.use('/results', (_request, response) => {
			response.setHeader('content-type', 'application/json');
			response.end(JSON.stringify(kept));
		});
		server.middlewares.use('/result', (request, response) => {
			let body = '';
			request.on('data', (chunk) => {
				if (body.length < 200_000) body += chunk;
			});
			request.on('end', () => {
				if (request.method === 'POST') {
					console.log(`[voice-check] ${body}`);
					try {
						kept.push(JSON.parse(body));
						if (kept.length > 500) kept.shift();
					} catch {
						// Not JSON: printed, not kept.
					}
				}
				response.statusCode = 204;
				response.end();
			});
		});
	}
};

export default defineConfig({
	root: import.meta.dirname,
	plugins: [results],
	logLevel: 'warn',
	build: {
		outDir: path.resolve(import.meta.dirname, '../../node_modules/.cache/voice-check'),
		emptyOutDir: true,
		rollupOptions: {
			input: {
				index: path.resolve(import.meta.dirname, 'index.html'),
				room: path.resolve(import.meta.dirname, 'room.html'),
				denoise: path.resolve(import.meta.dirname, 'denoise.html'),
				delay: path.resolve(import.meta.dirname, 'delay.html')
			}
		},
		minify: false,
		// A worklet module is a file of its own: the CSP blocks a `data:` one.
		assetsInlineLimit: 0,
		target: 'es2022'
	},
	worker: { format: 'es' },
	preview: {
		host: '127.0.0.1',
		port: PORT,
		strictPort: true,
		headers: {
			'content-security-policy': csp,
			'permissions-policy': 'microphone=(self), camera=(), geolocation=()',
			'cache-control': 'no-store'
		}
	}
});
