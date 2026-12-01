// The site with its voice, as the live host runs it (P3.2): the built Node
// server, the built voice service (`build/voice/voice.js`) and, in front of
// both, a proxy that does what Caddy does on hollerkey.com: `/voice` to the
// voice service, everything else to the Node server, one origin for the page.
// The room page's voice is tested through it (e2e/voice.e2e.ts).
//
// The voice service listens for media on loopback and on this machine's first
// LAN address: Firefox's ICE fails against a loopback-only media server.

import { createServer, request as httpRequest, type Server } from 'node:http';
import { connect } from 'node:net';
import { networkInterfaces } from 'node:os';
import { resolve } from 'node:path';
import { Child, TEST_SECRET } from './server.ts';

const WEB = resolve(import.meta.dirname, '..');

const lan = Object.values(networkInterfaces())
	.flat()
	.find((address) => address?.family === 'IPv4' && !address.internal)?.address;

/** Ports 8970 and up: the proxy, the Node server and the voice service, three a worker. */
export const voicePorts = (parallelIndex: number) => {
	const base = 8970 + parallelIndex * 3;
	return { proxy: base, web: base + 1, voice: base + 2 };
};

/** What the app's voice cross-play changes (ios/voice-crossplay.sh, P5.6a). */
export interface VoiceSiteOptions {
	/** The three ports, in place of a Playwright worker's. */
	ports?: ReturnType<typeof voicePorts>;
	/**
	 * Run the voice service from the source with the listener at the SFU that holds
	 * no key (voice/check/tap-server.ts), which answers what it kept on this port.
	 */
	tapPort?: number;
	/** More of the voice service's environment, such as an announced address. */
	voiceEnv?: Record<string, string>;
}

export class VoiceSite {
	/** The page's origin: the proxy. */
	readonly url: string;
	readonly web: Child;
	readonly voice: Child;
	readonly #ports: ReturnType<typeof voicePorts>;
	#proxy: Server | null = null;

	constructor(parallelIndex: number, options: VoiceSiteOptions = {}) {
		this.#ports = options.ports ?? voicePorts(parallelIndex);
		this.url = `http://127.0.0.1:${this.#ports.proxy}`;
		this.voice = new Child(
			'the voice service',
			`http://127.0.0.1:${this.#ports.voice}/healthz`,
			process.execPath,
			options.tapPort === undefined ? ['build/voice/voice.js'] : ['voice/check/tap-server.ts'],
			WEB,
			{
				...process.env,
				HOST: '127.0.0.1',
				PORT: String(this.#ports.voice),
				HOLLERKEY_SECRET: TEST_SECRET,
				VOICE_ORIGINS: this.url,
				VOICE_MEDIA_PORT: '0',
				VOICE_WORKERS: '1',
				VOICE_LISTEN_IPS: ['127.0.0.1', ...(lan ? [lan] : [])].join(','),
				...(options.tapPort === undefined ? {} : { TAP_PORT: String(options.tapPort) }),
				...options.voiceEnv
			}
		);
		this.web = new Child(
			'the Node server',
			`http://127.0.0.1:${this.#ports.web}/healthz`,
			process.execPath,
			['build/start.js'],
			WEB,
			{
				...process.env,
				HOST: '127.0.0.1',
				PORT: String(this.#ports.web),
				ORIGIN: this.url,
				HOLLERKEY_SECRET: TEST_SECRET,
				HOLLERKEY_VOICE_URL: `http://127.0.0.1:${this.#ports.voice}`,
				DATABASE_URL: '',
				HOLLERKEY_CANDIDATE: ''
			}
		);
	}

	async start(): Promise<void> {
		await this.voice.start();
		await this.web.start();
		this.#proxy = proxy(this.#ports);
		await new Promise<void>((done) => this.#proxy!.listen(this.#ports.proxy, '127.0.0.1', done));
	}

	async stop(): Promise<void> {
		if (this.#proxy) {
			this.#proxy.closeAllConnections();
			await new Promise((done) => this.#proxy!.close(done));
			this.#proxy = null;
		}
		await this.web.stop();
		await this.voice.stop();
	}
}

// Caddy's part: one origin, `/voice` to the voice service. Headers pass as
// they are, Host and Origin included, as Caddy's `reverse_proxy` passes them.
function proxy(ports: ReturnType<typeof voicePorts>): Server {
	const target = (url: string | undefined) =>
		(url ?? '/').startsWith('/voice') && !(url ?? '').startsWith('/voice-files')
			? ports.voice
			: ports.web;
	const server = createServer((request, response) => {
		const upstream = httpRequest(
			{
				host: '127.0.0.1',
				port: target(request.url),
				method: request.method,
				path: request.url,
				headers: { ...request.headers, 'x-forwarded-for': '127.0.0.1' }
			},
			(answer) => {
				response.writeHead(answer.statusCode ?? 502, answer.headers);
				answer.pipe(response);
			}
		);
		upstream.on('error', () => {
			if (!response.headersSent) response.writeHead(502);
			response.end();
		});
		request.pipe(upstream);
	});
	server.on('upgrade', (request, socket, head) => {
		const upstream = connect(target(request.url), '127.0.0.1', () => {
			const lines = [`${request.method} ${request.url} HTTP/1.1`];
			for (let i = 0; i < request.rawHeaders.length; i += 2) {
				lines.push(`${request.rawHeaders[i]}: ${request.rawHeaders[i + 1]}`);
			}
			upstream.write(`${lines.join('\r\n')}\r\n\r\n`);
			if (head.length > 0) upstream.write(head);
			upstream.pipe(socket);
			socket.pipe(upstream);
		});
		const close = () => {
			upstream.destroy();
			socket.destroy();
		};
		upstream.on('error', close);
		socket.on('error', close);
		upstream.on('close', close);
		socket.on('close', close);
	});
	return server;
}
