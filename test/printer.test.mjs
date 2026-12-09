import test from 'node:test';
import assert from 'node:assert/strict';
import { deliver, prepareDocument } from '../src/printer';
import { fakeNet, ippResponse, parseRequest, text } from './helpers.mjs';

const base = { title: 'note.txt', kind: 'passthrough', copies: 1, feed: false, bytes: text('hello') };
const rawEnv = (net) => ({ PRINTER_MODE: 'raw', PRINTER_TARGET: '192.168.1.50:9100', PRINTER_NET: net });
const ippEnv = (net) => ({
	PRINTER_MODE: 'ipp',
	PRINTER_TARGET: '192.168.1.50:631',
	PRINTER_IPP_PATH: '/ipp/print',
	PRINTER_NET: net,
});
const decode = (bytes) => new TextDecoder().decode(bytes);

test('text becomes CRLF and ends with a form feed when asked', () => {
	assert.equal(decode(prepareDocument({ ...base, kind: 'text', bytes: text('a\nb\r\nc') })), 'a\r\nb\r\nc');
	assert.equal(decode(prepareDocument({ ...base, kind: 'text', feed: true, bytes: text('a') })), 'a\f');
});

test('escpos is framed by the reset and cut commands', () => {
	assert.deepEqual([...prepareDocument({ ...base, kind: 'escpos', bytes: text('x') })], [0x1b, 0x40, 0x78]);
	assert.deepEqual([...prepareDocument({ ...base, kind: 'escpos', feed: true, bytes: text('x') })], [
		0x1b, 0x40, 0x78, 0x1d, 0x56, 0x00,
	]);
});

test('passthrough is sent byte for byte', () => {
	assert.deepEqual([...prepareDocument(base)], [...base.bytes]);
	assert.deepEqual([...prepareDocument({ ...base, feed: true })], [...base.bytes, 0x0c]);
});

test('raw repeats the transfer once per copy', async () => {
	const { net, connections } = fakeNet();
	await deliver(rawEnv(net), { ...base, copies: 3 });
	assert.equal(connections.length, 3);
	for (const connection of connections) {
		assert.equal(connection.address, '192.168.1.50:9100');
		assert.deepEqual(connection.written, [...base.bytes]);
	}
});

test('raw writes large documents in chunks', async () => {
	const { net, connections } = fakeNet();
	const bytes = new Uint8Array(200_000).fill(0x41);
	await deliver(rawEnv(net), { ...base, bytes });
	assert.deepEqual(connections[0].chunkSizes, [65_536, 65_536, 65_536, 3_392]);
	assert.equal(connections[0].written.length, bytes.length);
});

test('ipp sends a single request that carries the copy count', async () => {
	const { net, requests } = fakeNet();
	await deliver(ippEnv(net), { ...base, kind: 'text', copies: 2 });
	assert.equal(requests.length, 1);
	assert.equal(requests[0].url, 'http://192.168.1.50:631/ipp/print');
	assert.equal(requests[0].init.headers['content-type'], 'application/ipp');

	const { fields, document } = parseRequest(new Uint8Array(await new Response(requests[0].init.body).arrayBuffer()));
	assert.deepEqual([...fields.at(-1).value], [0, 0, 0, 2]);
	assert.equal(decode(document), 'hello');
});

test('ipp reports what the printer answered', async () => {
	const refused = fakeNet({ respond: () => new Response(ippResponse(0x0404)) });
	await assert.rejects(deliver(ippEnv(refused.net), base), /client-error-not-possible/);

	const broken = fakeNet({ respond: () => new Response('nope', { status: 500 }) });
	await assert.rejects(deliver(ippEnv(broken.net), base), /HTTP 500/);
});
