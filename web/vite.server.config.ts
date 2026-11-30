import { defineConfig } from 'vite';

// Bundles the custom server (server/index.ts) with its dependencies into
// build/start.js, beside the adapter-node output, so a release needs no
// node_modules: `node build/start.js` serves. The migrator joins it as
// build/migrate.js with the database (P0.2).
export default defineConfig({
	build: {
		ssr: true,
		outDir: 'build',
		emptyOutDir: false,
		target: 'node26',
		minify: false,
		rollupOptions: {
			input: {
				start: 'server/index.ts'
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
