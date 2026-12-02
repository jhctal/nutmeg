/** Where members can get help with Nutmeg itself (shown on sign-in, account and error pages). */
export const SUPPORT_EMAIL = 'nutmeg.familytree@gmail.com';

/**
 * A full link to a page on this site, for links people copy and send (invites,
 * password resets). Uses the public address read when the server starts, not
 * the request: behind a proxy like Railway's, the request can look like it came
 * to http://localhost:8080. SITE_URL wins (custom domains), then Railway's own domain.
 */
export function publicUrl(path: string, request: URL) {
	const domain = process.env.RAILWAY_PUBLIC_DOMAIN;
	const base = process.env.SITE_URL || (domain ? `https://${domain}` : request.origin);
	return new URL(path, base).href;
}
