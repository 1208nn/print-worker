const text = (value) => new TextEncoder().encode(value);

function join(parts) {
	const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
	let offset = 0;
	for (const part of parts) {
		out.set(part, offset);
		offset += part.length;
	}
	return out;
}

/** A4 in PostScript points. */
export const A4 = { width: 595, height: 842 };

/**
 * A page is { width, height, dpi, channels, pixels } with 8-bit samples:
 * one byte per pixel for grayscale, three for RGB.
 */
export async function toPostScript(pages) {
	const parts = [
		text(`%!PS-Adobe-3.0\n%%BoundingBox: 0 0 ${A4.width} ${A4.height}\n%%Pages: (atend)\n%%EndComments\n`),
	];
	let count = 0;
	for await (const { width, height, channels, pixels } of pages) {
		count++;
		parts.push(
			text(
				`%%Page: ${count} ${count}\n` +
					`<< /PageSize [${A4.width} ${A4.height}] >> setpagedevice\n` +
					`gsave ${A4.width} ${A4.height} scale\n` +
					`/${channels === 3 ? 'DeviceRGB' : 'DeviceGray'} setcolorspace\n` +
					`<< /ImageType 1 /Width ${width} /Height ${height} /BitsPerComponent 8 ` +
					`/ImageMatrix [${width} 0 0 -${height} 0 ${height}] ` +
					`/DataSource currentfile /ASCII85Decode filter /FlateDecode filter >> image\n`,
			),
			ascii85(await deflate(pixels)),
			text('\n~>\ngrestore\nshowpage\n'),
		);
	}
	parts.push(text(`%%Trailer\n%%Pages: ${count}\n%%EOF\n`));
	return join(parts);
}

/** PCL 5e raster graphics: one 1-bit row per transfer, TIFF packbits compressed. */
export async function toPcl(pages) {
	const parts = [text('\x1bE\x1b&l26A\x1b&l0O\x1b&l0E\x1b&a0L')]; // reset, A4, portrait, no margins
	for await (const page of pages) {
		const rowBytes = Math.ceil(page.width / 8);
		const bits = dither(page);
		parts.push(text(`\x1b*t${page.dpi}R\x1b*r${page.width}S\x1b*b2M\x1b*r0A`)); // resolution, width, packbits, start
		for (let y = 0; y < page.height; y++) {
			const row = packbits(bits.subarray(y * rowBytes, (y + 1) * rowBytes));
			parts.push(text(`\x1b*b${row.length}W`), row);
		}
		parts.push(text('\x1b*rB\x0c')); // end raster, eject
	}
	return join(parts);
}

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

/** Ordered dither to 1 bit per pixel, most significant bit leftmost; 1 means black. */
function dither({ width, height, channels, pixels }) {
	const rowBytes = Math.ceil(width / 8);
	const bits = new Uint8Array(rowBytes * height);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const at = (y * width + x) * channels;
			const luma = channels === 3 ? (pixels[at] * 77 + pixels[at + 1] * 150 + pixels[at + 2] * 29) >> 8 : pixels[at];
			if (luma < BAYER[(y & 3) * 4 + (x & 3)] * 16 + 8) bits[y * rowBytes + (x >> 3)] |= 0x80 >> (x & 7);
		}
	}
	return bits;
}

/** TIFF packbits: a negative count repeats the next byte, a positive one introduces literals. */
export function packbits(row) {
	const out = [];
	for (let i = 0; i < row.length; ) {
		let run = 1;
		while (run < 128 && i + run < row.length && row[i + run] === row[i]) run++;
		if (run > 1) {
			out.push(257 - run, row[i]);
			i += run;
			continue;
		}
		let length = 1;
		while (length < 128 && i + length < row.length && row[i + length] !== row[i + length + 1]) length++;
		out.push(length - 1);
		for (let k = 0; k < length; k++) out.push(row[i + k]);
		i += length;
	}
	return Uint8Array.from(out);
}

/** ASCII85 without the `~>` terminator, wrapped every 16 groups. */
export function ascii85(bytes) {
	let out = '';
	for (let i = 0; i < bytes.length; i += 4) {
		const length = Math.min(4, bytes.length - i);
		let value = 0;
		for (let k = 0; k < 4; k++) value = value * 256 + (k < length ? bytes[i + k] : 0);

		const digits = [0, 0, 0, 0, 0];
		for (let k = 4; k >= 0; k--) {
			digits[k] = value % 85;
			value = (value - digits[k]) / 85;
		}
		for (let k = 0; k <= length; k++) out += String.fromCharCode(digits[k] + 33);

		if (i % 64 === 60) out += '\n';
	}
	return text(out);
}

async function deflate(bytes) {
	const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
	return new Uint8Array(await new Response(stream).arrayBuffer());
}
