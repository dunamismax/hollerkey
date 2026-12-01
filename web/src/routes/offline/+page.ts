// The offline notice (P3.5): what the installed app shows when a page cannot
// be reached. Rendered on the server with no script at all, so the service
// worker can keep it, with its stylesheet, and show it with no network.
export const ssr = true;
export const csr = false;
