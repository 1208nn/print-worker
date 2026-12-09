import test from 'node:test';
import assert from 'node:assert/strict';
import { Spooler } from '../src/spooler';
import { fakeNet, fakeSocket, fakeState, text } from './helpers.mjs';

const job = (title, extra = {}) => ({
	title,
	kind: 'passthrough',
	copies: 1,
	feed: false,
	bytes: text(title),
	...extra,
});

async function spooler(initial = []) {
	const state = fakeState(initial);
	const { net, connections } = fakeNet();
	const instance = new Spooler(state, { PRINTER_MODE: 'raw', PRINTER_TARGET: 'printer:9100', PRINTER_NET: net });
	await state.ready;
	return { instance, connections };
}

const sent = (connections) => connections.map((connection) => new TextDecoder().decode(Uint8Array.from(connection.written)));

test('jobs leave the queue one at a time, in order', async () => {
	const { instance, connections } = await spooler();
	const results = await Promise.all([instance.submit(job('first')), instance.submit(job('second')), instance.submit(job('third'))]);
	assert.deepEqual(
		results.map((entry) => entry.state),
		['done', 'done', 'done'],
	);
	assert.deepEqual(sent(connections), ['first', 'second', 'third']);
});

test('the newest jobs are listed first and history is capped', async () => {
	const { instance } = await spooler();
	for (let index = 0; index < 30; index++) await instance.submit(job(`job-${index}`));
	const recent = instance.recent();
	assert.equal(recent.length, 25);
	assert.equal(recent[0].title, 'job-29');
});

test('jobs interrupted by a restart are marked failed', async () => {
	const { instance } = await spooler([
		{ id: 'a', title: 'stuck', kind: 'passthrough', copies: 1, bytes: 1, state: 'printing', detail: '', queuedAt: 1, settledAt: 0 },
		{ id: 'b', title: 'fine', kind: 'passthrough', copies: 1, bytes: 1, state: 'done', detail: '', queuedAt: 1, settledAt: 2 },
	]);
	assert.deepEqual(
		instance.recent().map((entry) => entry.state),
		['done', 'failed'],
	);
});

test('a failing printer is recorded and does not stall the queue', async () => {
	const state = fakeState();
	let attempts = 0;
	const instance = new Spooler(state, {
		PRINTER_MODE: 'raw',
		PRINTER_TARGET: 'printer:9100',
		PRINTER_NET: {
			async connect() {
				if (attempts++ === 0) throw new Error('printer offline');
				return fakeSocket().socket;
			},
		},
	});
	await state.ready;

	const failed = await instance.submit(job('first'));
	assert.equal(failed.state, 'failed');
	assert.equal(failed.detail, 'printer offline');
	assert.equal((await instance.submit(job('second'))).state, 'done');
});
