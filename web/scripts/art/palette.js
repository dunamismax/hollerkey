// The palette, read from the theme (src/styles/theme.css, P0.5): every colour
// the art draws with is a theme colour, by name, so the art and the pages
// never drift apart.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const THEME = resolve(import.meta.dirname, '../../src/styles/theme.css');

/** Every `--color-<name>: #rrggbb;` in the theme, by name. */
export function readPalette(path = THEME) {
	const css = readFileSync(path, 'utf8');
	return new Map(
		[...css.matchAll(/--color-([a-z-]+): (#[0-9a-f]{6});/g)].map(([, n, h]) => [n, h])
	);
}

/** A lookup that fails on a name the palette does not have. */
export function colours(palette = readPalette()) {
	return (name) => {
		const hex = palette.get(name);
		if (!hex) throw new Error(`no colour ${name}`);
		return hex;
	};
}
