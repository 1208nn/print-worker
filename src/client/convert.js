import { A4, toPcl, toPostScript } from './encoders.js';

const MARGIN = 36; // points kept clear around the page

/** Renders a PDF or an image onto A4 pages, then encodes them for the printer. */
export async function convert(file, { format, dpi, color, onProgress = () => {} }) {
	const pages = file.type === 'application/pdf' ? renderPdf(file, dpi, color, onProgress) : renderImage(file, dpi, color);
	return format === 'pcl' ? toPcl(pages) : toPostScript(pages);
}

async function* renderPdf(file, dpi, color, onProgress) {
	const pdfjs = await import('pdfjs-dist');
	pdfjs.GlobalWorkerOptions.workerSrc = new URL('./pdf-worker.js', import.meta.url).href;

	const task = pdfjs.getDocument({ data: await file.arrayBuffer() });
	const pdf = await task.promise;
	for (let number = 1; number <= pdf.numPages; number++) {
		onProgress(`正在渲染第 ${number}/${pdf.numPages} 页`);
		const page = await pdf.getPage(number);
		const { canvas, context } = createPage(dpi);
		const bounds = page.getViewport({ scale: 1 });
		const scale = (Math.min((A4.width - 2 * MARGIN) / bounds.width, (A4.height - 2 * MARGIN) / bounds.height) * dpi) / 72;
		const viewport = page.getViewport({ scale });
		await page.render({
			canvasContext: context,
			viewport,
			transform: [1, 0, 0, 1, (canvas.width - viewport.width) / 2, (canvas.height - viewport.height) / 2],
		}).promise;
		yield readPixels(canvas, context, dpi, color);
	}
	await task.destroy();
}

async function* renderImage(file, dpi, color) {
	const bitmap = await createImageBitmap(file);
	const { canvas, context } = createPage(dpi);
	const margin = (MARGIN * dpi) / 72;
	const scale = Math.min((canvas.width - 2 * margin) / bitmap.width, (canvas.height - 2 * margin) / bitmap.height);
	const width = bitmap.width * scale;
	const height = bitmap.height * scale;
	context.drawImage(bitmap, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
	bitmap.close();
	yield readPixels(canvas, context, dpi, color);
}

function createPage(dpi) {
	const canvas = document.createElement('canvas');
	canvas.width = Math.round((A4.width * dpi) / 72);
	canvas.height = Math.round((A4.height * dpi) / 72);

	const context = canvas.getContext('2d', { willReadFrequently: true });
	context.fillStyle = '#ffffff';
	context.fillRect(0, 0, canvas.width, canvas.height);
	return { canvas, context };
}

function readPixels(canvas, context, dpi, color) {
	const { width, height } = canvas;
	const rgba = context.getImageData(0, 0, width, height).data;
	const channels = color === 'color' ? 3 : 1;
	const pixels = new Uint8Array(width * height * channels);
	if (channels === 3) {
		for (let i = 0, j = 0; j < pixels.length; i += 4, j += 3) {
			pixels[j] = rgba[i];
			pixels[j + 1] = rgba[i + 1];
			pixels[j + 2] = rgba[i + 2];
		}
	} else {
		for (let i = 0, j = 0; j < pixels.length; i += 4, j++) {
			pixels[j] = (rgba[i] * 77 + rgba[i + 1] * 150 + rgba[i + 2] * 29) >> 8;
		}
	}
	return { width, height, dpi, channels, pixels };
}
