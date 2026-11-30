// The iPhone and iPad app's look (D-10): from P4.1, `pnpm art` also writes the
// app's tokens (Tokens.swift, from theme.css and contrast.ts), its art
// (ArtLibrary.swift, each sprite read back into shapes the app draws natively)
// and its asset catalog (the icon in iOS's default, dark and tinted styles),
// from the same sources as the site, so the two never drift. Until the Xcode
// project exists (P4.1) there is nothing to write, and this returns no files.

/** The app's Swift sources, by path under web/ (none before P4.1). */
export function renderSwift() {
	return new Map();
}
