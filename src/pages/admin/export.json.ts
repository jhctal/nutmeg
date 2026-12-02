import type { APIRoute } from 'astro';
import { exportBackup } from '../../lib/backup';

export const GET: APIRoute = ({ locals }) => {
	if (locals.user?.role !== 'superadmin') return new Response('Forbidden', { status: 403 });
	const body = exportBackup();
	return new Response(JSON.stringify(body, null, 2), {
		headers: {
			'Content-Type': 'application/json',
			'Content-Disposition': `attachment; filename="nutmeg-${body.exportedAt.slice(0, 10)}.json"`,
		},
	});
};
