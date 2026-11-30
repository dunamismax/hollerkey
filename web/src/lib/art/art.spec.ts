// The site's art (P0.5): the committed files are exactly what the generators
// draw, each SVG is well-formed XML with nothing in it but drawing (no script,
// style, text or external reference), every colour is on the palette, every
// sprite class has its file at the kit's size and every file its class, and the
// icons are the mark on the chassis.
import { readFileSync, readdirSync } from 'node:fs';
import { relative } from 'node:path';
import { expect, test } from 'vitest';

type Raster = { width: number; height: number; data: Uint8Array };
type Icon = { size: number; radius: number; fill: number };

// The generators are plain JavaScript, loaded by URL so svelte-check does not type-check them.
const load = async <T>(path: string) =>
	(await import(
		/* @vite-ignore */ new URL(`../../../scripts/art/${path}`, import.meta.url).href
	)) as T;
const ui = await load<{
	renderUi: () => Map<string, string>;
	DIR: string;
	GLYPHS: Record<string, unknown>;
}>('ui.js');
const icons = await load<{
	renderIcons: () => { svgs: Map<string, string>; images: Map<string, Raster> };
	ICONS: Record<string, Icon>;
	placement: (icon: Icon) => { x: number; y: number; scale: number };
	THEME_COLOR: string;
}>('icons.js');
const { readPalette } = await load<{ readPalette: () => Map<string, string> }>('palette.js');
const { decodePng } = await load<{ decodePng: (png: Uint8Array) => Raster }>('png.js');
const swift = await load<{
	renderSwift: () => Map<string, string>;
	renderAssets: () => { text: Map<string, string>; images: Map<string, Raster> };
	artPieces: () => { name: string }[];
}>('swift.js');

const WEB = new URL('../../../', import.meta.url);
const sprites = ui.renderUi();
const { svgs, images } = icons.renderIcons();
const palette = readPalette();
const read = (path: string) => readFileSync(new URL(path, WEB), 'utf8');

/**
 * A strict check of the little XML the art uses: elements with quoted
 * attributes, whitespace between them, every element closed in order, one
 * root. Throws on anything else; returns the elements' names in order.
 */
