// The pairs of colours the site's contrast is measured on (theme.spec.ts, P0.5), by
// palette name. The iPhone and iPad app will measure the same pairs on its own
// tokens (P4.1), which `pnpm art` writes from this file (scripts/art/swift.js).

/** Where the pages put text: the well, the chassis (the page), panels, and raised panels and keys. */
export const SURFACES = ['well', 'chassis', 'panel', 'raised'];

/** Every colour text is set in on those surfaces (4.5:1). */
export const TEXT = [
	'paper',
	'paper-dim',
	'mist',
	'haze',
	'amber',
	'amber-light',
	'signal',
	'transmit',
	'blue-light',
	'violet-light'
];

/** Text on a colour of its own: key faces, tags and lamps' labels (4.5:1). */
export const LABELS: [string, string][] = [
	['paper', 'raised'],
	['well', 'amber'],
	['well', 'amber-light'],
	['well', 'signal'],
	['white', 'transmit-dark'],
	['white', 'signal-dark'],
	['well', 'paper'],
	['amber-light', 'amber-deep'],
	['signal', 'signal-deep'],
	['transmit', 'transmit-deep']
];

/** Controls and their states against what they sit on (3:1): edges, faces, lamps and focus. */
export const CONTROLS: [string, string][] = [
	['bezel', 'well'],
	['bezel', 'chassis'],
	['bezel', 'panel'],
	['bezel', 'raised'],
	['amber', 'chassis'],
	['amber', 'panel'],
	['amber', 'raised'],
	['amber', 'well'],
	['signal', 'well'],
	['signal', 'chassis'],
	['transmit', 'well'],
	['transmit', 'chassis'],
	['transmit-dark', 'chassis'],
	['transmit-dark', 'panel'],
	['signal-dark', 'chassis'],
	['signal-dark', 'panel']
];
