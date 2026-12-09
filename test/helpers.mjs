/** A socket that records everything written and settles `closed` once the writer is closed. */
export function fakeSocket() {
	const written = [];
	const chunkSizes = [];
	let settle;
	const closed = new Promise((resolve) => {
		settle = resolve;
	});
	const socket = {
		writable: new WritableStream({
			write(chunk) {
				written.push(...chunk);
				chunkSizes.push(chunk.length);
			},
			close() {
				settle();
			},
		}),
		closed,
		async close() {},
	};
	return { socket, written, chunkSizes };
}

/** A printer binding that records the connections and requests it was asked to make. */
export function fakeNet({ respond } = {}) {
	const connections = [];
	const requests = [];
	return {
		connections,
		requests,
		net: {
			async connect(address) {
				const { socket, written, chunkSizes } = fakeSocket();
				connections.push({ address, written, chunkSizes });
				return socket;
			},
			async fetch(url, init) {
				requests.push({ url, init });
				return respond ? respond(url, init) : new Response(ippResponse());
			},
		},
	};
}

/** Durable Object state backed by a Map; `ready` settles once the constructor's startup work is done. */
export function fakeState(initial = []) {
	const store = new Map([['jobs', initial]]);
	const state = {
		store,
		ready: null,
		storage: {
			async get(key) {
				return store.get(key);
			},
			async put(key, value) {
				store.set(key, value);
			},
		},
		blockConcurrencyWhile(fn) {
			state.ready = fn();
			return state.ready;
		},
	};
	return state;
}

/** Walks the attribute groups of an IPP request and returns its fields plus the trailing document. */
export function parseRequest(bytes) {
	const fields = [];
	let offset = 8;
	while (offset < bytes.length) {
		const tag = bytes[offset++];
		if (tag === 0x01 || tag === 0x02) continue;
		if (tag === 0x03) break;
		const nameLength = bytes[offset++];
		const name = new TextDecoder().decode(bytes.subarray(offset, offset + nameLength));
		offset += nameLength;
		const valueLength = (bytes[offset] << 8) | bytes[offset + 1];
		offset += 2;
		fields.push({ tag, name, value: bytes.subarray(offset, offset + valueLength) });
		offset += valueLength;
	}
	return { fields, document: bytes.subarray(offset) };
}

/** The header of an IPP response carrying the given status code. */
export const ippResponse = (code = 0) => new Uint8Array([0x02, 0x00, code >> 8, code & 0xff, 0, 0, 0, 1]);

export const text = (value) => new TextEncoder().encode(value);
