// The site's public pages (P3.5, ported from RiverMind's pages.ts): what each
// is called, what it says it is, and where it lives for good. Every public page
// takes its title, description and social card from here (`PageMeta.svelte`,
// or `hooks.server.ts` for the console, which renders in the browser alone),
// and the sitemap lists exactly these. An invite's page (`/r/<code>`) is never
// one of them: it answers `noindex` with a preview that names no room.

/** Where the site lives: canonical addresses and social cards name it, whatever host served the page. */
export const SITE_URL = 'https://hollerkey.com';

/** The site's name, as titles and social cards end. */
export const SITE_NAME = 'HollerKey';

/** The social card's image (`pnpm art` draws it), and its size. */
export const SOCIAL_CARD = { path: '/icons/icon-512.png', width: 512, height: 512 } as const;

export interface PublicPage {
	path: string;
	/** The page's own title, before “· HollerKey”. */
	title: string;
	/** What a search result or a shared link says under the title. */
	description: string;
	/** Its name in the public pages' links, where it has one. */
	link?: string;
}

/** Every public page, the console first. */
export const PUBLIC_PAGES = [
	{
		path: '/',
		title: 'Free encrypted walkie-talkie and voice rooms',
		description:
			'A free, anonymous, end-to-end encrypted internet walkie-talkie, voice call and group meeting. No sign-up, no text chat, no tracking: open a channel and talk.'
	},
	{
		path: '/how-it-works',
		title: 'How it works',
		description:
			'How HollerKey works: Walkie-Talkie channels, calls and meetings, invites by link, spoken code or QR code, and rooms that vanish when they empty.',
		link: 'How it works'
	},
	{
		path: '/security',
		title: 'Security',
		description:
			'How HollerKey encrypts every word end to end with SFrame and MLS, what the server can and cannot see, the room secret and the safety code, and how to check the code a release serves.',
		link: 'Security'
	},
	{
		path: '/self-host',
		title: 'Run your own',
		description:
			'HollerKey is free software you can run on a server of your own, and the iPhone app connects to any HollerKey server you name.',
		link: 'Self-host'
	},
	{
		path: '/privacy',
		title: 'Privacy',
		description:
			'What HollerKey keeps about you, in the browser and in the iPhone app, for how long, and how to erase it: no accounts, no recordings, no ads and no trackers.',
		link: 'Privacy'
	},
	{
		path: '/terms',
		title: 'Terms',
		description:
			'The terms of HollerKey: free software, as it is; voice for adults; how reports and suspensions work.',
		link: 'Terms'
	},
	{
		path: '/support',
		title: 'Support',
		description:
			'Help with HollerKey: joining a room, the microphone, voice that will not connect, the safety code, the iPhone app, and how to report a problem.',
		link: 'Support'
	}
] as const satisfies readonly PublicPage[];

export type PublicPath = (typeof PUBLIC_PAGES)[number]['path'];

/** A public page's entry. */
export function publicPage(path: PublicPath): PublicPage {
	return PUBLIC_PAGES.find((page) => page.path === path)!;
}

/** The public pages as each links the others at its foot. */
export const PAGE_LINKS = PUBLIC_PAGES.filter(
	(page): page is (typeof PUBLIC_PAGES)[number] & { link: string } => 'link' in page
);

/** The full title a page shows in a tab and a search result. */
export function fullTitle(page: PublicPage): string {
	return `${page.title} · ${SITE_NAME}`;
}

/** The sitemap: every public page, by its canonical address. */
export function sitemap(): string {
	const urls = PUBLIC_PAGES.map((page) => `\t<url><loc>${SITE_URL}${page.path}</loc></url>`);
	return (
		'<?xml version="1.0" encoding="UTF-8"?>\n' +
		'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
		urls.join('\n') +
		'\n</urlset>\n'
	);
}

/** One element of a page's head: a `<meta>` by name or property, or the canonical `<link>`. */
export type HeadTag =
	{ kind: 'name' | 'property'; key: string; content: string } | { kind: 'canonical'; href: string };

/** The head's metadata for a page: its description, canonical address and social card. */
export function headTags(page: PublicPage): HeadTag[] {
	const title = fullTitle(page);
	const url = `${SITE_URL}${page.path}`;
	return [
		{ kind: 'name', key: 'description', content: page.description },
		{ kind: 'property', key: 'og:type', content: 'website' },
		{ kind: 'property', key: 'og:site_name', content: SITE_NAME },
		{ kind: 'property', key: 'og:title', content: title },
		{ kind: 'property', key: 'og:description', content: page.description },
		{ kind: 'property', key: 'og:url', content: url },
		{ kind: 'property', key: 'og:image', content: `${SITE_URL}${SOCIAL_CARD.path}` },
		{ kind: 'property', key: 'og:image:width', content: String(SOCIAL_CARD.width) },
		{ kind: 'property', key: 'og:image:height', content: String(SOCIAL_CARD.height) },
		{ kind: 'property', key: 'og:image:alt', content: 'The HollerKey mark' },
		{ kind: 'name', key: 'twitter:card', content: 'summary' },
		{ kind: 'name', key: 'twitter:title', content: title },
		{ kind: 'name', key: 'twitter:description', content: page.description },
		{ kind: 'canonical', href: url }
	];
}

/** Escapes text for an HTML attribute. */
function attribute(text: string): string {
	return text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

/** `headTags` as HTML, for a page the server writes them into. */
export function headHtml(tags: HeadTag[]): string {
	return tags
		.map((tag) =>
			tag.kind === 'canonical'
				? `<link rel="canonical" href="${attribute(tag.href)}" />`
				: `<meta ${tag.kind}="${tag.key}" content="${attribute(tag.content)}" />`
		)
		.join('');
}

/** The console's head, which the server writes: its script never runs in a link preview. */
export function consoleHead(): string {
	const page = publicPage('/');
	return `<title>${fullTitle(page)}</title>${headHtml(headTags(page))}`;
}
