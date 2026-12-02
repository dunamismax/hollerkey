// The site's tokens and kit (P0.5): every palette name has one value, every
// pair of text and background the pages use meets WCAG 2.2 AA, controls and the
// focus ring stand out from what they sit on, and the kit draws in CSS alone
// and never loops by moving.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { CONTROLS, LABELS, SURFACES, TEXT } from './contrast.ts';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const theme = read('./theme.css');
const kitCss = read('./kit.css');

const named = [...theme.matchAll(/--color-([a-z-]+): (#[0-9a-f]{6});/g)];
const PALETTE = new Map(named.map(([, n, h]) => [n, h]));

/** WCAG 2.2 relative luminance of an sRGB colour. */
function luminance(hex: string): number {
	const [r, g, b] = [1, 3, 5].map((i) => {
		const c = parseInt(hex.slice(i, i + 2), 16) / 255;
		return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The contrast ratio of two colours, by palette name. */
function contrast(a: string, b: string): number {
	const [x, y] = [a, b].map((name) => {
		const hex = PALETTE.get(name);
		if (!hex) throw new Error(`no colour ${name}`);
		return luminance(hex);
	});
	return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

describe('the palette', () => {
	test('names each colour once, as a hex value, and every name the pages use', () => {
		expect(PALETTE.size).toBe(named.length);
		expect(theme.match(/--color-[a-z-]+:/g)).toHaveLength(named.length);
		for (const name of new Set([...SURFACES, ...TEXT, ...LABELS.flat(), ...CONTROLS.flat()]))
			expect(PALETTE.has(name), name).toBe(true);
	});

	test('meets 4.5:1 for every text colour on every surface the pages use', () => {
		for (const text of TEXT)
			for (const surface of SURFACES)
				expect(contrast(text, surface), `${text} on ${surface}`).toBeGreaterThanOrEqual(4.5);
		for (const [text, surface] of LABELS)
			expect(contrast(text, surface), `${text} on ${surface}`).toBeGreaterThanOrEqual(4.5);
	});

	test('meets 3:1 for controls, lamps and focus', () => {
		for (const [control, surface] of CONTROLS)
			expect(contrast(control, surface), `${control} on ${surface}`).toBeGreaterThanOrEqual(3);
	});

	test('keeps the three lamp colours apart: standby, receive and transmit', () => {
		const hues = ['amber', 'signal', 'transmit'].map((name) => {
			const hex = PALETTE.get(name)!;
			const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
			const max = Math.max(r, g, b);
			const d = max - Math.min(r, g, b);
			const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
			return (h * 60 + 360) % 360;
		});
		for (let i = 0; i < hues.length; i++)
			for (let j = i + 1; j < hues.length; j++) {
				const apart = Math.abs(hues[i] - hues[j]);
				expect(Math.min(apart, 360 - apart)).toBeGreaterThanOrEqual(25);
			}
	});
});

describe('the theme and the kit', () => {
	const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');
	const tokens = strip(theme);
	const kit = strip(kitCss);

	test('draw without image files, a font file or stepped motion', () => {
		for (const css of [tokens, kit]) {
			expect(css).not.toMatch(/url\(|@font-face/);
			expect(css).not.toMatch(/pixelated|crisp-edges/);
			expect(css).not.toMatch(/steps\(/);
			expect(css).not.toMatch(/border-image/);
		}
	});

	test('never loop by moving: an endless animation changes colour, opacity or a shadow', () => {
		const loops = [...tokens.matchAll(/--animate-[a-z-]+: ([a-z-]+) [^;]*infinite;/g)].map(
			([, name]) => name
		);
		expect(loops.sort()).toEqual(['blink', 'glow', 'speak']);
		for (const name of loops) {
			const frames = new RegExp(`@keyframes ${name} \\{([\\s\\S]*?)\\n\\t\\}`).exec(tokens)?.[1];
			expect(frames, name).toBeTruthy();
			expect(frames).not.toMatch(
				/transform|translate|scale|rotate|margin|inset|top|left|width|height/
			);
		}
		// The kit animates only with the theme's animations, and never moves a key when pressed.
		expect(kit).not.toMatch(/@keyframes/);
		expect(kit).not.toMatch(/(^|[^-])transform:|translate\(|scale\(|rotate\(/m);
	});

	test('have the text sizes, the spacing step, the fonts and every kit class', () => {
		expect(tokens.match(/@theme[^{]*\{/g)).toEqual(['@theme static {']);
		expect(tokens.indexOf('--*: initial;')).toBeLessThan(tokens.indexOf('--color-'));
		expect(tokens).toMatch('--spacing: 4px;');
		for (const [name, value] of [
			['sm', '40rem'],
			['md', '48rem'],
			['lg', '64rem']
		]) {
			const decl = `--breakpoint-${name}: ${value};`;
			expect(tokens).toContain(decl);
			expect(tokens.indexOf('--*: initial;')).toBeLessThan(tokens.indexOf(decl));
		}
		for (const size of ['xs', 's', 'm', 'l', 'xl', 'xxl'])
			expect(tokens).toMatch(`--text-${size}: `);
		for (const name of ['--font-sans', '--font-mono', '--text-shadow-ink'])
			expect(tokens).toMatch(`${name}:`);
		for (const kitClass of [
			'.sprite',
			'.glyph',
			'.glyph.small',
			'.mark',
			'.ui-panel',
			'.ui-raised',
			'.ui-well',
			'.ui-amber',
			'.ui-alert',
			'.ui-btn',
			'.ui-btn.amber',
			'.ui-btn.signal',
			'.ui-btn.transmit',
			'.ui-btn.small',
			'.ui-btn.choice',
			'.ui-ptt',
			".ui-ptt[data-state='tx']",
			".ui-ptt[data-state='rx']",
			".ui-ptt[data-state='busy']",
			'.ui-ptt.compact',
			'.ui-lamp',
			'.ui-lamp.standby',
			'.ui-lamp.rx',
			'.ui-lamp.tx',
			'.ui-lamp.busy',
			'.ui-lamp.lit',
			'.ui-meter',
			'.ui-lcd',
			'.ui-tag',
			'.ui-speaking',
			'.ui-field',
			'select.ui-field',
			'input.ui-range',
			'.ui-kbd'
		])
			expect(kit).toContain(kitClass);
	});

	test('gives the push-to-talk key a fixed size that no state changes', () => {
		const rules = [...kit.matchAll(/([^{}]*\.ui-ptt[^{}]*)\{([^}]*)\}/g)];
		const base = rules.find(([, selector]) => selector.trim() === '.ui-ptt')?.[2] ?? '';
		expect(base).toMatch(/width: calc\(44 \* var\(--spacing\)\)/);
		expect(base).toMatch(/height: calc\(44 \* var\(--spacing\)\)/);
		for (const [, selector, body] of rules) {
			if (/compact/.test(selector) || selector.trim() === '.ui-ptt') continue;
			expect(body, selector).not.toMatch(/(^|[^-])(width|height|padding|margin|border-width):/);
		}
	});
});
