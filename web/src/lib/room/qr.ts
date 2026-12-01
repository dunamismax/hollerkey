// An invite's QR code (P2.2), drawn on the device: the whole link, its `#k=`
// Room Secret included, never leaves the page to become a picture. No request
// is made and nothing is stored: the same link always gives the same code.
// `uqr` (MIT, a port of Project Nayuki's generator) lays out the modules; this
// draws them as one SVG path, a run of dark modules in a row at a time, so the
// page needs no inline style (the strict CSP, AGENTS.md section 8).
import { encode } from 'uqr';

/** A QR code as SVG: its side in modules (the quiet zone included) and its dark modules' path. */
export interface QrPicture {
	size: number;
	path: string;
}

/** The modules around the code that scanners need clear: four, as the standard asks. */
export const QUIET_ZONE = 4;

/** The modules of a QR code for `text`, `true` for dark, with the quiet zone around them. */
export function qrModules(text: string): boolean[][] {
	// Level M recovers about 15% of the code: enough for a screen's glare.
	return encode(text, { ecc: 'M', border: QUIET_ZONE }).data;
}

/** The SVG path of the dark modules: one rectangle per run of them in a row. */
export function modulesPath(modules: boolean[][]): string {
	let path = '';
	modules.forEach((row, y) => {
		let x = 0;
		while (x < row.length) {
			if (!row[x]) {
				x += 1;
				continue;
			}
			const start = x;
			while (x < row.length && row[x]) x += 1;
			path += `M${start} ${y}h${x - start}v1h-${x - start}z`;
		}
	});
	return path;
}

/** The QR code of a link, ready to draw. */
export function qrPicture(text: string): QrPicture {
	const modules = qrModules(text);
	return { size: modules.length, path: modulesPath(modules) };
}
