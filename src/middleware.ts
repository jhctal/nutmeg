import { defineMiddleware } from 'astro:middleware';
import { SESSION_COOKIE, isAdmin, sessionUser } from './lib/auth';
import { get } from './lib/db';

const PUBLIC_PATHS = ['/login', '/setup', '/recover', '/invite/', '/reset/'];

// Once someone has signed up the app is set up for good, so cache it.
let setUp = false;
const isSetUp = () => (setUp ||= !!get('SELECT 1 FROM users LIMIT 1'));

export const onRequest = defineMiddleware((ctx, next) => {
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
});
