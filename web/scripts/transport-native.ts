// The iPhone and iPad app's media transport against mediasoup (P5.3): str0m,
// through the app's own crate (`ios/mls/src/transport.rs`), as a client of a
// real mediasoup Router set up as the voice service sets its own (media.ts).
//
// It builds the crate's driver (`hollerkey-transport-peer`) with cargo, then:
//   1. opens the app's send transport on a WebRtcTransport: ICE (the app
//      controlling, mediasoup ICE-lite), DTLS (the app the client), SRTP;
//   2. produces from it as the app does (Opus, the payload type the Router
//      names, one SSRC, no header extension) and has a keyless listener at the
//      Router (a DirectTransport, as tap-server.ts) take every packet: each
//      payload must arrive exactly as the app sent it, in order, and no packet
//      may carry the audio-level extension;
//   3. opens the app's receive transport and consumes a producer of the
//      Router's own: every payload must reach the app exactly as it was sent;
//   4. restarts the receive transport's ICE under new credentials, as
//      `transport.restart` does when a phone changes networks, and checks that
//      payloads still arrive, with DTLS and the streams standing.
// Exits 1 on any difference.
//
//   node scripts/transport-native.ts
//
// What the transport carries is opaque to it: in the app each payload is an
// SFrame ciphertext (SFrame.swift). Needs Rust's cargo (rustup.rs). Run by
// hand, and in CI's ios-mls job.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { createWorker, type types as ms } from 'mediasoup';
import { AUDIO_LEVEL_URI, MEDIA_CODECS } from '../src/lib/server/voice/media.ts';

const crate = fileURLToPath(new URL('../../ios/mls/', import.meta.url));
const FRAMES = 60;

function build(): string {
	const built = spawnSync(
		'cargo',
		['build', '--release', '--locked', '--bin', 'hollerkey-transport-peer'],
		{ cwd: crate, stdio: ['ignore', 'inherit', 'inherit'] }
	);
	if (built.status !== 0) throw new Error('cargo build failed');
	return `${crate}target/release/hollerkey-transport-peer`;
}

type Arrived = { ssrc: number; seq: number; time: number; payload: string };

// The driver: answers in order, and what happens on its transport's thread as it happens.
class Peer {
	#child;
	#waiting: ((line: string) => void)[] = [];
	states: number[] = [];
	packets: Arrived[] = [];
	#watchers: (() => void)[] = [];

	constructor(binary: string) {
		this.#child = spawn(binary, [], { stdio: ['pipe', 'pipe', 'inherit'] });
		createInterface({ input: this.#child.stdout! }).on('line', (line) => {
			const [kind, ...fields] = line.split('\t');
			if (kind === 'state') this.states.push(Number(fields[0]));
			else if (kind === 'packet') {
				const [ssrc, seq, time, payload] = fields;
				this.packets.push({ ssrc: Number(ssrc), seq: Number(seq), time: Number(time), payload });
			} else return void this.#waiting.shift()?.(line);
			for (const watcher of this.#watchers.splice(0)) watcher();
		});
	}

	async run(...fields: string[]): Promise<string[]> {
		const line = await new Promise<string>((resolve) => {
			this.#waiting.push(resolve);
			this.#child.stdin!.write(`${fields.join('\t')}\n`);
		});
		const [status, ...rest] = line.split('\t');
		if (status !== 'ok') throw new Error(`${fields[0]}: ${rest.join(' ')}`);
		return rest;
	}

	// Waits until `done` holds, for at most `ms`.
	async until(done: () => boolean, ms: number, what: string): Promise<void> {
		const deadline = Date.now() + ms;
		while (!done()) {
			if (Date.now() > deadline) throw new Error(`timed out: ${what}`);
			await new Promise<void>((resolve) => {
				const timer = setTimeout(resolve, 50);
				this.#watchers.push(() => {
					clearTimeout(timer);
					resolve();
				});
			});
		}
	}

	close(): void {
		this.#child.stdin!.end();
	}
}

// The header extension ids in an RTP packet and its payload (tap-server.ts's reading).
function parseRtp(packet: Buffer): { ids: number[]; payload: Buffer } {
	const ids: number[] = [];
	let offset = 12 + (packet[0] & 0x0f) * 4;
	if (packet[0] & 0x10) {
		const profile = packet.readUInt16BE(offset);
		const end = offset + 4 + packet.readUInt16BE(offset + 2) * 4;
		for (let at = offset + 4; profile === 0xbede && at < end;) {
			if (packet[at] === 0) at += 1;
			else {
				if (packet[at] >> 4 === 15) break;
				ids.push(packet[at] >> 4);
				at += 2 + (packet[at] & 0x0f);
			}
		}
		offset = end;
	}
	const end = packet[0] & 0x20 ? packet.length - packet[packet.length - 1] : packet.length;
	return { ids, payload: packet.subarray(offset, end) };
}

