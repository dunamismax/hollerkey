import { defineConfig } from 'vite';

// Bundles the custom server (server/index.ts), the migrator
// (scripts/db-migrate.ts) and the owner's counts (scripts/counts.ts, P6.2) with
// their dependencies into build/start.js, build/migrate.js and build/counts.js,
// beside the adapter-node output, so a release needs no node_modules:
// `node build/start.js` serves, `node build/migrate.js` applies the release's
// drizzle/, and `node build/counts.js` prints the counts (deploy/update.sh).
export default defineConfig({
	build: {
		ssr: true,
		outDir: 'build',
		emptyOutDir: false,
		target: 'node26',
		minify: false,
		rollupOptions: {
			input: {
				start: 'server/index.ts',
				migrate: 'scripts/db-migrate.ts',
				counts: 'scripts/counts.ts'
			},
			// ws loads these native speed-ups only if they are installed.
			external: ['bufferutil', 'utf-8-validate'],
			output: {
				entryFileNames: '[name].js',
				chunkFileNames: 'server-chunks/[name]-[hash].js',
				format: 'esm'
			}
		}
	},
	ssr: { noExternal: true, target: 'node' }
});
