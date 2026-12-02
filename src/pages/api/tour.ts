import type { APIRoute } from 'astro';
import { run } from '../../lib/db';

/** Records that the signed-in user has seen the guided tour, so it doesn't start by itself again. */
export const POST: APIRoute = ({ locals }) => {
	run("UPDATE users SET toured_at = datetime('now') WHERE id = ?", locals.user!.id);
	return new Response(null, { status: 204 });
};
