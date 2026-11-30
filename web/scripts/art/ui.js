// The site's interface art (P0.5): a hand-drawn SVG for every sprite, at the
// size the kit gives it (kit.css), in CSS pixels. The glyphs are 24 × 24 paper
// strokes, 1.75 wide with round ends, on a transparent ground, so they read on
// any surface of the kit; a glyph that says "off" crosses itself out in
// transmit crimson. The mark is the HollerKey radio, 32 × 32. sprites.css puts
// each behind its class. Every colour comes from the palette in theme.css, and
// nothing in a file is text.
import { colours } from './palette.js';

export const DIR = 'src/lib/art/ui';

/** The mark's shapes in its 32 × 32 box, topmost last: an amber handheld radio. */
export const MARK = [
	{ type: 'line', x1: 20, y1: 3.5, x2: 20, y2: 9.5, width: 2.2, colour: 'amber' },
	{ type: 'rect', x: 7.2, y: 13, w: 2.8, h: 6.5, r: 1.2, colour: 'amber' },
	{ type: 'rect', x: 9.5, y: 8.5, w: 13, h: 20, r: 3, colour: 'amber' },
	{ type: 'rect', x: 12, y: 11.5, w: 8, h: 5, r: 1.2, colour: 'chassis' },
	{ type: 'circle', cx: 14.5, cy: 14, r: 1.1, colour: 'signal' },
	{ type: 'line', x1: 12.8, y1: 20.5, x2: 19.2, y2: 20.5, width: 1.4, colour: 'chassis' },
	{ type: 'line', x1: 12.8, y1: 23, x2: 19.2, y2: 23, width: 1.4, colour: 'chassis' },
	{ type: 'line', x1: 12.8, y1: 25.5, x2: 19.2, y2: 25.5, width: 1.4, colour: 'chassis' }
];

const round = (n) => Number(n.toFixed(3));

/** One of the mark's shapes as SVG. */
export function shapeSvg(shape, c) {
	switch (shape.type) {
		case 'rect':
			return `<rect x="${shape.x}" y="${shape.y}" width="${shape.w}" height="${shape.h}" rx="${shape.r}" fill="${c(shape.colour)}"/>`;
		case 'circle':
			return `<circle cx="${shape.cx}" cy="${shape.cy}" r="${shape.r}" fill="${c(shape.colour)}"/>`;
		case 'line':
			return `<path d="M${shape.x1} ${shape.y1}L${shape.x2} ${shape.y2}" stroke="${c(shape.colour)}" stroke-width="${shape.width}" stroke-linecap="round"/>`;
		default:
			throw new Error(`unknown shape ${shape.type}`);
	}
}

/** The box the mark's shapes cover, strokes and their round ends included. */
export function markBounds(shapes = MARK) {
	const boxes = shapes.map((s) => {
		if (s.type === 'rect') return [s.x, s.y, s.x + s.w, s.y + s.h];
		if (s.type === 'circle') return [s.cx - s.r, s.cy - s.r, s.cx + s.r, s.cy + s.r];
		const h = s.width / 2;
		return [
			Math.min(s.x1, s.x2) - h,
			Math.min(s.y1, s.y2) - h,
			Math.max(s.x1, s.x2) + h,
			Math.max(s.y1, s.y2) + h
		];
	});
	return [0, 1, 2, 3].map((k) =>
		round(k < 2 ? Math.min(...boxes.map((b) => b[k])) : Math.max(...boxes.map((b) => b[k])))
	);
}

function svg(width, height, body) {
	return (
		`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">\n` +
		body.map((line) => `${line}\n`).join('') +
		'</svg>\n'
	);
}

/** A glyph: paper strokes, and any extra elements as given. */
function glyph(c, paths, extra = []) {
	return svg(24, 24, [
		`<g fill="none" stroke="${c('paper')}" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">`,
		...paths.map((d) => `<path d="${d}"/>`),
		'</g>',
		...extra
	]);
}

/** The slash across a glyph that is off: crimson over a chassis gap, so it reads on any ground. */
const slash = (c) => [
	`<path d="M4 4L20 20" stroke="${c('chassis')}" stroke-width="4" stroke-linecap="round"/>`,
	`<path d="M4 4L20 20" stroke="${c('transmit')}" stroke-width="1.75" stroke-linecap="round"/>`
];

const MIC = [
	'M9 6a3 3 0 0 1 6 0v5a3 3 0 0 1-6 0z',
	'M6 11a6 6 0 0 0 12 0',
	'M12 17v4',
	'M8.5 21h7'
];
const HEADPHONES = [
	'M4.5 15v-3a7.5 7.5 0 0 1 15 0v3',
	'M4.5 14.5h2.5v6h-1a1.5 1.5 0 0 1-1.5-1.5z',
	'M19.5 14.5h-2.5v6h1a1.5 1.5 0 0 0 1.5-1.5z'
];
const RADIO = [
	'M15 3.5v4',
	'M8.5 7.5h7a2 2 0 0 1 2 2v10.5a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2v-10.5a2 2 0 0 1 2-2z',
	'M9.5 10.5h5v3h-5z',
	'M9.5 16.5h5',
	'M9.5 19h5'
];

