import { DurableObject } from 'cloudflare:workers';
import { deliver, type PrintJob } from './printer';

const HISTORY = 25;

export interface SpoolJob {
	id: string;
	title: string;
	kind: string;
	copies: number;
	bytes: number;
	state: 'waiting' | 'printing' | 'done' | 'failed';
	detail: string;
	queuedAt: number;
	settledAt: number;
}

/** One printer, one connection at a time: jobs wait here and leave strictly in order. */
export class Spooler extends DurableObject<Env> {
	#jobs: SpoolJob[] = [];
	#tail: Promise<unknown> = Promise.resolve();

	constructor(state: DurableObjectState, env: Env) {
		super(state, env);
		this.ctx.blockConcurrencyWhile(async () => {
			const stored = (await state.storage.get<SpoolJob[]>('jobs')) ?? [];
			this.#jobs = stored.map((job) =>
				job.state === 'waiting' || job.state === 'printing'
					? { ...job, state: 'failed', detail: 'interrupted before the job left the queue', settledAt: Date.now() }
					: job,
			);
			await this.#store();
		});
	}

	recent(): SpoolJob[] {
		return this.#jobs.toReversed();
	}

	async submit(job: PrintJob): Promise<SpoolJob> {
		const entry: SpoolJob = {
			id: crypto.randomUUID().slice(0, 8),
			title: job.title,
			kind: job.kind,
			copies: job.copies,
			bytes: job.bytes.length,
			state: 'waiting',
			detail: '',
			queuedAt: Date.now(),
			settledAt: 0,
		};
		this.#jobs.push(entry);
		this.#jobs.splice(0, Math.max(0, this.#jobs.length - HISTORY));
		await this.#store();

		const done = this.#tail.then(() => this.#print(entry, job));
		this.#tail = done.catch(() => {});
		return done;
	}

	async #print(entry: SpoolJob, job: PrintJob): Promise<SpoolJob> {
		entry.state = 'printing';
		await this.#store();
		try {
			await deliver(this.env, job);
			entry.state = 'done';
		} catch (error) {
			entry.state = 'failed';
			entry.detail = error instanceof Error ? error.message : String(error);
		}
		entry.settledAt = Date.now();
		await this.#store();
		return entry;
	}

	#store(): Promise<void> {
		return this.ctx.storage.put('jobs', this.#jobs);
	}
}
