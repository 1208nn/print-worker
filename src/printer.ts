import { join, text } from './bytes';
import { encodeIppJob, readIppStatus } from './ipp';

export const KINDS = ['text', 'escpos', 'passthrough'] as const;
export type Kind = (typeof KINDS)[number];

export interface PrintJob {
	title: string;
	kind: Kind;
	copies: number;
	feed: boolean;
	bytes: Uint8Array;
}

const CHUNK = 64 * 1024;
const DRAIN_MS = 5_000;
const IPP_TIMEOUT_MS = 60_000;

const FORM_FEED = Uint8Array.of(0x0c);
const ESC_POS_RESET = Uint8Array.of(0x1b, 0x40);
const ESC_POS_CUT = Uint8Array.of(0x1d, 0x56, 0x00);

const MEDIA_TYPES: Record<string, string> = {
	pdf: 'application/pdf',
	ps: 'application/postscript',
	pcl: 'application/vnd.hp-PCL',
	png: 'image/png',
	jpg: 'image/jpeg',
	jpeg: 'image/jpeg',
	gif: 'image/gif',
	txt: 'text/plain',
};

/** Wraps the uploaded bytes in whatever the chosen kind needs before they go on the wire. */
export function prepareDocument(job: PrintJob): Uint8Array {
	if (job.kind === 'text') {
		const body = text(new TextDecoder().decode(job.bytes).replace(/\r\n|\r|\n/g, '\r\n'));
		return job.feed ? join([body, FORM_FEED]) : body;
	}
	if (job.kind === 'escpos') return join([ESC_POS_RESET, job.bytes, ...(job.feed ? [ESC_POS_CUT] : [])]);
	return job.feed ? join([job.bytes, FORM_FEED]) : job.bytes;
}

/** Sends the document to the printer; IPP carries the copy count, raw repeats the transfer. */
export async function deliver(env: Env, job: PrintJob): Promise<void> {
	const document = prepareDocument(job);
	if (env.PRINTER_MODE === 'ipp') {
		await pushOverIpp(env, job, document);
		return;
	}
	for (let copy = 0; copy < job.copies; copy++) await pushOverRaw(env, document);
}

async function pushOverRaw(env: Env, document: Uint8Array): Promise<void> {
	const socket = await env.PRINTER_NET.connect(env.PRINTER_TARGET);
	try {
		const writer = socket.writable.getWriter();
		for (let offset = 0; offset < document.length; offset += CHUNK) {
			await writer.write(document.subarray(offset, offset + CHUNK));
		}
		// Half-close so the printer sees the end of the job, then let it drain before tearing down.
		await writer.close();
		await drained(socket, DRAIN_MS);
	} finally {
		await socket.close();
	}
}

/** Waits for the printer to hang up, giving up after `ms` without treating the wait as a failure. */
function drained(socket: Socket, ms: number): Promise<void> {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(resolve, ms);
		const settle = (error?: unknown) => {
			clearTimeout(timer);
			error === undefined ? resolve() : reject(error);
		};
		socket.closed.then(() => settle(), settle);
	});
}

async function pushOverIpp(env: Env, job: PrintJob, document: Uint8Array): Promise<void> {
	const path = env.PRINTER_IPP_PATH;
	const response = await env.PRINTER_NET.fetch(`http://${env.PRINTER_TARGET}${path}`, {
		method: 'POST',
		headers: { 'content-type': 'application/ipp' },
		body: encodeIppJob({
			uri: `ipp://${env.PRINTER_TARGET}${path}`,
			user: 'print-worker',
			title: job.title,
			mediaType: mediaType(job),
			copies: job.copies,
			document,
		}),
		signal: AbortSignal.timeout(IPP_TIMEOUT_MS),
	});
	if (!response.ok) throw new Error(`printer answered HTTP ${response.status}`);

	const status = readIppStatus(new Uint8Array(await response.arrayBuffer()));
	if (!status.ok) throw new Error(`printer refused the job: ${status.reason}`);
}

function mediaType(job: PrintJob): string {
	if (job.kind === 'text') return 'text/plain';
	return MEDIA_TYPES[job.title.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';
}
