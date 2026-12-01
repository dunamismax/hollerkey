// An invite's QR code (P2.2): drawn on the device, the same every time, and
// read back by a QR decoder (`jsqr`, a dev dependency only) to the very link,
// its `#k=` Room Secret included.
import jsQR from 'jsqr';
import { describe, expect, it } from 'vitest';
import { modulesPath, qrModules, qrPicture, QUIET_ZONE } from './qr.ts';

const SCALE = 6;

/** The picture as pixels, as a camera would see it: dark modules black, the rest white. */
function raster(picture: { size: number; path: string }): Uint8ClampedArray {
	const side = picture.size * SCALE;
	const pixels = new Uint8ClampedArray(side * side * 4).fill(255);
	for (const [, x, y, w] of picture.path.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
		for (let py = Number(y) * SCALE; py < (Number(y) + 1) * SCALE; py += 1) {
			for (let px = Number(x) * SCALE; px < (Number(x) + Number(w)) * SCALE; px += 1) {
				const at = (py * side + px) * 4;
				pixels[at] = pixels[at + 1] = pixels[at + 2] = 0;
			}
		}
	}
	return pixels;
}

function read(text: string): string | undefined {
	const picture = qrPicture(text);
	const side = picture.size * SCALE;
	return jsQR(raster(picture), side, side)?.data;
}

describe('an invite’s QR code', () => {
	it.each([
		'https://hollerkey.com/r/pQ7xT2mN9aBcDeF0',
		'https://hollerkey.com/r/pQ7xT2mN9aBcDeF0#k=3q2-7wEAAAD_____AAAAAAEAAAAAAAAAAAAAAAAAAAA',
		'https://hollerkey.com/r/K7QM-4TZX',
		'http://localhost:5173/r/Zt5nR8wq2LxYb7cA#k=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
	])('reads back as the whole link: %s', (link) => {
		expect(read(link)).toBe(link);
	});

	it('is the same every time, and differs for another link', () => {
		const one = qrPicture('https://hollerkey.com/r/pQ7xT2mN9aBcDeF0');
		expect(qrPicture('https://hollerkey.com/r/pQ7xT2mN9aBcDeF0')).toEqual(one);
		expect(qrPicture('https://hollerkey.com/r/pQ7xT2mN9aBcDeF1').path).not.toBe(one.path);
	});

	it('keeps the quiet zone clear and draws every dark module once', () => {
		const modules = qrModules('https://hollerkey.com/r/pQ7xT2mN9aBcDeF0');
		const size = modules.length;
		for (let i = 0; i < size; i += 1) {
			for (let q = 0; q < QUIET_ZONE; q += 1) {
				expect([
					modules[q][i],
					modules[size - 1 - q][i],
					modules[i][q],
					modules[i][size - 1 - q]
				]).toEqual([false, false, false, false]);
			}
		}
		// The path's rectangles cover exactly the dark modules.
		const drawn = new Set<string>();
		for (const [, x, y, w] of modulesPath(modules).matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
			for (let dx = 0; dx < Number(w); dx += 1) drawn.add(`${Number(x) + dx},${y}`);
		}
		const dark = modules.flatMap((row, y) => row.flatMap((on, x) => (on ? [`${x},${y}`] : [])));
		expect([...drawn].sort()).toEqual(dark.sort());
	});
});
