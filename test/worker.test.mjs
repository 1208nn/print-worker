import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index';
import { Spooler } from '../src/spooler';
import { fakeNet, fakeState, text } from './helpers.mjs';

const KEY = 'test-key';

async function setup(overrides = {}) {
	const state = fakeState();
	const { net, connections } = fakeNet();
	const env = {
		PRINTER_MODE: 'raw',
		PRINTER_TARGET: '192.168.1.50:9100',
		PRINTER_IPP_PATH: '/ipp/print',
		MAX_UPLOAD_MB: '1',
		PRINT_KEY: KEY,
		PRINTER_NET: net,
		ASSETS: {
			fetch: async () => new Response('<html></html>', { headers: { 'content-type': 'text/html' } }),
		},
		...overrides,
	};
	const spooler = new Spooler(state, env);
	await state.ready;
	env.SPOOLER = { getByName: () => spooler };
	return { env, connections };
}

const call = (env, path, init = {}) => worker.fetch(new Request(`https://worker.test${path}`, init), env);
const withKey = (init = {}) => ({ ...init, headers: { authorization: `Bearer ${KEY}`, ...(init.headers ?? {}) } });

test('lets /healthz through without a key', async () => {
	const { env } = await setup();
	assert.equal((await call(env, '/healthz')).status, 200);
});

test('refuses the API without a valid key', async () => {
	const { env } = await setup();
	const response = await call(env, '/api/spool');
	assert.equal(response.status, 401);
	assert.equal(response.headers.get('www-authenticate'), 'Bearer realm="print"');

	assert.equal((await call(env, '/api/spool', { headers: { authorization: 'Bearer wrong' } })).status, 401);
	assert.equal((await call(env, '/api/spool', withKey())).status, 200);
});

test('refuses to serve the API when no key is configured', async () => {
	const { env } = await setup({ PRINT_KEY: undefined });
	assert.equal((await call(env, '/api/spool', withKey())).status, 503);
});

test('serves the page with security headers and no key', async () => {
	const { env } = await setup();
	const response = await call(env, '/');
	assert.equal(response.status, 200);
	assert.match(response.headers.get('content-security-policy'), /default-src 'self'/);
	assert.equal(response.headers.get('x-frame-options'), 'DENY');
});

test('reports the printer configuration', async () => {
	const { env } = await setup();
	const body = await (await call(env, '/api/printer', withKey())).json();
	assert.deepEqual(body, { mode: 'raw', target: '192.168.1.50:9100', ippPath: '/ipp/print', maxMb: 1 });
});

test('queues a document and answers with the finished job', async () => {
	const { env, connections } = await setup();
	const response = await call(env, '/api/spool?title=note.txt&kind=text', withKey({ method: 'POST', body: text('hello') }));
	assert.equal(response.status, 202);

	const { job } = await response.json();
	assert.equal(job.state, 'done');
	assert.equal(job.title, 'note.txt');
	assert.deepEqual(connections[0].written, [...text('hello'), 0x0c]);

	const { jobs } = await (await call(env, '/api/spool', withKey())).json();
	assert.deepEqual(
		jobs.map((entry) => entry.id),
		[job.id],
	);
});

test('rejects malformed print requests', async () => {
	const { env } = await setup();
	const post = (query, body = text('x')) => call(env, `/api/spool${query}`, withKey({ method: 'POST', body }));

	assert.equal((await post('?kind=pdf')).status, 400);
	assert.equal((await post('?copies=0')).status, 400);
	assert.equal((await post('?copies=1.5')).status, 400);
	assert.equal((await post('', new Uint8Array())).status, 400);
	assert.equal((await post('', new Uint8Array(1024 * 1024 + 1))).status, 413);
});

test('prints a self test page', async () => {
	const { env, connections } = await setup();
	const response = await call(env, '/api/selftest?copies=2', withKey({ method: 'POST' }));
	assert.equal(response.status, 202);
	assert.equal(connections.length, 2);
});

test('answers 502 when the printer refuses the job', async () => {
	const { env } = await setup({
		PRINTER_NET: {
			async connect() {
				throw new Error('printer offline');
			},
		},
	});
	const response = await call(env, '/api/spool', withKey({ method: 'POST', body: text('hello') }));
	assert.equal(response.status, 502);
	assert.equal((await response.json()).job.detail, 'printer offline');
});
