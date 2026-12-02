import { defineConfig, type Plugin } from 'vitest/config';
import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import { thirdPartyNotices } from './scripts/third-party.js';

// In development the Node server (`PORT=8000 node server/index.ts` after a
// build) on another port owns /api and /ws, and the voice service owns /voice.
// In development and preview, Vite forwards all three so the client stays
// same-origin.
const backend = process.env.HOLLERKEY_BACKEND ?? 'http://127.0.0.1:8000';
const proxy = {
	'/api': { target: backend, changeOrigin: true },
	'/ws': { target: backend, ws: true, changeOrigin: true },
	// The voice service checks the page's own origin, so the Origin header stays.
	'/voice': { target: process.env.HOLLERKEY_VOICE_BACKEND ?? 'http://127.0.0.1:4325', ws: true }
};

// SvelteKit's route announcer hides itself with an inline style attribute,
// which the site's CSP (`style-src 'self'`) blocks. Drop the attribute; the
// `#svelte-announcer` rule in app.css hides it instead. Fails loudly if a
// SvelteKit upgrade changes the markup, so the CSP is never silently broken.
function announcerWithoutInlineStyle(): Plugin {
	return {
		name: 'hollerkey:announcer-without-inline-style',
		enforce: 'pre',
		transform(code, id) {
			if (!id.split('?')[0].endsWith('@sveltejs/kit/src/runtime/components/root.svelte')) return;
			const pattern = /(id="svelte-announcer"[^>]*?)\s+style="[^"]*"/;
			if (!pattern.test(code)) {
				throw new Error('SvelteKit root.svelte changed: re-check the announcer for inline styles.');
			}
			return code.replace(pattern, '$1');
		}
	};
}

export default defineConfig({
	plugins: [
		tailwindcss(),
		announcerWithoutInlineStyle(),
		// The notices of every package the pages bundle, at /third-party-notices.txt (P7.2).
		thirdPartyNotices(),
		sveltekit({
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			// The Node build: server/index.ts mounts its handler.js beside the /ws socket.
			adapter: adapter(),
			// The site's whole policy. SvelteKit adds the hash of the inline script
			// that starts the app, and src/hooks.server.ts adds the page's own
			// WebSocket origin to connect-src. Caddy never sets a policy on pages
			// or assets (AGENTS.md, "Caddy CSP trap").
			csp: {
				mode: 'hash',
				directives: {
					'default-src': ['self'],
					'img-src': ['self', 'data:'],
					'style-src': ['self'],
					// WebAssembly for RNNoise noise suppression (D-9), and nothing else.
					'script-src': ['self', 'wasm-unsafe-eval'],
					'connect-src': ['self'],
					'object-src': ['none'],
					'frame-ancestors': ['none'],
					'base-uri': ['self'],
					'form-action': ['self']
				}
			}
		})
	],
	build: {
		// The CSP allows data: images but not data: scripts, so the noise
		// suppression worklet and its WebAssembly are always their own hashed
		// files; so is every SVG of the art, which then caches as immutable.
		assetsInlineLimit: (file) => (/\.(js|wasm|svg)$/.test(file) ? false : undefined)
	},
	server: { proxy },
	preview: { proxy },
	test: {
		expect: { requireAssertions: true },
		projects: [
			{
				extends: './vite.config.ts',
				test: {
					name: 'unit',
					environment: 'node',
					include: [
						'src/**/*.{test,spec}.{js,ts}',
						'server/**/*.{test,spec}.ts',
						'scripts/**/*.spec.ts'
					],
					exclude: ['src/**/*.db.spec.ts']
				}
			},
			{
				// Tests against HOLLERKEY_TEST_DATABASE_URL (src/lib/server/db/testing.ts).
				// Each file resets its database, so each worker has a database of its own,
				// cloned from one migrated template per run. A few workers: a file's
				// pools hold several connections each, and PostgreSQL allows 100.
				extends: './vite.config.ts',
				test: {
					name: 'db',
					environment: 'node',
					include: ['src/**/*.db.spec.ts'],
					globalSetup: ['src/lib/server/db/vitest-global.ts'],
					setupFiles: ['src/lib/server/db/vitest-worker.ts'],
					maxWorkers: 4,
					// After the unit files.
					sequence: { groupOrder: 1 },
					// Real databases made and dropped: a few seconds each on a busy machine.
					testTimeout: 30_000
				}
			}
		]
	}
});
