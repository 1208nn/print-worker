import { join, text } from './bytes';

const VERSION = 0x0200;
const PRINT_JOB = 0x0002;

const OPERATION = 0x01;
const JOB = 0x02;
const END = 0x03;

const INTEGER = 0x21;
const NAME = 0x42;
const URI = 0x45;
const CHARSET = 0x47;
const LANGUAGE = 0x48;
const MEDIA_TYPE = 0x49;

const REASONS = new Map<number, string>([
	[0x0000, 'successful-ok'],
	[0x0001, 'successful-ok-ignored-or-substituted-attributes'],
	[0x0400, 'client-error-bad-request'],
	[0x0402, 'client-error-not-authenticated'],
	[0x0403, 'client-error-not-authorized'],
	[0x0404, 'client-error-not-possible'],
	[0x040a, 'client-error-document-format-not-supported'],
	[0x0500, 'server-error-internal-error'],
	[0x0501, 'server-error-operation-not-supported'],
	[0x0502, 'server-error-service-unavailable'],
	[0x0504, 'server-error-device-error'],
	[0x0506, 'server-error-not-accepting-jobs'],
	[0x0507, 'server-error-busy'],
]);

export interface IppJob {
	uri: string;
	user: string;
	title: string;
	mediaType: string;
	copies: number;
	document: Uint8Array;
}

/** Encodes an IPP Print-Job request (RFC 8011): a fixed header, two attribute groups, then the document. */
export function encodeIppJob(job: IppJob): Uint8Array {
	return join([
		be16(VERSION),
		be16(PRINT_JOB),
		be32(1),
		Uint8Array.of(OPERATION),
		field(CHARSET, 'attributes-charset', text('utf-8')),
		field(LANGUAGE, 'attributes-natural-language', text('en')),
		field(URI, 'printer-uri', text(job.uri)),
		field(NAME, 'requesting-user-name', text(job.user)),
		field(NAME, 'job-name', text(job.title)),
		field(MEDIA_TYPE, 'document-format', text(job.mediaType)),
		Uint8Array.of(JOB),
		field(INTEGER, 'copies', be32(Math.max(1, job.copies))),
		Uint8Array.of(END),
		job.document,
	]);
}

export function readIppStatus(response: Uint8Array): { ok: boolean; reason: string } {
	if (response.length < 4) return { ok: false, reason: 'truncated IPP response' };
	const code = (response[2] << 8) | response[3];
	return { ok: code < 0x0100, reason: REASONS.get(code) ?? `IPP 0x${code.toString(16)}` };
}

function field(tag: number, name: string, value: Uint8Array): Uint8Array {
	const key = text(name);
	return join([Uint8Array.of(tag, key.length), key, be16(value.length), value]);
}

const be16 = (n: number) => Uint8Array.of(n >> 8, n & 0xff);
const be32 = (n: number) => Uint8Array.of((n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff);
