import test from 'node:test';
import assert from 'node:assert/strict';
import { ascii85, packbits, toPcl, toPostScript } from '../src/client/encoders.js';

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

function decodeAscii85(bytes) {
	const text = new TextDecoder().decode(bytes).replace(/\s/g, '');
	const out = [];
	for (let i = 0; i < text.length; i += 5) {
		const group = text.slice(i, i + 5);
		let value = 0;
		for (const char of group.padEnd(5, 'u')) value = value * 85 + char.charCodeAt(0) - 33;

		const quad = [];
		for (let k = 3; k >= 0; k--) {
			quad[k] = value % 256;
			value = Math.floor(value / 256);
		}
		out.push(...quad.slice(0, group.length - 1));
	}
	return Uint8Array.from(out);
}

function unpackBits(data) {
	const out = [];
	for (let i = 0; i < data.length; ) {
		const count = data[i++];
		if (count > 127) {
			for (let k = 0; k < 257 - count; k++) out.push(data[i]);
			i++;
		} else {
			for (let k = 0; k <= count; k++) out.push(data[i++]);
		}
	}
	return Uint8Array.from(out);
}

async function inflate(bytes) {
	const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
	return new Uint8Array(await new Response(stream).arrayBuffer());
}

function imagePayload(ps, index) {
	const text = Buffer.from(ps).toString('latin1');
	const marker = '>> image\n';
	let at = -1;
	for (let i = 0; i <= index; i++) at = text.indexOf(marker, at + 1);
	return ps.subarray(at + marker.length, text.indexOf('\n~>', at + marker.length));
}

function pclRows(pcl) {
	const text = Buffer.from(pcl).toString('latin1');
	const pattern = /\x1b\*b(\d+)W/g;
	const rows = [];
	let match;
	while ((match = pattern.exec(text))) {
		const start = match.index + match[0].length;
		rows.push(pcl.subarray(start, start + Number(match[1])));
		pattern.lastIndex = start + Number(match[1]);
	}
	return rows;
}

const page = (width, height, channels, pixels, dpi = 300) => ({ width, height, dpi, channels, pixels });

test('ascii85 round-trips every tail length', () => {
	for (const length of [0, 1, 2, 3, 4, 5, 6, 7, 64, 257]) {
		const bytes = Uint8Array.from({ length }, (_, i) => (i * 37 + 11) & 0xff);
		assert.deepEqual(decodeAscii85(ascii85(bytes)), bytes, `length ${length}`);
	}
});

test('packbits round-trips runs and literals', () => {
	const rows = [
		Uint8Array.of(0x00),
		Uint8Array.of(0xff, 0x00),
		Uint8Array.from({ length: 300 }, () => 0x00),
		Uint8Array.from({ length: 300 }, (_, i) => i & 0xff),
		Uint8Array.from({ length: 200 }, (_, i) => (i % 7 === 0 ? 0xaa : i & 0xff)),
	];
	for (const row of rows) {
		assert.deepEqual(unpackBits(packbits(row)), row);
	}
	assert.ok(packbits(new Uint8Array(300)).length < 300, 'a solid row compresses');
});

test('postscript wraps each page in an image dictionary', async () => {
	const gray = Uint8Array.from({ length: 6 * 4 }, (_, i) => i * 3);
	const rgb = Uint8Array.from({ length: 3 * 4 * 3 }, (_, i) => 255 - i);
	const ps = await toPostScript([page(6, 4, 1, gray), page(3, 4, 3, rgb)]);
	const text = Buffer.from(ps).toString('latin1');

	assert.match(text, /^%!PS-Adobe-3\.0\n%%BoundingBox: 0 0 595 842\n%%Pages: \(atend\)\n/);
	assert.match(text, /\/DeviceGray setcolorspace/);
	assert.match(text, /\/DeviceRGB setcolorspace/);
	assert.match(text, /\/ImageMatrix \[6 0 0 -4 0 4\]/);
	assert.match(text, /%%Trailer\n%%Pages: 2\n%%EOF\n$/);
	assert.equal((text.match(/showpage/g) ?? []).length, 2);

	assert.deepEqual(await inflate(decodeAscii85(imagePayload(ps, 0))), gray);
	assert.deepEqual(await inflate(decodeAscii85(imagePayload(ps, 1))), rgb);
});

test('pcl sends one dithered row per transfer', async () => {
	const pixels = Uint8Array.from({ length: 8 }, (_, i) => (i % 2 === 0 ? 0 : 255));
	const pcl = await toPcl([page(8, 1, 1, pixels)]);
	const text = Buffer.from(pcl).toString('latin1');

	assert.match(text, /^\x1bE\x1b&l26A\x1b&l0O\x1b&l0E\x1b&a0L\x1b\*t300R\x1b\*r8S\x1b\*b2M\x1b\*r0A/);
	assert.match(text, /\x1b\*rB\x0c$/);

	const rows = pclRows(pcl);
	assert.equal(rows.length, 1);
	assert.deepEqual(unpackBits(rows[0]), Uint8Array.of(0b10101010));
});

test('pcl dithers mid-tones with the bayer matrix', async () => {
	const width = 8;
	const height = 4;
	const pcl = await toPcl([page(width, height, 1, new Uint8Array(width * height).fill(128))]);
	const rows = pclRows(pcl).map(unpackBits);

	assert.equal(rows.length, height);
	for (let y = 0; y < height; y++) {
		const expected = new Uint8Array(1);
		for (let x = 0; x < width; x++) {
			if (128 < BAYER[(y & 3) * 4 + (x & 3)] * 16 + 8) expected[0] |= 0x80 >> (x & 7);
		}
		assert.deepEqual(rows[y], expected, `row ${y}`);
	}
});
