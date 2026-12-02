// Downloading the whole family tree as JSON, and restoring it from that file.
// A restore replaces everyone and every relationship, all at once or not at
// all: the file is checked completely before anything in the database changes.
// Accounts aren't part of a backup (they hold password hashes), so they stay as
// they are, and anyone linked to a person keeps that link if the person is in the file.
import type { SessionUser } from './auth';
import { all, get, getSetting, run, setSetting, tx } from './db';
import { PERSON_FIELDS, isValidDate, type PersonFields } from './people';

const FORMAT = 'nutmeg-backup';
const VERSION = 1;

export class BackupError extends Error {
	constructor(public problems: string[]) {
		super(problems[0]);
	}
}

export function exportBackup() {
	return {
		format: FORMAT,
		version: VERSION,
		exportedAt: new Date().toISOString(),
		people: all('SELECT * FROM people ORDER BY id'),
		parentChild: all('SELECT parent_id, child_id FROM parent_child ORDER BY child_id, parent_id'),
		partnerships: all('SELECT a_id, b_id, status FROM partnerships ORDER BY a_id, b_id'),
		announcements: all('SELECT title, body, kind, event_date, pinned, created_at, updated_at FROM announcements ORDER BY id'),
		settings: { site_title: getSetting('site_title'), home_person: getSetting('home_person') },
		// History is included for reference; a restore keeps this site's own history.
		changes: all('SELECT * FROM changes ORDER BY id'),
	};
}

const SEX = ['female', 'male', 'other'];
const STATUS = ['married', 'partner', 'divorced', 'separated'];
const KINDS = ['general', 'event', 'maintenance', 'update'];
const DATE_FIELDS = ['birth_date', 'death_date'] as const;

type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const posInt = (v: unknown) => (Number.isInteger(v) && (v as number) > 0 ? (v as number) : null);

interface Checked {
	people: (PersonFields & { id: number; created_at: string | null; updated_at: string | null })[];
	links: [number, number][];
	partners: [number, number, string][];
	announcements: Row[] | null;
	settings: { site_title: string | null; home_person: number | null } | null;
}

/** Validates a parsed backup file. Throws BackupError listing what's wrong. */
function check(data: unknown): Checked {
	const problems: string[] = [];
	const fail = (msg: string) => problems.length < 12 && !problems.includes(msg) && problems.push(msg);
	if (!isRow(data) || !Array.isArray(data.people)) throw new BackupError(["This doesn't look like a Nutmeg backup: there's no list of people in it."]);
	if (data.format !== undefined && data.format !== FORMAT) throw new BackupError(["This file isn't a Nutmeg backup."]);
	if (typeof data.version === 'number' && data.version > VERSION) {
		throw new BackupError(['This backup was made by a newer version of Nutmeg. Update this site first.']);
	}

	const ids = new Set<number>();
	const people: Checked['people'] = [];
	data.people.forEach((p, i) => {
		const where = `Person ${i + 1}`;
		if (!isRow(p)) return fail(`${where} isn't a valid record.`);
		const id = posInt(p.id);
		if (id === null) return fail(`${where} has no valid id.`);
		if (ids.has(id)) return fail(`${where}: id ${id} is used twice.`);
		ids.add(id);
		const given = text(p.given_names);
		if (!given) return fail(`${where} (id ${id}) has no first name.`);
		const person = { id, created_at: text(p.created_at), updated_at: text(p.updated_at) } as Checked['people'][number];
		for (const f of PERSON_FIELDS) (person as unknown as Row)[f] = text(p[f]);
		person.given_names = given;
		person.deceased = p.deceased === 1 || p.deceased === true ? 1 : 0;
		const sex = text(p.sex);
		if (sex && !SEX.includes(sex)) return fail(`${given} (id ${id}) has an unknown sex "${sex}".`);
		person.sex = sex as PersonFields['sex'];
		for (const f of DATE_FIELDS) {
			if (person[f] && !isValidDate(person[f]!)) return fail(`${given} (id ${id}) has an invalid ${f.replace('_', ' ')} "${person[f]}".`);
		}
		people.push(person);
	});

	const links: [number, number][] = [];
	const parentsOf = new Map<number, number[]>();
	const linkKeys = new Set<string>();
	(Array.isArray(data.parentChild) ? data.parentChild : []).forEach((l, i) => {
		const parent = isRow(l) ? posInt(l.parent_id) : null;
		const child = isRow(l) ? posInt(l.child_id) : null;
		if (parent === null || child === null) return fail(`Parent link ${i + 1} isn't valid.`);
		if (!ids.has(parent) || !ids.has(child)) return fail(`Parent link ${i + 1} refers to someone not in the file.`);
		if (parent === child) return fail(`Parent link ${i + 1} makes someone their own parent.`);
		const key = `${parent}-${child}`;
		if (linkKeys.has(key)) return;
		linkKeys.add(key);
		const ps = parentsOf.get(child) ?? parentsOf.set(child, []).get(child)!;
		if (ps.length >= 2) return fail(`Person id ${child} has more than two parents.`);
		ps.push(parent);
		links.push([parent, child]);
	});

	// Nobody may be their own ancestor.
	const state = new Map<number, 'visiting' | 'done'>();
	const visit = (id: number): boolean => {
		if (state.get(id) === 'done') return false;
		if (state.get(id) === 'visiting') return true;
		state.set(id, 'visiting');
		const loop = (parentsOf.get(id) ?? []).some(visit);
		state.set(id, 'done');
		return loop;
	};
	for (const id of ids) {
		if (visit(id)) {
			fail(`The parent links go round in a circle (person id ${id} ends up as their own ancestor).`);
			break;
		}
	}

	const partners: [number, number, string][] = [];
	const partnerKeys = new Set<string>();
	(Array.isArray(data.partnerships) ? data.partnerships : []).forEach((x, i) => {
		const a = isRow(x) ? posInt(x.a_id) : null;
		const b = isRow(x) ? posInt(x.b_id) : null;
		if (a === null || b === null || a === b) return fail(`Partnership ${i + 1} isn't valid.`);
		if (!ids.has(a) || !ids.has(b)) return fail(`Partnership ${i + 1} refers to someone not in the file.`);
		const status = isRow(x) && typeof x.status === 'string' && STATUS.includes(x.status) ? x.status : 'married';
		const [lo, hi] = a < b ? [a, b] : [b, a];
		if (partnerKeys.has(`${lo}-${hi}`)) return;
		partnerKeys.add(`${lo}-${hi}`);
		partners.push([lo, hi, status]);
	});

	let announcements: Row[] | null = null;
	if (Array.isArray(data.announcements)) {
		announcements = [];
		data.announcements.forEach((a, i) => {
			const title = isRow(a) ? text(a.title) : null;
			if (!isRow(a) || !title) return fail(`Announcement ${i + 1} has no title.`);
			const date = text(a.event_date);
			announcements!.push({
				title,
				body: text(a.body) ?? '',
				kind: typeof a.kind === 'string' && KINDS.includes(a.kind) ? a.kind : 'general',
				event_date: date && isValidDate(date) ? date : null,
				pinned: a.pinned === 1 || a.pinned === true ? 1 : 0,
				created_at: text(a.created_at),
				updated_at: text(a.updated_at),
			});
		});
	}

	let settings: Checked['settings'] = null;
	if (isRow(data.settings)) {
		const home = Number(data.settings.home_person);
		settings = { site_title: text(data.settings.site_title), home_person: ids.has(home) ? home : null };
	}

	if (problems.length) throw new BackupError(problems);
	return { people, links, partners, announcements, settings };
}

