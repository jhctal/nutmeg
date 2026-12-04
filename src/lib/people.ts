import type { AstroCookies } from 'astro';
import { all, get } from './db';

export type Sex = 'female' | 'male' | 'other';
export type PartnerStatus = 'married' | 'partner' | 'divorced' | 'separated';

export interface PersonFields {
	given_names: string;
	family_name: string | null;
	birth_family_name: string | null;
	nickname: string | null;
	sex: Sex | null;
	birth_date: string | null;
	birth_place: string | null;
	deceased: number;
	death_date: string | null;
	death_place: string | null;
	email: string | null;
	phone: string | null;
	notes: string | null;
}

export interface Person extends PersonFields {
	id: number;
}

export const PERSON_FIELDS = [
	'given_names',
	'family_name',
	'birth_family_name',
	'nickname',
	'sex',
	'birth_date',
	'birth_place',
	'deceased',
	'death_date',
	'death_place',
	'email',
	'phone',
	'notes',
] as const satisfies readonly (keyof PersonFields)[];

export const FIELD_LABELS: Record<keyof PersonFields, string> = {
	given_names: 'First & middle names',
	family_name: 'Surname',
	birth_family_name: 'Birth surname',
	nickname: 'Nickname',
	sex: 'Sex',
	birth_date: 'Date of birth',
	birth_place: 'Place of birth',
	deceased: 'Deceased',
	death_date: 'Date of passing',
	death_place: 'Place of passing',
	email: 'Email',
	phone: 'Phone',
	notes: 'Notes',
};

export const PARTNER_LABELS: Record<PartnerStatus, string> = {
	married: 'Married',
	partner: 'Partner',
	divorced: 'Divorced',
	separated: 'Separated',
};

// ---------- dates ----------

// Dates may be partial (YYYY or YYYY-MM) because older records often are.
const DATE_RE = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function isValidDate(value: string) {
	const m = DATE_RE.exec(value);
	if (!m) return false;
	const [, , month, day] = m;
	if (month && (+month < 1 || +month > 12)) return false;
	if (day) {
		const d = new Date(`${value}T00:00:00Z`);
		return !isNaN(d.getTime()) && d.toISOString().startsWith(value);
	}
	return true;
}

export function formatDate(value: string | null) {
	if (!value) return '';
	const m = DATE_RE.exec(value);
	if (!m) return value;
	const [, year, month, day] = m;
	if (!month) return year;
	const mon = MONTHS[+month - 1];
	return day ? `${+day} ${mon} ${year}` : `${mon} ${year}`;
}

const yearOf = (value: string | null) => (value ? value.slice(0, 4) : '');

/** Whole years between two full dates; null if either is partial. */
function yearsBetween(from: string | null, to: string) {
	if (!from || from.length < 10 || to.length < 10) return null;
	const [fy, fm, fd] = from.split('-').map(Number);
	const [ty, tm, td] = to.split('-').map(Number);
	return ty - fy - (tm < fm || (tm === fm && td < fd) ? 1 : 0);
}

export function ageText(p: PersonFields) {
	if (p.deceased) {
		const age = p.death_date ? yearsBetween(p.birth_date, p.death_date) : null;
		return age === null ? '' : `aged ${age}`;
	}
	const age = yearsBetween(p.birth_date, new Date().toISOString().slice(0, 10));
	return age === null ? '' : `age ${age}`;
}

// ---------- display ----------

export function fullName(p: Pick<PersonFields, 'given_names' | 'family_name'>) {
	return [p.given_names, p.family_name].filter(Boolean).join(' ');
}

/** Short label for tree cards: first given name plus surname, with nickname if any. */
export function shortName(p: PersonFields) {
	const first = p.given_names.split(/\s+/)[0];
	return [first, p.family_name].filter(Boolean).join(' ');
}

export function lifespan(p: PersonFields) {
	const born = yearOf(p.birth_date);
	if (p.deceased) return `${born || '?'} – ${yearOf(p.death_date) || '?'}`;
	return born ? `b. ${born}` : '';
}

// ---------- form parsing ----------

const LIMITS: Partial<Record<keyof PersonFields, number>> = { notes: 5000 };

export function parsePersonForm(form: FormData): { data: PersonFields; errors: string[] } {
	const errors: string[] = [];
	const text = (key: keyof PersonFields) => {
		const v = String(form.get(key) ?? '').trim();
		const max = LIMITS[key] ?? 200;
		if (v.length > max) errors.push(`${FIELD_LABELS[key]} must be at most ${max} characters.`);
		return v || null;
	};

	const sex = text('sex');
	const data: PersonFields = {
		given_names: text('given_names') ?? '',
		family_name: text('family_name'),
		birth_family_name: text('birth_family_name'),
		nickname: text('nickname'),
		sex: sex === 'female' || sex === 'male' || sex === 'other' ? sex : null,
		birth_date: text('birth_date'),
		birth_place: text('birth_place'),
		deceased: form.get('deceased') ? 1 : 0,
		// Death details only count for someone marked deceased (the fields are hidden otherwise).
		death_date: form.get('deceased') ? text('death_date') : null,
		death_place: form.get('deceased') ? text('death_place') : null,
		email: text('email'),
		phone: text('phone'),
		notes: text('notes'),
	};

	if (!data.given_names) errors.push('First name is required.');
	for (const key of ['birth_date', 'death_date'] as const) {
		const v = data[key];
		if (v && !isValidDate(v)) errors.push(`${FIELD_LABELS[key]} must look like 1923, 1923-05 or 1923-05-14.`);
	}
	if (data.death_date || data.death_place) data.deceased = 1;
	if (data.birth_date && data.death_date && data.death_date < data.birth_date) {
		errors.push('Date of passing is before date of birth.');
	}
	if (data.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) errors.push('Email address looks wrong.');
	return { data, errors };
}

