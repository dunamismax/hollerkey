// Start the HollerKey web server: `node build/start.js` (`pnpm start`) after
// `pnpm build`, which bundles this file there, or `node server/index.ts`.
//
// Environment:
//   PORT, HOST              where to listen (3000 and 127.0.0.1 by default)
//   HOLLERKEY_BUILD_DIR     the adapter-node build (the bundle's own directory,
//                           or web/build from the source)
//   SHUTDOWN_TIMEOUT        seconds a SIGTERM waits for open requests (10)
//   ORIGIN, PROTOCOL_HEADER, HOST_HEADER, ADDRESS_HEADER, XFF_DEPTH and
//   BODY_SIZE_LIMIT are read by SvelteKit's handler, as documented for adapter-node.
//
// /healthz reports the release's commit from REVISION beside build/ (written by
// deploy/update.sh), or null when there is none.

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createApp, type Handler } from './app.ts';

// Bundled as build/start.js the handler sits beside this file; run from the source
// (node server/index.ts) it is in ../build.
const here = import.meta.dirname;
const build = resolve(
	process.env.HOLLERKEY_BUILD_DIR ??
		(existsSync(resolve(here, 'handler.js')) ? here : resolve(here, '..', 'build'))
);
const { handler } = (await import(pathToFileURL(resolve(build, 'handler.js')).href)) as {
	handler: Handler;
};

function readRevision(file: string): string | null {
	if (!existsSync(file)) return null;
	const revision = readFileSync(file, 'utf8').split('\n')[0].trim();
	return /^[0-9a-f]{40}$/.test(revision) ? revision : null;
}

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? '127.0.0.1';
const app = createApp({
	handler,
	revision: readRevision(resolve(build, '..', 'REVISION')),
	shutdownTimeoutMs: Number(process.env.SHUTDOWN_TIMEOUT ?? 10) * 1000
});

app.server.listen(port, host, () => {
	console.log(`HollerKey listening on http://${host}:${port}`);
});

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
	process.once(signal, () => {
		console.log(`${signal}: finishing open requests`);
		app.close().then(
			() => process.exit(0),
			(error: unknown) => {
				console.error(error);
				process.exit(1);
			}
		);
	});
}
