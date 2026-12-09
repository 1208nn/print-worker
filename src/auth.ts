import { text } from './bytes';
import { problem } from './http';

const BEARER = /^Bearer (.+)$/;

/** The API is closed unless PRINT_KEY is set and the caller presents it. */
export function authorize(request: Request, env: Env): Response | undefined {
	if (!env.PRINT_KEY) return problem(503, 'PRINT_KEY is not configured');
	if (matches(BEARER.exec(request.headers.get('authorization') ?? '')?.[1] ?? '', env.PRINT_KEY)) return undefined;
	return problem(401, 'a valid PRINT_KEY is required', { 'www-authenticate': 'Bearer realm="print"' });
}

function matches(offered: string, expected: string): boolean {
	const a = text(offered);
	const b = text(expected);
	if (a.length !== b.length) return false;
	let difference = 0;
	for (let index = 0; index < a.length; index++) difference |= a[index] ^ b[index];
	return difference === 0;
}