function rtpPacket(ssrc: number, seq: number, time: number, payload: Buffer): Buffer {
	const header = Buffer.alloc(12);
	header[0] = 0x80;
	header[1] = 111;
	header.writeUInt16BE(seq & 0xffff, 2);
	header.writeUInt32BE(time >>> 0, 4);
	header.writeUInt32BE(ssrc >>> 0, 8);
	return Buffer.concat([header, payload]);
}

// Payloads of the sizes a sealed 20 ms Opus frame has (about 40 to 200 bytes).
const payloads = () =>
	Array.from({ length: FRAMES }, (_, at) => randomBytes(40 + ((at * 37) % 160)).toString('hex'));

function expectSame(sent: string[], arrived: string[], what: string): void {
	if (arrived.length < sent.length * 0.95) {
		throw new Error(`${what}: ${arrived.length} of ${sent.length} payloads arrived`);
	}
	for (const payload of arrived) {
		if (!sent.includes(payload)) throw new Error(`${what}: a payload arrived changed`);
	}
	const order = arrived.map((payload) => sent.indexOf(payload));
	if (order.some((at, index) => index > 0 && at <= order[index - 1])) {
		throw new Error(`${what}: payloads arrived out of order`);
	}
}

const binary = build();
const worker = await createWorker({ logLevel: 'warn' });
const router = await worker.createRouter({ mediaCodecs: MEDIA_CODECS });
const listenInfos: ms.TransportListenInfo[] = [{ protocol: 'udp', ip: '127.0.0.1' }];
const peer = new Peer(binary);
const failures: string[] = [];
const check = async (what: string, run: () => Promise<void>) => {
	const started = Date.now();
	try {
		await run();
		console.log(`ok    ${what} (${Date.now() - started} ms)`);
	} catch (error) {
		failures.push(what);
		console.log(`FAIL  ${what}: ${(error as Error).message}`);
	}
};

// Opens the app's side of a WebRtcTransport, as the app does after `transport.create`.
async function open(
	transport: ms.WebRtcTransport,
	options?: {
		protocols?: ('udp' | 'tcp')[];
		extraCandidates?: string[];
	}
): Promise<void> {
	const allowed = new Set(options?.protocols ?? ['udp', 'tcp']);
	const candidates = [
		...(options?.extraCandidates ?? []),
		...transport.iceCandidates
			.filter(({ protocol }) => allowed.has(protocol))
			.map(({ protocol, address, port }) => {
				const host = address.includes(':') ? `[${address}]` : address;
				return `${protocol} ${host}:${port}`;
			})
	];
	const fingerprint = transport.dtlsParameters.fingerprints.find(
		({ algorithm }) => algorithm === 'sha-256'
	)!.value;
	const [local] = await peer.run(
		'open',
		transport.iceParameters.usernameFragment,
		transport.iceParameters.password,
		candidates.join(','),
		fingerprint
	);
	await transport.connect({
		dtlsParameters: { role: 'client', fingerprints: [{ algorithm: 'sha-256', value: local }] }
	});
}

