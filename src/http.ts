export const problem = (status: number, detail: string, headers?: HeadersInit) =>
	Response.json({ detail }, { status, headers });