/** Replaces the tree with the backup's contents. Throws BackupError if the file isn't valid. */
export function importBackup(raw: string, user: SessionUser) {
	let data: unknown;
	try {
		data = JSON.parse(raw);
	} catch {
		throw new BackupError(["This file couldn't be read. Make sure it's a .json backup downloaded from Nutmeg."]);
	}
	const b = check(data);

	return tx(() => {
		// Remember who is linked to which person, since deleting people clears those links.
		const linked = all<{ id: number; person_id: number }>('SELECT id, person_id FROM users WHERE person_id IS NOT NULL');
		run('DELETE FROM partnerships');
		run('DELETE FROM parent_child');
		run('DELETE FROM people');

		const cols = ['id', ...PERSON_FIELDS, 'created_at', 'updated_at'];
		for (const p of b.people) {
			run(
				`INSERT INTO people (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
				p.id,
				...PERSON_FIELDS.map((f) => p[f]),
				p.created_at ?? new Date().toISOString().replace('T', ' ').slice(0, 19),
				p.updated_at ?? new Date().toISOString().replace('T', ' ').slice(0, 19),
			);
		}
		for (const [parent, child] of b.links) run('INSERT INTO parent_child (parent_id, child_id) VALUES (?, ?)', parent, child);
		for (const [a, c, status] of b.partners) run('INSERT INTO partnerships (a_id, b_id, status) VALUES (?, ?, ?)', a, c, status);

		const restored = new Set(b.people.map((p) => p.id));
		for (const u of linked) if (restored.has(u.person_id)) run('UPDATE users SET person_id = ? WHERE id = ?', u.person_id, u.id);

		if (b.announcements) {
			run('DELETE FROM announcements');
			for (const a of b.announcements) {
				run(
					`INSERT INTO announcements (title, body, kind, event_date, pinned, created_by, created_at, updated_at)
					 VALUES (?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')), COALESCE(?, datetime('now')))`,
					a.title as string,
					a.body as string,
					a.kind as string,
					a.event_date as string | null,
					a.pinned as number,
					user.id,
					a.created_at as string | null,
					a.updated_at as string | null,
				);
			}
		}
		if (b.settings) {
			setSetting('site_title', b.settings.site_title);
			setSetting('home_person', b.settings.home_person === null ? null : String(b.settings.home_person));
		}

		const summary = `Restored the tree from a backup (${b.people.length} people)`;
		run(
			`INSERT INTO changes (user_id, type, payload, summary, status, reviewer_id, reviewed_at)
			 VALUES (?, 'tree.import', ?, ?, 'approved', ?, datetime('now'))`,
			user.id,
			JSON.stringify({ type: 'tree.import', people: b.people.length }),
			summary,
			user.id,
		);
		return {
			people: b.people.length,
			links: b.links.length,
			partners: b.partners.length,
			announcements: b.announcements?.length ?? null,
			pending: get<{ n: number }>("SELECT COUNT(*) AS n FROM changes WHERE status = 'pending'")!.n,
		};
	});
}
