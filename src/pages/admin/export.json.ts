import type { APIRoute } from 'astro';
import { all } from '../../lib/db';

export const GET: APIRoute = ({ locals }) => {
	if (locals.user?.role !== 'superadmin') return new Response('Forbidden', { status: 403 });
	const body = {
		exportedAt: new Date().toISOString(),
		people: all('SELECT * FROM people ORDER BY id'),
		parentChild: all('SELECT * FROM parent_child'),
		partnerships: all('SELECT * FROM partnerships'),
		changes: all('SELECT * FROM changes ORDER BY id'),
	};
	return new Response(JSON.stringify(body, null, 2), {
		headers: {
			'Content-Type': 'application/json',
			'Content-Disposition': `attachment; filename="nutmeg-${body.exportedAt.slice(0, 10)}.json"`,
		},
	});
};
