// Start the HollerKey web server: `node build/start.js` (`pnpm start`) after
// `pnpm build`, which bundles this file there, or `node server/index.ts`.
//
// Environment:
//   PORT, HOST              where to listen (3000 and 127.0.0.1 by default)
//   HOLLERKEY_BUILD_DIR     the adapter-node build (the bundle's own directory,
//                           or web/build from the source)
//   HOLLERKEY_CANDIDATE=1   run as a release candidate (deploy/update.sh): it
//                           connects to the database and checks that this
//                           release can read it, but never changes a row, and
//                           leaves /api/* and /ws unanswered, so it can start
//                           beside the live server on the same database.
//                           /healthz reports `database` and `schema`.
//   HOLLERKEY_APPLE_APP_IDS the iPhone and iPad app's ids, comma-separated
//                           (`<team>.com.hollerkey.app`): with them the site
//                           association file is served and invite links open
//                           the app.
//   The secret, the database and the allowed origins are read as
//   src/lib/server/api/runtime.ts says (HOLLERKEY_SECRET_FILE, DATABASE_URL,
//   HOLLERKEY_ALLOWED_ORIGINS).
//   HOLLERKEY_ADMIN_SOCKET  a Unix socket for the owner's counts (P6.2,
//                           server/admin.ts), read by `node build/counts.js`.
//                           The live unit names one in its RuntimeDirectory; a
//                           candidate never opens it.
//   SHUTDOWN_TIMEOUT        seconds a SIGTERM waits for open requests (10)
//   ORIGIN, PROTOCOL_HEADER, HOST_HEADER, ADDRESS_HEADER, XFF_DEPTH and
//   BODY_SIZE_LIMIT are read by SvelteKit's handler, as documented for adapter-node.
//
// /healthz reports the release's commit from REVISION beside build/ (written by
// deploy/update.sh), or null when there is none.

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { countErrors } from '../src/lib/server/api/counts.ts';
import { createRuntime } from '../src/lib/server/api/runtime.ts';
import { createAdmin, listenAdmin } from './admin.ts';
import { appIdsFrom, createApp, type Handler } from './app.ts';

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
const candidate = process.env.HOLLERKEY_CANDIDATE === '1';
// The owner's counts include the errors this server logs (P6.2).
if (!candidate) countErrors();
const runtime = createRuntime(process.env, { candidate });
// Finish what a crash left half-done before taking a request. A candidate never
// does: the live server owns the database's rows.
if (!candidate) await runtime.start();
const voiceFiles = resolve(build, 'client', 'voice-files.json');
const app = createApp({
	handler,
	revision: readRevision(resolve(build, '..', 'REVISION')),
	checks: candidate ? runtime.candidateChecks : runtime.checks,
	shutdownTimeoutMs: Number(process.env.SHUTDOWN_TIMEOUT ?? 10) * 1000,
	api: candidate ? null : runtime.api,
	sockets: candidate ? null : runtime.sockets,
	origin: process.env.ORIGIN ? new URL(process.env.ORIGIN) : null,
	voiceFiles: existsSync(voiceFiles) ? readFileSync(voiceFiles, 'utf8') : null,
	appIds: appIdsFrom(process.env.HOLLERKEY_APPLE_APP_IDS)
});

app.server.listen(port, host, () => {
	const serving = candidate ? ', as a release candidate (no API, no rooms)' : '';
	console.log(`HollerKey listening on http://${host}:${port}${serving}`);
	if (!candidate && runtime.ephemeralSecret) {
		console.log('No HOLLERKEY_SECRET_FILE: sessions last until this server stops');
	}
});

// The owner's counts are read here, and only here (P6.2).
const adminSocket = process.env.HOLLERKEY_ADMIN_SOCKET;
const admin = !candidate && adminSocket ? createAdmin(() => runtime.counts()) : null;
if (admin && adminSocket) {
	await listenAdmin(admin, adminSocket);
	console.log(`The owner's counts listen on ${adminSocket}`);
}

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
	process.once(signal, () => {
		console.log(`${signal}: finishing open requests`);
		admin?.close();
		app
			.close()
			.then(() => runtime.close())
			.then(
				() => process.exit(0),
				(error: unknown) => {
					console.error(error);
					process.exit(1);
				}
			);
	});
}
