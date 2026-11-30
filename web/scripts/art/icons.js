// The site's icons (P0.5), drawn from the HollerKey mark (ui.js): an SVG
// favicon, a 48 × 48 PNG of it for browsers that take no SVG icon, the
// 180 × 180 home-screen icon, and the installable web app's icons (192 and 512,
// and a 512 maskable one whose mark keeps inside the middle 60%, which every
// launcher's mask leaves whole). Each is the mark centred on a chassis square.
//
// The PNGs come from the same shapes as the SVG, through the small rasteriser
// below: each pixel takes the mean of 8 × 8 samples, each the colour of the
// topmost shape that holds it. Nothing in it depends on the platform, so `pnpm
// art` writes the same pixels on any machine.
import { colours } from './palette.js';
import { MARK, markBounds, shapeSvg } from './ui.js';

/**
 * Each icon: its size, the rounding of its square (0 fills it: a phone's home
 * screen and a launcher round or mask the corners themselves) and how much of
 * its side the mark's height takes.
 */
export const ICONS = {
	'static/favicon.svg': { size: 32, radius: 7, fill: 0.84 },
	'static/favicon.png': { size: 48, radius: 10.5, fill: 0.84 },
	'static/apple-touch-icon.png': { size: 180, radius: 0, fill: 0.7 },
	'static/icons/icon-192.png': { size: 192, radius: 0, fill: 0.7 },
	'static/icons/icon-512.png': { size: 512, radius: 0, fill: 0.7 },
	'static/icons/icon-maskable-512.png': { size: 512, radius: 0, fill: 0.56 }
};

const round = (n) => Number(n.toFixed(3));

/** Where the mark sits in an icon: its box centred, scaled so its height is `fill` of the side. */
export function placement({ size, fill }) {
	const [x0, y0, x1, y1] = markBounds();
	const scale = round((size * fill) / (y1 - y0));
	return {
		scale,
		x: round(size / 2 - ((x0 + x1) / 2) * scale),
		y: round(size / 2 - ((y0 + y1) / 2) * scale)
	};
}

function iconSvg(icon, c) {
	const { size, radius } = icon;
	const { x, y, scale } = placement(icon);
	const square = radius
		? `<rect width="${size}" height="${size}" rx="${radius}" fill="${c('chassis')}"/>`
		: `<rect width="${size}" height="${size}" fill="${c('chassis')}"/>`;
	return (
		`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">\n` +
		`${square}\n` +
		`<g transform="translate(${x} ${y}) scale(${scale})">\n` +
		MARK.map((s) => `${shapeSvg(s, c)}\n`).join('') +
		'</g>\n' +
		'</svg>\n'
	);
}

// --- The rasteriser. ---------------------------------------------------------------

/** Inside a rectangle with corners rounded to `r`. */
function inRect({ x, y, w, h, r }, px, py) {
	if (px < x || py < y || px > x + w || py > y + h) return false;
	const cx = Math.max(x + r, Math.min(x + w - r, px));
	const cy = Math.max(y + r, Math.min(y + h - r, py));
	return (px - cx) ** 2 + (py - cy) ** 2 <= r * r;
}

/** Within half a stroke's width of a segment: a stroke with round ends. */
function onLine({ x1, y1, x2, y2, width }, px, py) {
	const dx = x2 - x1;
	const dy = y2 - y1;
	const length = dx * dx + dy * dy;
	const t = length ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / length)) : 0;
	const ex = px - (x1 + t * dx);
	const ey = py - (y1 + t * dy);
	return ex * ex + ey * ey <= (width / 2) ** 2;
}

function inside(shape, px, py) {
	if (shape.type === 'rect') return inRect(shape, px, py);
	if (shape.type === 'circle') return (px - shape.cx) ** 2 + (py - shape.cy) ** 2 <= shape.r ** 2;
	return onLine(shape, px, py);
}

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/**
 * The icon as RGBA, from the same shapes as its SVG: each pixel the mean of its
 * samples' colours. `style` is for the app's icons (swift.js): without
 * `background` the mark stands on nothing, and with `tint` its chassis-coloured
 * details are holes and the rest is that one colour, as iOS's tinted icons ask.
 */
export function rasterise(icon, c, samples = 8, style = { background: true, tint: null }) {
	const { size, radius } = icon;
	const { x, y, scale } = placement(icon);
	// Back to the mark's own box, where the shapes are: each sample is mapped there once.
	const square = { type: 'rect', x: 0, y: 0, w: size, h: size, r: radius };
	const layers = [...MARK]
		.reverse()
		.map((s) => [s, style.tint && s.colour === 'chassis' ? null : rgb(c(style.tint ?? s.colour))]);
	const ground = rgb(c('chassis'));
	const data = new Uint8Array(size * size * 4);
	for (let py = 0; py < size; py++) {
		for (let px = 0; px < size; px++) {
			let r = 0;
			let g = 0;
			let b = 0;
			let a = 0;
			for (let j = 0; j < samples; j++) {
				for (let i = 0; i < samples; i++) {
					const sx = px + (i + 0.5) / samples;
					const sy = py + (j + 0.5) / samples;
					if (!inRect(square, sx, sy)) continue;
					const mx = (sx - x) / scale;
					const my = (sy - y) / scale;
					const hit = layers.find(([shape]) => inside(shape, mx, my));
					const colour = hit ? hit[1] : style.background ? ground : null;
					if (!colour) continue;
					r += colour[0];
					g += colour[1];
					b += colour[2];
					a++;
				}
			}
			const at = (py * size + px) * 4;
			if (a) {
				data[at] = Math.round(r / a);
				data[at + 1] = Math.round(g / a);
				data[at + 2] = Math.round(b / a);
			}
			data[at + 3] = Math.round((a * 255) / (samples * samples));
		}
	}
	return { width: size, height: size, data };
}

/** Every icon, by its path under web/: the SVG as text, and each PNG as an RGBA image. */
export function renderIcons(c = colours()) {
	const svgs = new Map();
	const images = new Map();
	for (const [path, icon] of Object.entries(ICONS)) {
		if (path.endsWith('.svg')) svgs.set(path, iconSvg(icon, c));
		else images.set(path, rasterise(icon, c));
	}
	return { svgs, images };
}

/** The page's theme colour (app.html): the chassis. */
export const THEME_COLOR = 'chassis';
