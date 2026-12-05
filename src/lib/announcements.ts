import { str } from './forms';
import { KIND_LABELS, type AnnouncementKind } from './notifications';
import { isValidDate } from './people';

export function parseAnnouncementForm(form: FormData) {
	const kind = str(form, 'kind');
	const data = {
		title: str(form, 'title').slice(0, 120),
		body: str(form, 'body').slice(0, 5000),
		kind: (Object.hasOwn(KIND_LABELS, kind) ? kind : 'general') as AnnouncementKind,
		event_date: str(form, 'event_date') || null,
		pinned: form.get('pinned') ? 1 : 0,
	};
	const errors: string[] = [];
	if (!data.title) errors.push('Title is required.');
	if (!data.body) errors.push('Message is required.');
	if (data.event_date && !isValidDate(data.event_date)) errors.push('Date must look like 2027-07-14.');
	return { data, errors };
}
