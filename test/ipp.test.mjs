import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeIppJob, readIppStatus } from '../src/ipp';
import { ippResponse, parseRequest, text } from './helpers.mjs';

const decode = (bytes) => new TextDecoder().decode(bytes);

const job = {
	uri: 'ipp://192.168.1.50:631/ipp/print',
	user: 'print-worker',
	title: 'invoice.pdf',
	mediaType: 'application/pdf',
	copies: 3,
	document: text('PDF-BYTES'),
};

test('encodes a Print-Job request with the document appended', () => {
	const bytes = encodeIppJob(job);
	assert.deepEqual([...bytes.subarray(0, 8)], [0x02, 0x00, 0x00, 0x02, 0, 0, 0, 1]);

	const { fields, document } = parseRequest(bytes);
	assert.deepEqual(
		fields.map((field) => field.name),
		[
			'attributes-charset',
			'attributes-natural-language',
			'printer-uri',
			'requesting-user-name',
			'job-name',
			'document-format',
			'copies',
		],
	);
	assert.equal(decode(fields[0].value), 'utf-8');
	assert.equal(decode(fields[2].value), job.uri);
	assert.equal(decode(fields[4].value), job.title);
	assert.equal(decode(fields[5].value), job.mediaType);
	assert.deepEqual([...fields[6].value], [0, 0, 0, 3]);
	assert.equal(decode(document), 'PDF-BYTES');
});

test('never asks for fewer than one copy', () => {
	const { fields } = parseRequest(encodeIppJob({ ...job, copies: 0 }));
	assert.deepEqual([...fields.at(-1).value], [0, 0, 0, 1]);
});

test('reads the status code out of a response', () => {
	assert.deepEqual(readIppStatus(ippResponse(0x0000)), { ok: true, reason: 'successful-ok' });
	assert.deepEqual(readIppStatus(ippResponse(0x0001)), {
		ok: true,
		reason: 'successful-ok-ignored-or-substituted-attributes',
	});
	assert.deepEqual(readIppStatus(ippResponse(0x0404)), { ok: false, reason: 'client-error-not-possible' });
	assert.equal(readIppStatus(ippResponse(0x0999)).reason, 'IPP 0x999');
	assert.equal(readIppStatus(new Uint8Array([0x02])).ok, false);
});
