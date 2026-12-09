import { authorize } from './auth';
import { text } from './bytes';
import { problem } from './http';
import { KINDS, type Kind } from './printer';
import { Spooler, type SpoolJob } from './spooler';

export { Spooler };

const MAX_COPIES = 99;

const SECURITY_HEADERS: Record<string, string> = {
	'content-security-policy':
		"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; worker-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
	'x-frame-options': 'DENY',
	'x-content-type-options': 'nosniff',
	'referrer-policy': 'same-origin',
};

type Handler = (request: Request, env: Env, url: URL) => Response | Promise<Response>;

const routes: Record<string, Handler> = {
	'GET /api/printer': (_request, env) =>
		Response.json({
			mode: env.PRINTER_MODE,
			target: env.PRINTER_TARGET,
			ippPath: env.PRINTER_IPP_PATH,
			maxMb: Number(env.MAX_UPLOAD_MB),
		}),

	'GET /api/spool': async (_request, env) => Response.json({ jobs: await spooler(env).recent() }),

	'POST /api/spool': async (request, env, url) => {
		const kind = url.searchParams.get('kind') ?? 'passthrough';
		if (!KINDS.includes(kind as Kind)) return problem(400, `unsupported kind: ${kind}`);

		const copies = readCopies(url);
		if (!copies) return problem(400, `copies must be an integer between 1 and ${MAX_COPIES}`);

		const limit = maxBytes(env);
		const tooBig = `the document is larger than ${env.MAX_UPLOAD_MB} MB`;
		if (Number(request.headers.get('content-length')) > limit) return problem(413, tooBig);

		const bytes = new Uint8Array(await request.arrayBuffer());
		if (bytes.length > limit) return problem(413, tooBig);
		if (bytes.length === 0) return problem(400, 'the document is empty');

		return accepted(
			await spooler(env).submit({
				title: (url.searchParams.get('title') ?? 'document').slice(0, 120),
				kind: kind as Kind,
				copies,
				feed: url.searchParams.get('feed') !== '0',
				bytes,
			}),
		);
	},

	'POST /api/selftest': async (_request, env, url) => {
		const copies = readCopies(url);
		if (!copies) return problem(400, `copies must be an integer between 1 and ${MAX_COPIES}`);

		const bytes = text(
			['print-worker self test', new Date().toISOString(), `printer: ${env.PRINTER_TARGET} (${env.PRINTER_MODE})`, ''].join('\n'),
		);
		return accepted(await spooler(env).submit({ title: 'selftest.txt', kind: 'text', copies, feed: true, bytes }));
	},
};

export default {
	async fetch(request, env) {
		const url = new URL(request.url);
		if (url.pathname === '/healthz') return Response.json({ ok: true });

		// The page itself is public; only the API behind it needs the key.
		const handler = routes[`${request.method} ${url.pathname}`];
		if (!handler) return serveAssets(request, env);

		const refused = authorize(request, env);
		if (refused) return refused;

		try {
			return await handler(request, env, url);
		} catch (error) {
			return problem(502, `the print spooler is unavailable: ${error instanceof Error ? error.message : error}`);
		}
	},
} satisfies ExportedHandler<Env>;

const spooler = (env: Env) => env.SPOOLER.getByName('printer');

const accepted = (job: SpoolJob) => Response.json({ job }, { status: job.state === 'failed' ? 502 : 202 });

const maxBytes = (env: Env) => Number(env.MAX_UPLOAD_MB) * 1024 * 1024;

function readCopies(url: URL): number | undefined {
	const copies = Number(url.searchParams.get('copies') ?? 1);
	return Number.isInteger(copies) && copies >= 1 && copies <= MAX_COPIES ? copies : undefined;
}

async function serveAssets(request: Request, env: Env): Promise<Response> {
	const response = await env.ASSETS.fetch(request);
	const headers = new Headers(response.headers);
	for (const [name, value] of Object.entries(SECURITY_HEADERS)) headers.set(name, value);
	return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
