/** Stand-in for the runtime base class so the spooler can run under Node. */
export class DurableObject {
	constructor(ctx, env) {
		this.ctx = ctx;
		this.env = env;
	}
}
