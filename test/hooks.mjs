const RUNTIME_SHIM = new URL('./cloudflare-workers.mjs', import.meta.url).href;

export async function resolve(specifier, context, next) {
	if (specifier === 'cloudflare:workers') return { url: RUNTIME_SHIM, shortCircuit: true };

	// The sources import each other without extensions, as bundlers expect; Node needs the real file.
	if (specifier.startsWith('.') && !/\.[cm]?[jt]s$/.test(specifier)) {
		try {
			return await next(`${specifier}.ts`, context);
		} catch {
			// Not a TypeScript module; let Node resolve it as usual.
		}
	}
	return next(specifier, context);
}
