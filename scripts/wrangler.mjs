import { spawnSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { parse } from 'jsonc-parser';

// The printer tunnel is not stored in the repository: take it from the VPC Network binding
// configured in the dashboard (Settings > Bindings), hand wrangler a throwaway config that
// declares it, then delete it. TUNNEL_ID overrides the lookup, e.g. for a first deploy.
const network = process.env.TUNNEL_ID ? { tunnel_id: process.env.TUNNEL_ID } : readDeployedBinding();

const config = parse(readFileSync('wrangler.jsonc', 'utf8'));
// `remote` lets `wrangler dev` reach the printer through a remote binding instead of failing locally.
config.vpc_networks = [{ binding: 'PRINTER_NET', ...network, remote: true }];

const file = 'wrangler.local.jsonc';
writeFileSync(file, JSON.stringify(config, null, '\t'));

const { status } = spawnSync(
	process.execPath,
	['node_modules/wrangler/bin/wrangler.js', ...process.argv.slice(2), '--config', file],
	{ stdio: 'inherit' },
);
rmSync(file, { force: true });
process.exit(status ?? 1);

function readDeployedBinding() {
	const deployments = wrangler(['deployments', 'list', '--json']);
	const current = deployments.at(-1)?.versions ?? [];
	const versionId = (current.find((version) => version.percentage === 100) ?? current.at(-1))?.version_id;
	if (!versionId) fail('the Worker has no deployed version yet');

	const { resources } = wrangler(['versions', 'view', versionId, '--json']);
	const binding = resources?.bindings?.find(
		(candidate) => candidate.type === 'vpc_network' && candidate.name === 'PRINTER_NET',
	);
	if (!binding) fail('the deployed Worker has no PRINTER_NET VPC Network binding');
	return { ...(binding.tunnel_id && { tunnel_id: binding.tunnel_id }), ...(binding.network_id && { network_id: binding.network_id }) };
}

function wrangler(args) {
	const { status, stdout, stderr } = spawnSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', ...args], {
		encoding: 'utf8',
	});
	if (status !== 0) fail(`wrangler ${args[0]} ${args[1]} failed: ${stderr.trim()}`);
	try {
		return JSON.parse(stdout);
	} catch {
		fail(`could not read the output of wrangler ${args[0]} ${args[1]}`);
	}
}

function fail(message) {
	console.error(
		`${message}\n` +
			'Add a VPC Network binding named PRINTER_NET under Settings > Bindings, or set TUNNEL_ID to the tunnel UUID.',
	);
	process.exit(1);
}