// ---------- queries ----------

export function getPerson(id: number) {
	return get<Person>('SELECT * FROM people WHERE id = ?', id) ?? null;
}

// ---------- name order ----------

/** How lists of people are sorted: by first name, or by surname. Each person picks on the People page. */
export type NameOrder = 'first' | 'surname';
export const NAME_ORDER_COOKIE = 'name_order';

export const nameOrder = (cookies: AstroCookies): NameOrder =>
	cookies.get(NAME_ORDER_COOKIE)?.value === 'surname' ? 'surname' : 'first';

/** The name as it appears in a list sorted this way: "Ivy Latch", or "Latch, Ivy". */
export function listName(p: Pick<PersonFields, 'given_names' | 'family_name'>, order: NameOrder) {
	return order === 'surname' && p.family_name ? `${p.family_name}, ${p.given_names}` : fullName(p);
}

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

/** Sorts alphabetically by the name as shown, then oldest first for people with the same name. */
export function sortPeople<T extends Person>(people: T[], order: NameOrder) {
	return [...people].sort(
		(a, b) => collator.compare(listName(a, order), listName(b, order)) || (a.birth_date ?? '').localeCompare(b.birth_date ?? ''),
	);
}

/** Everyone, in alphabetical order of their name as shown (first name first). */
export function listPeople() {
	return all<Person>('SELECT * FROM people ORDER BY given_names COLLATE NOCASE, family_name COLLATE NOCASE, birth_date');
}

export function getParents(id: number) {
	return all<Person>(
		`SELECT p.* FROM parent_child pc JOIN people p ON p.id = pc.parent_id
		 WHERE pc.child_id = ? ORDER BY p.birth_date`,
		id,
	);
}

export function getChildren(id: number) {
	return all<Person>(
		`SELECT p.* FROM parent_child pc JOIN people p ON p.id = pc.child_id
		 WHERE pc.parent_id = ? ORDER BY p.birth_date IS NULL, p.birth_date`,
		id,
	);
}

export function getPartners(id: number) {
	return all<Person & { status: PartnerStatus }>(
		`SELECT p.*, x.status FROM partnerships x
		 JOIN people p ON p.id = CASE WHEN x.a_id = ? THEN x.b_id ELSE x.a_id END
		 WHERE x.a_id = ? OR x.b_id = ?`,
		id,
		id,
		id,
	);
}

export function getSiblings(id: number) {
	return all<Person>(
		`SELECT DISTINCT p.* FROM parent_child mine
		 JOIN parent_child theirs ON theirs.parent_id = mine.parent_id AND theirs.child_id != mine.child_id
		 JOIN people p ON p.id = theirs.child_id
		 WHERE mine.child_id = ? ORDER BY p.birth_date IS NULL, p.birth_date`,
		id,
	);
}

export interface Suggestion {
	person: Person;
	reason: string;
}

/** Probably also children of `id`: their partners' children with a parent still unrecorded. */
export function likelyChildren(id: number): Suggestion[] {
	const mine = new Set(getChildren(id).map((c) => c.id));
	const out = new Map<number, Suggestion>();
	for (const partner of getPartners(id)) {
		for (const child of getChildren(partner.id)) {
			if (child.id === id || mine.has(child.id) || out.has(child.id) || getParents(child.id).length >= 2) continue;
			out.set(child.id, { person: child, reason: `Child of ${fullName(partner)}` });
		}
	}
	return [...out.values()];
}

/** Probably also a parent of `id`: their parent's partners, and their siblings' other parents. */
export function likelyParents(id: number): Suggestion[] {
	const parents = getParents(id);
	if (parents.length >= 2) return [];
	const skip = new Set([id, ...parents.map((p) => p.id)]);
	const out = new Map<number, Suggestion>();
	const add = (person: Person, reason: string) => {
		if (!skip.has(person.id) && !out.has(person.id)) out.set(person.id, { person, reason });
	};
	for (const parent of parents) for (const partner of getPartners(parent.id)) add(partner, `Partner of ${fullName(parent)}`);
	for (const sibling of getSiblings(id)) for (const parent of getParents(sibling.id)) add(parent, `Parent of ${fullName(sibling)}`);
	return [...out.values()];
}

/** True if `candidate` is somewhere below `id` in the tree. */
export function isDescendant(candidate: number, id: number) {
	return !!get(
		`WITH RECURSIVE below(id) AS (
			SELECT child_id FROM parent_child WHERE parent_id = ?
			UNION SELECT pc.child_id FROM parent_child pc JOIN below b ON pc.parent_id = b.id
		) SELECT 1 FROM below WHERE id = ?`,
		id,
		candidate,
	);
}

export interface TreeData {
	people: (Person & { name: string; short: string; years: string; age: string })[];
	parents: [number, number][];
	partners: { a: number; b: number; status: PartnerStatus }[];
	homeId: number | null;
}

export function treeData(homeId: number | null): TreeData {
	return {
		people: listPeople().map((p) => ({
			...p,
			name: fullName(p),
			short: shortName(p),
			years: lifespan(p),
			age: ageText(p),
		})),
		parents: all<{ p: number; c: number }>('SELECT parent_id AS p, child_id AS c FROM parent_child').map(
			(r) => [r.p, r.c],
		),
		partners: all<{ a: number; b: number; status: PartnerStatus }>(
			'SELECT a_id AS a, b_id AS b, status FROM partnerships',
		),
		homeId,
	};
}