/** Every glyph, by name: the room's controls and modes (Phase 3 draws them). */
export const GLYPHS = {
	// The three modes (D-4) and Drop a Line (D-5).
	radio: (c) => glyph(c, RADIO),
	call: (c) =>
		glyph(c, [
			'M6 3.5h3l1.5 4.5-2 1.5a10 10 0 0 0 6 6l1.5-2 4.5 1.5v3a1.5 1.5 0 0 1-1.5 1.5A15.5 15.5 0 0 1 4.5 5 1.5 1.5 0 0 1 6 3.5z'
		]),
	meeting: (c) =>
		glyph(c, [
			'M12 5.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5z',
			'M7.5 18.5a4.5 4.5 0 0 1 9 0',
			'M5.5 9a2 2 0 1 1 0 4 2 2 0 0 1 0-4z',
			'M18.5 9a2 2 0 1 1 0 4 2 2 0 0 1 0-4z',
			'M2.5 18a3.5 3.5 0 0 1 4-3.4',
			'M21.5 18a3.5 3.5 0 0 0-4-3.4'
		]),
	line: (c) =>
		glyph(c, [
			'M6 3.5h3l1.5 4.5-2 1.5a10 10 0 0 0 6 6l1.5-2 4.5 1.5v3a1.5 1.5 0 0 1-1.5 1.5A15.5 15.5 0 0 1 4.5 5 1.5 1.5 0 0 1 6 3.5z',
			'M15 3.5a5.5 5.5 0 0 1 5.5 5.5',
			'M15 7a2 2 0 0 1 2 2'
		]),
	// The microphone, deafen, listen-only and the speaker.
	mic: (c) => glyph(c, MIC),
	'mic-off': (c) => glyph(c, MIC, slash(c)),
	listen: (c) => glyph(c, HEADPHONES),
	deafen: (c) => glyph(c, HEADPHONES, slash(c)),
	speaker: (c) =>
		glyph(c, [
			'M4 9.5h3.5l4.5-4v13l-4.5-4H4z',
			'M15.5 9a4 4 0 0 1 0 6',
			'M18 6.5a7.5 7.5 0 0 1 0 11'
		]),
	// A raised hand (meetings).
	hand: (c) =>
		glyph(c, [
			'M8.5 12.5V6.5a1.25 1.25 0 0 1 2.5 0v5',
			'M11 11.5V4.75a1.25 1.25 0 0 1 2.5 0v6.75',
			'M13.5 11.5V5.75a1.25 1.25 0 0 1 2.5 0v6.75',
			'M16 12.5V8.25a1.25 1.25 0 0 1 2.5 0v6.25a6.5 6.5 0 0 1-6.5 6.5h-0.5a5.5 5.5 0 0 1-4.6-2.5l-2.6-4a1.4 1.4 0 0 1 2.2-1.7l1-.5'
		]),
	// Invites: a link, a QR code, a lock for a room secret or a locked room.
	link: (c) =>
		glyph(c, [
			'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1',
			'M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1'
		]),
	qr: (c) =>
		glyph(
			c,
			['M4 4h6v6h-6z', 'M14 4h6v6h-6z', 'M4 14h6v6h-6z'],
			[
				`<g fill="${c('paper')}">`,
				'<rect x="6.25" y="6.25" width="1.5" height="1.5"/>',
				'<rect x="16.25" y="6.25" width="1.5" height="1.5"/>',
				'<rect x="6.25" y="16.25" width="1.5" height="1.5"/>',
				'<rect x="14" y="14" width="2.5" height="2.5"/>',
				'<rect x="17.5" y="17.5" width="2.5" height="2.5"/>',
				'<rect x="17.5" y="14" width="2.5" height="2.5"/>',
				'<rect x="14" y="17.5" width="2.5" height="2.5"/>',
				'</g>'
			]
		),
	lock: (c) =>
		glyph(
			c,
			[
				'M6.5 10.5h11a1.5 1.5 0 0 1 1.5 1.5v7a1.5 1.5 0 0 1-1.5 1.5h-11a1.5 1.5 0 0 1-1.5-1.5v-7a1.5 1.5 0 0 1 1.5-1.5z',
				'M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5'
			],
			[`<circle cx="12" cy="15.5" r="1.4" fill="${c('paper')}"/>`]
		),
	// The safety code (D-2), the signal, settings and burning an identity (D-3).
	shield: (c) =>
		glyph(c, ['M12 3l7 3v5.5c0 4.4-3 8-7 9.5-4-1.5-7-5.1-7-9.5V6z', 'M8.75 12l2.25 2.25 4.25-4.5']),
	signal: (c) =>
		svg(24, 24, [
			`<g fill="${c('paper')}">`,
			'<rect x="4" y="16" width="3" height="4" rx="1"/>',
			'<rect x="8.75" y="12.5" width="3" height="7.5" rx="1"/>',
			'<rect x="13.5" y="8.5" width="3" height="11.5" rx="1"/>',
			'<rect x="18.25" y="4" width="3" height="16" rx="1"/>',
			'</g>'
		]),
	settings: (c) =>
		glyph(
			c,
			['M4 7h16', 'M4 12h16', 'M4 17h16'],
			[
				`<g fill="${c('chassis')}" stroke="${c('paper')}" stroke-width="1.75">`,
				'<circle cx="9" cy="7" r="2"/>',
				'<circle cx="15.5" cy="12" r="2"/>',
				'<circle cx="7.5" cy="17" r="2"/>',
				'</g>'
			]
		),
	burn: (c) =>
		glyph(c, [
			'M12 3c.8 3.4 5.5 5.6 5.5 10.5a5.5 5.5 0 0 1-11 0c0-2.4 1.1-4 2.4-5.3.2 1.8 1.1 2.8 2.4 3.3-.8-2.6-.5-5.6.7-8.5z'
		])
};

/** The mark alone, on a transparent ground, for the header (32 × 32). */
function markSvg(c) {
	return svg(
		32,
		32,
		MARK.map((s) => shapeSvg(s, c))
	);
}

/** Every sprite, by its path under web/, as SVG text. */
export function renderUi(c = colours()) {
	const files = new Map();
	for (const [name, draw] of Object.entries(GLYPHS)) files.set(`${DIR}/glyph-${name}.svg`, draw(c));
	files.set(`${DIR}/mark.svg`, markSvg(c));
	return files;
}