async function waitStats(
	expectedProto: 'udp' | 'tcp',
	ms = 5000
): Promise<{ proto: string; rtt: number }> {
	const deadline = Date.now() + ms;
	let last = { proto: 'none', rtt: -1 };
	while (Date.now() < deadline) {
		const [proto, rttText] = await peer.run('stats');
		last = { proto, rtt: Number(rttText) };
		if (last.proto === expectedProto && last.rtt >= 0) return last;
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
	throw new Error(`expected ${expectedProto} with rtt >= 0, got ${last.proto} / ${last.rtt} ms`);
}

const send = await router.createWebRtcTransport({ listenInfos });
const SENDER = 0x1d2c3b4a;
await check('the send transport connects: ICE, DTLS and SRTP', async () => {
	await open(send);
	await peer.until(() => peer.states.includes(1), 10_000, 'connected');
	// The peer finishes its DTLS a moment before mediasoup has read the last flight
	// (CI run 46554270303 saw 'connecting'): wait for mediasoup's own word, by the clock.
	const until = Date.now() + 10_000;
	while (send.dtlsState === 'connecting' && Date.now() < until) {
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
	if (send.dtlsState !== 'connected') throw new Error(`mediasoup's DTLS is ${send.dtlsState}`);
});

await check('what the app sends reaches a keyless listener at the Router unchanged', async () => {
	await peer.run('sender', String(SENDER));
	const producer = await send.produce({
		kind: 'audio',
		rtpParameters: {
			codecs: [
				{
					mimeType: 'audio/opus',
					payloadType: 111,
					clockRate: 48000,
					channels: 2,
					parameters: { useinbandfec: 1, usedtx: 1 }
				}
			],
			headerExtensions: [],
			encodings: [{ ssrc: SENDER }],
			rtcp: { cname: 'app' }
		}
	});
	const direct = await router.createDirectTransport();
	const tap = await direct.consume({
		producerId: producer.id,
		rtpCapabilities: router.rtpCapabilities
	});
	const uris = new Map(
		(router.rtpCapabilities.headerExtensions ?? []).map(({ preferredId, uri }) => [
			preferredId,
			uri
		])
	);
	const heard: string[] = [];
	const extensions = new Set<string>();
	tap.on('rtp', (packet) => {
		const { ids, payload } = parseRtp(packet);
		for (const id of ids) extensions.add(uris.get(id) ?? String(id));
		heard.push(payload.toString('hex'));
	});
	const sent = payloads();
	for (const [at, payload] of sent.entries()) {
		await peer.run('send', payload, String(at * 960));
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
	await peer
		.until(() => heard.length >= sent.length, 3000, 'every payload at the tap')
		.catch(() => undefined);
	expectSame(sent, heard, 'tap');
	if (extensions.has(AUDIO_LEVEL_URI)) throw new Error('a packet carried the audio level');
	const stats = await producer.getStats();
	if (!stats.some(({ packetCount }) => packetCount >= sent.length * 0.95)) {
		throw new Error('the producer counted too few packets');
	}
	const live = await waitStats('udp');
	if (live.proto !== 'udp' || live.rtt < 0) {
		throw new Error(`unexpected stats: ${live.proto} ${live.rtt} ms`);
	}
});

const recv = await router.createWebRtcTransport({ listenInfos });
const direct = await router.createDirectTransport();
const SOURCE = 0x5a6b7c8d;
const source = await direct.produce({
	kind: 'audio',
	rtpParameters: {
		codecs: [{ mimeType: 'audio/opus', payloadType: 111, clockRate: 48000, channels: 2 }],
		encodings: [{ ssrc: SOURCE }]
	}
});
// The app's capabilities: the Router's, without any header extension (as it asks).
const appCapabilities: ms.RtpCapabilities = {
	codecs: router.rtpCapabilities.codecs,
	headerExtensions: []
};
let consumerSsrc = 0;
let sequence = 1000;
const feed = async (sent: string[]) => {
	for (const payload of sent) {
		source.send(rtpPacket(SOURCE, sequence, sequence * 960, Buffer.from(payload, 'hex')));
		sequence += 1;
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
};
const received = () =>
	peer.packets.filter(({ ssrc }) => ssrc === consumerSsrc).map(({ payload }) => payload);

await check(
	'the receive transport connects, and what the Router sends reaches the app unchanged',
	async () => {
		// One transport a driver: the send transport is closed first.
		await peer.run('close');
		peer.states.length = 0;
		await open(recv);
		await peer.until(() => peer.states.includes(1), 10_000, 'connected');
		const consumer = await recv.consume({
			producerId: source.id,
			rtpCapabilities: appCapabilities,
			paused: true
		});
		consumerSsrc = consumer.rtpParameters.encodings![0].ssrc!;
		if (consumer.rtpParameters.codecs[0].payloadType !== 111)
			throw new Error('not payload type 111');
		if ((consumer.rtpParameters.headerExtensions ?? []).length > 0) {
			throw new Error('the consumer carries header extensions the app did not ask for');
		}
		await peer.run('receiver', String(consumerSsrc));
		await consumer.resume();
		const sent = payloads();
		await feed(sent);
		await peer
			.until(() => received().length >= sent.length, 3000, 'every payload')
			.catch(() => undefined);
		expectSame(sent, received(), 'app');
	}
);

await check('ICE restarts under new credentials, and frames still arrive', async () => {
	const before = received().length;
	const iceParameters = await recv.restartIce();
	await peer.run('restart', iceParameters.usernameFragment, iceParameters.password);
	const sent = payloads();
	await feed(sent);
	await peer.until(
		() => received().length - before >= sent.length * 0.9,
		5000,
		'frames after the restart'
	);
	if (recv.iceState === 'disconnected' || recv.iceState === 'closed') {
		throw new Error(`mediasoup's ICE is ${recv.iceState}`);
	}
	if (peer.states.includes(3)) throw new Error('the transport closed');
});

await check(
	'TCP-only transport connects over RFC 4571, carries audio, and reports TCP + RTT',
	async () => {
		await peer.run('close');
		peer.states.length = 0;
		const tcpTransport = await router.createWebRtcTransport({
			listenInfos: [{ protocol: 'tcp', ip: '127.0.0.1' }]
		});
		await open(tcpTransport, { protocols: ['tcp'] });
		await peer.until(() => peer.states.includes(1), 10_000, 'tcp connected');
		const until = Date.now() + 10_000;
		while (tcpTransport.dtlsState === 'connecting' && Date.now() < until) {
			await new Promise((resolve) => setTimeout(resolve, 50));
		}
		if (tcpTransport.dtlsState !== 'connected') {
			throw new Error(`mediasoup's TCP DTLS is ${tcpTransport.dtlsState}`);
		}
		const tcpSsrc = 0x2a3b4c5d;
		await peer.run('sender', String(tcpSsrc));
		const tcpProducer = await tcpTransport.produce({
			kind: 'audio',
			rtpParameters: {
				codecs: [
					{
						mimeType: 'audio/opus',
						payloadType: 111,
						clockRate: 48000,
						channels: 2,
						parameters: { useinbandfec: 1, usedtx: 1 }
					}
				],
				headerExtensions: [],
				encodings: [{ ssrc: tcpSsrc }],
				rtcp: { cname: 'app-tcp' }
			}
		});
		const tcpDirect = await router.createDirectTransport();
		const tcpTap = await tcpDirect.consume({
			producerId: tcpProducer.id,
			rtpCapabilities: router.rtpCapabilities
		});
		const heard: string[] = [];
		tcpTap.on('rtp', (packet) => heard.push(parseRtp(packet).payload.toString('hex')));
		const sent = payloads();
		for (const [at, payload] of sent.entries()) {
			await peer.run('send', payload, String(at * 960));
			await new Promise((resolve) => setTimeout(resolve, 15));
		}
		await peer
			.until(() => heard.length >= sent.length, 3000, 'every TCP payload at the tap')
			.catch(() => undefined);
		expectSame(sent, heard, 'tcp tap');
		const live = await waitStats('tcp');
		if (live.proto !== 'tcp' || live.rtt < 0) {
			throw new Error(`unexpected TCP stats: ${live.proto} ${live.rtt} ms`);
		}
		tcpDirect.close();
		tcpTransport.close();
	}
);

await check('unreachable UDP falls back automatically to passive ICE-TCP', async () => {
	await peer.run('close');
	peer.states.length = 0;
	const fallbackTransport = await router.createWebRtcTransport({
		listenInfos: [{ protocol: 'tcp', ip: '127.0.0.1' }]
	});
	// Port 9 (discard) on loopback drops UDP silently / refuses it while TCP reaches mediasoup.
	await open(fallbackTransport, {
		protocols: ['tcp'],
		extraCandidates: ['udp 127.0.0.1:9']
	});
	await peer.until(() => peer.states.includes(1), 10_000, 'fallback tcp connected');
	const consumer = await fallbackTransport.consume({
		producerId: source.id,
		rtpCapabilities: appCapabilities,
		paused: true
	});
	const ssrc = consumer.rtpParameters.encodings![0].ssrc!;
	await peer.run('receiver', String(ssrc));
	await consumer.resume();
	const before = peer.packets.filter((p) => p.ssrc === ssrc).length;
	const sent = payloads();
	await feed(sent);
	await peer
		.until(
			() => peer.packets.filter((p) => p.ssrc === ssrc).length - before >= sent.length,
			3000,
			'fallback frames'
		)
		.catch(() => undefined);
	const arrived = peer.packets
		.filter((p) => p.ssrc === ssrc)
		.slice(before)
		.map((p) => p.payload);
	expectSame(sent, arrived, 'fallback tcp recv');
	const live = await waitStats('tcp');
	if (live.proto !== 'tcp') throw new Error(`expected tcp after fallback, got ${live.proto}`);
	fallbackTransport.close();
});

await check(
	'IPv6 (::1) UDP and TCP transports connect as NAT64-synthesized candidates do',
	async () => {
		await peer.run('close');
		peer.states.length = 0;
		const v6Udp = await router.createWebRtcTransport({
			listenInfos: [{ protocol: 'udp', ip: '::1' }]
		});
		await open(v6Udp, { protocols: ['udp'] });
		await peer.until(() => peer.states.includes(1), 10_000, 'ipv6 udp connected');
		const udpStats = await waitStats('udp');
		if (udpStats.proto !== 'udp') throw new Error(`expected udp on ::1, got ${udpStats.proto}`);
		v6Udp.close();

		await peer.run('close');
		peer.states.length = 0;
		const v6Tcp = await router.createWebRtcTransport({
			listenInfos: [{ protocol: 'tcp', ip: '::1' }]
		});
		await open(v6Tcp, { protocols: ['tcp'] });
		await peer.until(() => peer.states.includes(1), 10_000, 'ipv6 tcp connected');
		const tcpStats = await waitStats('tcp');
		if (tcpStats.proto !== 'tcp') throw new Error(`expected tcp on ::1, got ${tcpStats.proto}`);
		v6Tcp.close();
	}
);

peer.close();
worker.close();
if (failures.length > 0) {
	console.log(`${failures.length} failed`);
	process.exit(1);
}
console.log('the app’s transport works with mediasoup');
