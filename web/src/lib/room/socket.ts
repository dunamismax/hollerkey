// A page's room socket (P3.1): `/ws` on the page's own origin, opened with a
// `hello`, then every room message both ways (docs/protocol.md, The socket).
// The room page (P3.2) adds coming back after a drop; for now a closed socket
// is reported and the page offers to reconnect.
import type * as p from '../protocol-v1.ts';

export type SocketHandlers = {
	message(message: p.ServerMessage): void;
	// The socket closed: by the server (with its close code) or the network.
	closed(code: number): void;
};

/** Where the room socket is for a page at `location`. */
export function socketUrl(location: Pick<Location, 'protocol' | 'host'>): string {
	return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
}

export class RoomSocket {
	readonly #socket: WebSocket;
	#welcome: p.WelcomeMessage | null = null;
	#closed = false;

	private constructor(socket: WebSocket) {
		this.#socket = socket;
	}

	/**
	 * Open the socket and say hello; resolves with the guest the server took
	 * it to be. Every later message goes to `handlers`.
	 */
	static open(url: string, handlers: SocketHandlers): Promise<RoomSocket> {
		return new Promise((resolve, reject) => {
			const socket = new WebSocket(url);
			const room = new RoomSocket(socket);
			let settled = false;
			// Listeners in the same tick the socket is made (AGENTS.md, Testing pitfalls).
			socket.addEventListener('open', () => {
				socket.send(JSON.stringify({ type: 'hello', protocol: 1 } satisfies p.HelloMessage));
			});
			socket.addEventListener('message', (event) => {
				let message: p.ServerMessage;
				try {
					message = JSON.parse(String(event.data)) as p.ServerMessage;
				} catch {
					return;
				}
				if (!settled) {
					if (message.type === 'welcome') {
						settled = true;
						room.#welcome = message;
						resolve(room);
						return;
					}
					if (message.type === 'error') {
						settled = true;
						reject(new Error(message.message));
						return;
					}
				}
				handlers.message(message);
			});
			socket.addEventListener('close', (event) => {
				room.#closed = true;
				if (!settled) {
					settled = true;
					reject(new Error('The connection to the server closed.'));
					return;
				}
				handlers.closed(event.code);
			});
		});
	}

	get welcome(): p.WelcomeMessage {
		if (!this.#welcome) throw new Error('no welcome yet');
		return this.#welcome;
	}

	get closed(): boolean {
		return this.#closed;
	}

	send(message: p.ClientMessage): void {
		if (this.#closed || this.#socket.readyState !== WebSocket.OPEN) return;
		this.#socket.send(JSON.stringify(message));
	}

	close(): void {
		this.#closed = true;
		this.#socket.close(1000);
	}
}
