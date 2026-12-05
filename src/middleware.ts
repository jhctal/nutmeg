import type { APIContext, MiddlewareNext } from 'astro';
import { defineMiddleware } from 'astro:middleware';
import { SESSION_COOKIE, isAdmin, sessionUser } from './lib/auth';
import { get } from './lib/db';

const PUBLIC_PATHS = ['/login', '/setup', '/recover', '/invite/', '/reset/'];

// Once someone has signed up the app is set up for good, so cache it.
let setUp = false;
const isSetUp = () => (setUp ||= !!get('SELECT 1 FROM users LIMIT 1'));

const SECURITY_HEADERS = {
	// Invite and reset links carry their token in the path, so never send it to other sites.
	'Referrer-Policy': 'same-origin',
	// Nobody else's site can show these pages in a frame (clickjacking).
	'Content-Security-Policy': "frame-ancestors 'none'",
	'X-Frame-Options': 'DENY',
	'X-Content-Type-Options': 'nosniff',
};

export const onRequest = defineMiddleware(async (ctx, next) => {
	const response = await route(ctx, next);
	for (const [name, value] of Object.entries(SECURITY_HEADERS)) response.headers.set(name, value);
	return response;
});

function route(ctx: APIContext, next: MiddlewareNext): Response | Promise<Response> {
	const path = ctx.url.pathname;
	const token = ctx.cookies.get(SESSION_COOKIE)?.value;
	const user = token ? sessionUser(token) : null;
	ctx.locals.user = user;

	if (!isSetUp()) return path === '/setup' ? next() : ctx.redirect('/setup');

	if (!user && !PUBLIC_PATHS.some((p) => path === p || path.startsWith(p))) {
		if (path.startsWith('/api/')) return new Response('Unauthorized', { status: 401 });
		const back = path === '/' ? '' : `?next=${encodeURIComponent(path + ctx.url.search)}`;
		return ctx.redirect(`/login${back}`);
	}

	if (path.startsWith('/admin') && !(user && isAdmin(user.role))) {
		return new Response('Forbidden', { status: 403 });
	}

	return next();
}
