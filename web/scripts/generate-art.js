// Writes the site's art (P0.5): the interface sprites (scripts/art/ui.js), the
// site's icons (scripts/art/icons.js) and the iPhone and iPad app's tokens, art,
// icons and colours (scripts/art/swift.js, P4.1), and removes any sprite it no
// longer makes. With --preview DIR it also writes a page there for review
// (art.html): every sprite at 1x and 2x on each surface, and the icons, to open
// in a browser at each density. Keep DIR outside the repository.
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { renderIcons } from './art/icons.js';
import { colours } from './art/palette.js';
import { encodePng } from './art/png.js';
import { renderAssets, renderSwift } from './art/swift.js';
import { DIR, renderUi } from './art/ui.js';

const WEB = resolve(import.meta.dirname, '..');
const ui = renderUi();
const icons = renderIcons();
const swift = renderSwift();
const assets = renderAssets();
const files = new Map([
	...ui,
	...icons.svgs,
	...[...icons.images].map(([path, image]) => [path, encodePng(image)]),
	...swift,
	...assets.text,
	...[...assets.images].map(([path, image]) => [path, encodePng(image)])
]);
for (const [path, bytes] of files) {
	const target = resolve(WEB, path);
	mkdirSync(dirname(target), { recursive: true });
	writeFileSync(target, bytes);
}
console.log(`Wrote ${files.size} files.`);

// The sprites are named by their stylesheet, so nothing else may stay beside them.
for (const entry of readdirSync(resolve(WEB, DIR), { withFileTypes: true })) {
	const path = relative(WEB, resolve(entry.parentPath, entry.name));
	if (entry.isFile() && !files.has(path)) {
		rmSync(resolve(WEB, path));
		console.log(`Removed ${path}`);
	}
}

const at = process.argv.indexOf('--preview');
if (at > 0) {
	const dir = resolve(process.argv[at + 1] ?? '.');
	const artDir = resolve(dir, 'art');
	mkdirSync(artDir, { recursive: true });
	const c = colours();
	const sprites = [...ui.keys()]
		.map((path) => {
			const name = path.split('/').pop();
			const svg = ui.get(path);
			writeFileSync(resolve(artDir, name), svg);
			const [, w, h] = svg.match(/width="(\d+)" height="(\d+)"/);
			return [1, 2]
				.map((k) => `<img src="art/${name}" width="${w * k}" height="${h * k}" alt="${name}">`)
				.join('');
		})
		.join('');
	const iconImages = [...icons.images.keys()]
		.map((path) => {
			const name = path.split('/').pop();
			writeFileSync(resolve(artDir, name), encodePng(icons.images.get(path)));
			return `<img src="art/${name}" width="96" height="96" alt="${name}">`;
		})
		.join('');
	const surfaces = ['well', 'chassis', 'panel', 'raised']
		.map((s) => `<section style="background:${c(s)}"><h2>${s}</h2><div>${sprites}</div></section>`)
		.join('');
	writeFileSync(
		resolve(dir, 'art.html'),
		`<!doctype html><meta charset="utf-8"><title>HollerKey art</title><style>body{margin:0;color:${c('paper')};font:13px system-ui;background:${c('chassis')}}section{padding:12px}div{display:flex;flex-wrap:wrap;gap:8px;align-items:center}h2{font-size:13px;margin:0 0 8px}</style><body>${surfaces}<section><h2>icons</h2><div>${iconImages}</div></section>`
	);
	console.log(`Preview in ${dir}`);
}
