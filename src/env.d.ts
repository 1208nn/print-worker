// Configured in the dashboard, so `wrangler types` cannot see it: `keep_vars` keeps the variables and
// secrets, and scripts/wrangler.mjs injects the VPC binding at deploy time.
interface Env {
	PRINTER_NET: {
		fetch(url: string | URL, init?: RequestInit): Promise<Response>;
		connect(address: string): Promise<Socket>;
	};
	PRINTER_MODE: string;
	PRINTER_TARGET: string;
	PRINTER_IPP_PATH: string;
	MAX_UPLOAD_MB: string;
	PRINT_KEY?: string;
}
