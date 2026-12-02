// @ts-check
import { defineConfig } from 'astro/config';
import node from '@astrojs/node';

// The address people use to reach the site. Behind a proxy (Railway, Caddy,
// nginx), Astro only trusts the forwarded host, https and visitor IP once it's
// listed here; the sign-in lockout uses that IP. This is read at build time, so
// links people are sent are built separately, at run time (publicUrl in lib/site.ts).
// Railway provides RAILWAY_PUBLIC_DOMAIN; SITE_URL covers a custom domain.
const sites = [
	process.env.SITE_URL,
	process.env.RAILWAY_PUBLIC_DOMAIN && `https://${process.env.RAILWAY_PUBLIC_DOMAIN}`,
]
	.filter((s) => !!s)
	.map((s) => new URL(String(s)));

// https://astro.build/config
export default defineConfig({
	output: 'server',
	adapter: node({ mode: 'standalone' }),
	security: {
		allowedDomains: sites.map((u) => ({ hostname: u.hostname, protocol: u.protocol.replace(':', '') })),
	},
});
