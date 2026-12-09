import { convert } from './convert.js';

const $ = (selector) => document.querySelector(selector);
const STATES = { waiting: '排队中', printing: '发送中', done: '已发送', failed: '失败' };
const KEY_STORAGE = 'print-key';

let selected = null;
let poll = 0;

async function api(path, init = {}) {
	const response = await fetch(path, {
		...init,
		headers: { authorization: `Bearer ${localStorage.getItem(KEY_STORAGE) ?? ''}`, ...(init.headers ?? {}) },
	});
	const body = await response.json().catch(() => ({}));
	if (!response.ok) throw new Error(body.detail ?? body.job?.detail ?? `HTTP ${response.status}`);
	return body;
}

function notify(message, failed = false) {
	const notice = $('#notice');
	notice.textContent = message;
	notice.classList.toggle('failed', failed);
}

function setBusy(busy) {
	for (const button of document.querySelectorAll('button')) button.disabled = busy;
	$('#file-print').disabled = busy || !selected;
}

async function run(label, task) {
	setBusy(true);
	try {
		notify(await task());
	} catch (error) {
		notify(`${label}失败：${error.message}`, true);
	} finally {
		setBusy(false);
		await refreshJobs();
	}
}

function formatBytes(bytes) {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

async function refreshPrinter() {
	try {
		const printer = await api('/api/printer');
		$('#printer').textContent = `${printer.target} · ${printer.mode.toUpperCase()} · 单个文件上限 ${printer.maxMb} MB`;
	} catch (error) {
		$('#printer').textContent = `读取打印机状态失败：${error.message}`;
	}
}

async function refreshJobs() {
	try {
		const { jobs } = await api('/api/spool');
		renderJobs(jobs);
		clearTimeout(poll);
		if (jobs.some((job) => job.state === 'waiting' || job.state === 'printing')) {
			poll = setTimeout(refreshJobs, 3000);
		}
	} catch (error) {
		notify(`读取任务列表失败：${error.message}`, true);
	}
}

function renderJobs(jobs) {
	const empty = document.createElement('li');
	empty.className = 'empty';
	empty.textContent = '还没有任务';

	const items = jobs.map((job) => {
		const item = document.createElement('li');
		item.className = job.state;

		const title = document.createElement('span');
		title.className = 'name';
		title.textContent = job.title;

		const meta = document.createElement('span');
		meta.className = 'meta';
		meta.textContent = [STATES[job.state] ?? job.state, `${job.copies} 份`, formatBytes(job.bytes), job.detail]
			.filter(Boolean)
			.join(' · ');

		item.append(title, meta);
		return item;
	});

	$('#jobs').replaceChildren(...(items.length ? items : [empty]));
}

function pick(file) {
	if (!file) return;
	if (file.type !== 'application/pdf' && !file.type.startsWith('image/')) {
		notify('只支持 PDF 和图片', true);
		return;
	}
	selected = file;
	$('#file-name').textContent = `${file.name} · ${formatBytes(file.size)}`;
	setBusy(false);
}

$('#key').value = localStorage.getItem(KEY_STORAGE) ?? '';
$('#key').addEventListener('change', () => {
	localStorage.setItem(KEY_STORAGE, $('#key').value.trim());
	refreshPrinter();
	refreshJobs();
});

$('#text-print').addEventListener('click', () => {
	const body = $('#text').value;
	if (!body.trim()) {
		notify('先输入要打印的内容', true);
		return;
	}
	const query = new URLSearchParams({ title: 'text.txt', kind: 'text', copies: $('#text-copies').value, feed: '1' });
	run('文本打印', async () => {
		await api(`/api/spool?${query}`, { method: 'POST', body });
		return '文本已发送';
	});
});

$('#selftest').addEventListener('click', () => {
	const query = new URLSearchParams({ copies: $('#text-copies').value });
	run('测试页', async () => {
		await api(`/api/selftest?${query}`, { method: 'POST' });
		return '测试页已发送';
	});
});

$('#file-print').addEventListener('click', () => {
	const format = $('#format').value;
	const title = `${selected.name.replace(/\.[^.]+$/, '')}.${format}`;
	const query = new URLSearchParams({ title, kind: 'passthrough', copies: $('#file-copies').value, feed: '1' });
	run('文件打印', async () => {
		const payload = await convert(selected, {
			format,
			dpi: Number($('#dpi').value),
			color: $('#color').value,
			onProgress: notify,
		});
		notify('正在发送到打印机…');
		await api(`/api/spool?${query}`, { method: 'POST', body: payload });
		return `${title} 已发送`;
	});
});

$('#pick').addEventListener('click', () => $('#file').click());
$('#file').addEventListener('change', (event) => pick(event.target.files[0]));

const drop = $('#drop');
drop.addEventListener('dragover', (event) => {
	event.preventDefault();
	drop.classList.add('over');
});
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (event) => {
	event.preventDefault();
	drop.classList.remove('over');
	pick(event.dataTransfer.files[0]);
});

refreshPrinter();
refreshJobs();