function checkXml(text: string): string[] {
	const stack: string[] = [];
	const names: string[] = [];
	let roots = 0;
	const token = /<(\/?)([A-Za-z][\w:-]*)((?:\s+[\w:-]+="[^"<]*")*)\s*(\/?)>|([^<]+)|(<)/g;
	for (const m of text.matchAll(token)) {
		const [, closing, name, , selfClosing, chars, stray] = m;
		if (stray) throw new Error(`stray < at ${m.index}`);
		if (chars !== undefined) {
			if (chars.trim()) throw new Error(`text in the art: ${chars.trim().slice(0, 20)}`);
			continue;
		}
		if (closing) {
			if (stack.pop() !== name) throw new Error(`</${name}> closes the wrong element`);
			continue;
		}
		if (stack.length === 0) roots++;
		names.push(name);
		if (!selfClosing) stack.push(name);
	}
	if (stack.length) throw new Error(`unclosed ${stack.join(', ')}`);
	if (roots !== 1) throw new Error(`${roots} root elements`);
	return names;
}

test('the committed sprites match their generator, and nothing else is beside them', () => {
	for (const [path, svg] of sprites) expect(read(path), `${path} is stale: run pnpm art`).toBe(svg);
	const committed = readdirSync(new URL(`${ui.DIR}/`, WEB), { withFileTypes: true })
		.filter((entry) => entry.isFile() && !entry.name.endsWith('.ts'))
		.map((entry) => relative(WEB.pathname, `${entry.parentPath}/${entry.name}`));
	expect(committed.sort()).toEqual([...sprites.keys()].sort());
});

test('every SVG is well-formed drawing alone, on the palette', () => {
	const allowed = new Set(['svg', 'g', 'path', 'rect', 'circle']);
	const colours = new Set(palette.values());
	for (const [path, svg] of [...sprites, ...svgs]) {
		const names = checkXml(svg);
		expect(names[0], path).toBe('svg');
		for (const name of names) expect(allowed.has(name), `${path}: <${name}>`).toBe(true);
		expect(svg, path).not.toMatch(/<script|<style|style=|href|url\(|@import|<image|foreignObject/i);
		expect(svg, path).not.toMatch(/\son\w+=/i);
		// The namespace is the only address in a file, and it is never fetched.
		expect(svg.match(/https?:\/\/[^"]*/g), path).toEqual(['http://www.w3.org/2000/svg']);
		for (const hex of svg.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [])
			expect(colours.has(hex), `${path}: ${hex} is off the palette`).toBe(true);
	}
});

test('every sprite class has its file at the kit size, and every file its class', () => {
	const css = read('src/styles/sprites.css');
	const classes = new Map(
		[
			...css.matchAll(
				/^\.([a-z-]+) \{\n\tbackground-image: url\('\.\.\/lib\/art\/ui\/([a-z-]+\.svg)'\);/gm
			)
		].map(([, name, file]) => [name, `${ui.DIR}/${file}`])
	);
	expect([...classes.values()].sort()).toEqual([...sprites.keys()].sort());
	for (const [name, path] of classes) {
		const size = name === 'mark' ? 32 : 24;
		expect(sprites.get(path), name).toMatch(
			new RegExp(`^<svg [^>]*width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"`)
		);
		expect(
			name === 'mark' || name === `glyph-${path.split('/glyph-').pop()?.replace('.svg', '')}`
		).toBe(true);
	}
	expect(Object.keys(ui.GLYPHS).length).toBe(classes.size - 1);
});

test('the icons are the mark on the chassis, and the page names them', () => {
	for (const [path, svg] of svgs) expect(read(path), `${path} is stale: run pnpm art`).toBe(svg);
	const rgba = (name: string) => {
		const hex = palette.get(name)!;
		return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).concat(255);
	};
	for (const [path, image] of images) {
		const committed = decodePng(new Uint8Array(readFileSync(new URL(path, WEB))));
		expect(committed, `${path} is stale: run pnpm art`).toEqual(image);
		const icon = icons.ICONS[path];
		expect([image.width, image.height]).toEqual([icon.size, icon.size]);
		const at = (x: number, y: number) => [
			...image.data.subarray((y * icon.size + x) * 4, (y * icon.size + x) * 4 + 4)
		];
		// Nothing in a rounded corner, the chassis at the top edge, and amber in the radio's body.
		expect(at(0, 0)).toEqual(icon.radius ? [0, 0, 0, 0] : rgba('chassis'));
		expect(at(icon.size >> 1, 0)).toEqual(rgba('chassis'));
		if (icon.size >= 180) {
			const { x, y, scale } = icons.placement(icon);
			expect(at(Math.floor(x + 21 * scale), Math.floor(y + 18.5 * scale))).toEqual(rgba('amber'));
		}
	}
	// A maskable icon keeps the mark in the middle: its outer fifth on each side is the chassis.
	const maskable = images.get('static/icons/icon-maskable-512.png')!;
	for (let i = 0; i < maskable.data.length; i += 4) {
		const p = i / 4;
		const [x, y] = [p % 512, Math.floor(p / 512)];
		if (Math.min(x, y, 511 - x, 511 - y) < 102)
			expect([...maskable.data.subarray(i, i + 4)]).toEqual(rgba('chassis'));
	}
	// The page's head: the SVG first, the PNG for browsers without SVG icons, the
	// home-screen icon, and a theme colour that is the palette's chassis.
	const head = read('src/app.html');
	expect(head).toContain(
		'<link rel="icon" type="image/svg+xml" href="%sveltekit.assets%/favicon.svg" />'
	);
	expect(head).toContain(
		'<link rel="icon" type="image/png" sizes="48x48" href="%sveltekit.assets%/favicon.png" />'
	);
	expect(head).toContain(
		'<link rel="apple-touch-icon" href="%sveltekit.assets%/apple-touch-icon.png" />'
	);
	expect(head).toContain(`<meta name="theme-color" content="${palette.get(icons.THEME_COLOR)}" />`);
}, 60_000);

test('the app’s tokens, art and asset catalog are what the generators write (P4.1)', () => {
	const files = swift.renderSwift();
	expect([...files.keys()].map((path) => path.split('/').pop())).toEqual([
		'Tokens.swift',
		'ArtLibrary.swift'
	]);
	for (const [path, text] of files)
		expect(read(path) === text, `${path} is stale: run pnpm art`).toBe(true);
	// Every sprite of the site is a piece of the app's library, by its file's name.
	expect(
		swift
			.artPieces()
			.map((piece) => piece.name)
			.sort()
	).toEqual(
		[...sprites.keys()]
			.map((path) =>
				path
					.split('/')
					.pop()!
					.replace(/\.svg$/, '')
					.replace(/^glyph-/, '')
			)
			.sort()
	);
	const assets = swift.renderAssets();
	for (const [path, text] of assets.text)
		expect(read(path), `${path} is stale: run pnpm art`).toBe(text);
	const rgba = (name: string) => [
		...[1, 3, 5].map((i) => parseInt(palette.get(name)!.slice(i, i + 2), 16)),
		255
	];
	for (const [path, image] of assets.images) {
		const committed = decodePng(new Uint8Array(readFileSync(new URL(path, WEB))));
		expect(committed, `${path} is stale: run pnpm art`).toEqual(image);
		expect([image.width, image.height]).toEqual([1024, 1024]);
		const corner = [...image.data.subarray(0, 4)];
		// The icon fills its square with the chassis; the dark and tinted ones stand on nothing.
		expect(corner).toEqual(path.endsWith('/icon.png') ? rgba('chassis') : [0, 0, 0, 0]);
	}
}, 60_000);
