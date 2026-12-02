import type { SessionUser } from './auth';
import type { Change } from './changes';
import { all, get, run } from './db';
import { fullName, getPerson, type Person } from './people';

// ---------- announcements ----------

export type AnnouncementKind = 'general' | 'event' | 'maintenance' | 'update';

export const KIND_LABELS: Record<AnnouncementKind, string> = {
	general: 'News',
	event: 'Event',
	maintenance: 'Maintenance',
	update: 'Site update',
};

export const KIND_ICONS: Record<AnnouncementKind, string> = {
	general: '📣',
	event: '📅',
	maintenance: '🛠️',
	update: '✨',
};

export interface Announcement {
	id: number;
	title: string;
	body: string;
	kind: AnnouncementKind;
	event_date: string | null;
	pinned: number;
	author: string | null;
	created_at: string;
	updated_at: string;
}

export function listAnnouncements() {
	return all<Announcement>(
		`SELECT a.*, u.name AS author FROM announcements a LEFT JOIN users u ON u.id = a.created_by
		 ORDER BY a.pinned DESC, a.created_at DESC`,
	);
}

export function getAnnouncement(id: number) {
	return get<Announcement>('SELECT *, NULL AS author FROM announcements WHERE id = ?', id) ?? null;
}

export function pinnedAnnouncements() {
	return listAnnouncements().filter((a) => a.pinned);
}

// ---------- dates ----------

/** Today's date in the server's local time zone, as YYYY-MM-DD. */
export function today() {
	const d = new Date();
	const pad = (n: number) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const dayMs = 24 * 60 * 60 * 1000;
const utc = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
/** Treats a partial date (1923 or 1923-05) as its first day. */
const startOf = (date: string) => utc(date.length === 4 ? `${date}-01-01` : date.length === 7 ? `${date}-01` : date);
/** True if `date` falls within a year before the timestamp `at`. */
const withinYear = (date: string | null | undefined, at: string) =>
	!!date && utc(at.slice(0, 10)) - startOf(date) < 366 * dayMs;

/** Next time a full date's month and day comes round, on or after `from`. */
function nextOccurrence(date: string, from: string) {
	const [, m, d] = date.split('-').map(Number);
	for (const year of [Number(from.slice(0, 4)), Number(from.slice(0, 4)) + 1]) {
		// Leap-day birthdays are marked on 28 Feb in other years.
		const day = m === 2 && d === 29 && !isLeap(year) ? 28 : d;
		const iso = `${year}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
		if (iso >= from) return { iso, years: year - Number(date.slice(0, 4)) };
	}
	throw new Error('unreachable');
}

// ---------- upcoming dates ----------

export interface Occasion {
	kind: 'birthday' | 'death-anniversary';
	person: Person;
	date: string;
	daysAway: number;
	years: number;
}

/** Birthdays of living people and anniversaries of deaths in the next `days` days. */
export function upcoming(days = 30): Occasion[] {
	const from = today();
	const people = all<Person>(
		'SELECT * FROM people WHERE length(birth_date) = 10 OR (deceased = 1 AND length(death_date) = 10)',
	);
	const out: Occasion[] = [];
	for (const person of people) {
		const add = (kind: Occasion['kind'], date: string | null) => {
			if (!date || date.length !== 10) return;
			const next = nextOccurrence(date, from);
			const daysAway = Math.round((utc(next.iso) - utc(from)) / dayMs);
			if (daysAway <= days && next.years > 0) out.push({ kind, person, date: next.iso, daysAway, years: next.years });
		};
		if (!person.deceased) add('birthday', person.birth_date);
		else add('death-anniversary', person.death_date);
	}
	return out.sort((a, b) => a.daysAway - b.daysAway);
}

// ---------- activity feed ----------

export interface FeedItem {
	kind: 'newborn' | 'addition' | 'death';
	text: string;
	personId: number | null;
	at: string;
}

/** Recent tree events worth telling the family about, newest first. */
export function feed(limit = 40): FeedItem[] {
	const rows = all<{ type: Change['type']; payload: string; person_id: number | null; reviewed_at: string }>(
		`SELECT type, payload, person_id, reviewed_at FROM changes
		 WHERE status = 'approved' AND type IN ('person.create', 'person.update')
		 ORDER BY reviewed_at DESC, id DESC LIMIT ?`,
		limit * 3,
	);
	const items: FeedItem[] = [];
	for (const row of rows) {
		const change = JSON.parse(row.payload) as Change;
		const exists = row.person_id && getPerson(row.person_id) ? row.person_id : null;
		if (change.type === 'person.create') {
			const p = change.person;
			const name = fullName(p);
			// Born within a year of being added: celebrate as a new arrival.
			if (!p.deceased && withinYear(p.birth_date, row.reviewed_at)) {
				items.push({ kind: 'newborn', text: `Welcome, ${name}! A new arrival in the family.`, personId: exists, at: row.reviewed_at });
			} else {
				items.push({ kind: 'addition', text: `${name} was added to the tree.`, personId: exists, at: row.reviewed_at });
			}
		} else if (change.type === 'person.update' && change.fields.deceased === 1 && !change.before.deceased) {
			const person = row.person_id ? getPerson(row.person_id) : null;
			const name = person ? fullName(person) : 'A family member';
			const recent = withinYear(change.fields.death_date ?? person?.death_date, row.reviewed_at);
			items.push({
				kind: 'death',
				text: recent ? `${name} has passed away.` : `${name} is now recorded as deceased.`,
				personId: exists,
				at: row.reviewed_at,
			});
		}
		if (items.length >= limit) break;
	}
	return items;
}

// ---------- unread ----------

/** The moment before which everything counts as already seen by this user. */
export function seenAt(user: SessionUser) {
	return get<{ t: string }>('SELECT COALESCE(seen_at, created_at) AS t FROM users WHERE id = ?', user.id)?.t ?? '';
}

export function markSeen(user: SessionUser) {
	run("UPDATE users SET seen_at = datetime('now') WHERE id = ?", user.id);
}

export function unreadCount(user: SessionUser) {
	const since = seenAt(user);
	const news = get<{ n: number }>('SELECT COUNT(*) AS n FROM announcements WHERE updated_at > ?', since)!.n;
	const events = feed(50).filter((f) => f.at > since).length;
	// Today's birthdays and anniversaries count until the page is opened today.
	const todays = since.slice(0, 10) < today() ? upcoming(0).length : 0;
	return news + events + todays;
}
