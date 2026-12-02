import { all, dryRun, get, run, tx } from './db';
import { isAdmin, type SessionUser } from './auth';
import {
	FIELD_LABELS,
	PARTNER_LABELS,
	PERSON_FIELDS,
	fullName,
	getPerson,
	isDescendant,
	type PartnerStatus,
	type PersonFields,
} from './people';

export type Relation = 'parent' | 'child' | 'partner';

export type Change =
	| {
			type: 'person.create';
			person: PersonFields;
			/** Optionally attach the new person to someone already in the tree. */
			link?: { relation: Relation; personId: number; otherParentId?: number };
	  }
	| { type: 'person.update'; id: number; fields: Partial<PersonFields>; before: Partial<PersonFields> }
	| { type: 'person.delete'; id: number; name: string }
	| { type: 'parent.add'; parentId: number; childId: number }
	| { type: 'parent.remove'; parentId: number; childId: number }
	| { type: 'partner.add'; aId: number; bId: number; status: PartnerStatus }
	| { type: 'partner.remove'; aId: number; bId: number }
	| { type: 'partner.update'; aId: number; bId: number; status: PartnerStatus; before: PartnerStatus };

/** A change that can't be applied, e.g. it would make someone their own ancestor. */
export class ChangeError extends Error {}

export interface ChangeRow {
	id: number;
	user_id: number | null;
	user_name: string | null;
	type: Change['type'];
	payload: string;
	summary: string;
	status: 'pending' | 'approved' | 'rejected' | 'cancelled';
	reviewer_name: string | null;
	review_note: string | null;
	created_at: string;
	reviewed_at: string | null;
}

// ---------- applying ----------

function requirePerson(id: number) {
	const p = getPerson(id);
	if (!p) throw new ChangeError(`Person #${id} no longer exists.`);
	return p;
}

function addParent(parentId: number, childId: number) {
	const parent = requirePerson(parentId);
	const child = requirePerson(childId);
	if (parentId === childId) throw new ChangeError('Someone cannot be their own parent.');
	if (get('SELECT 1 FROM parent_child WHERE parent_id = ? AND child_id = ?', parentId, childId)) {
		throw new ChangeError(`${fullName(parent)} is already a parent of ${fullName(child)}.`);
	}
	const count = get<{ n: number }>('SELECT COUNT(*) AS n FROM parent_child WHERE child_id = ?', childId)!.n;
	if (count >= 2) throw new ChangeError(`${fullName(child)} already has two parents.`);
	if (isDescendant(parentId, childId)) {
		throw new ChangeError(`${fullName(parent)} is a descendant of ${fullName(child)}, so cannot be their parent.`);
	}
	run('INSERT INTO parent_child (parent_id, child_id) VALUES (?, ?)', parentId, childId);
}

function addPartner(aId: number, bId: number, status: PartnerStatus) {
	const a = requirePerson(aId);
	const b = requirePerson(bId);
	if (aId === bId) throw new ChangeError('Someone cannot be their own partner.');
	const [lo, hi] = aId < bId ? [aId, bId] : [bId, aId];
	if (get('SELECT 1 FROM partnerships WHERE a_id = ? AND b_id = ?', lo, hi)) {
		throw new ChangeError(`${fullName(a)} and ${fullName(b)} are already partners.`);
	}
	run('INSERT INTO partnerships (a_id, b_id, status) VALUES (?, ?, ?)', lo, hi, status);
}

function apply(change: Change): number | null {
	switch (change.type) {
		case 'person.create': {
			// One family, one tree: only the very first person may stand alone.
			if (!change.link && get('SELECT 1 FROM people LIMIT 1')) {
				throw new ChangeError('New people must be added as a parent, partner or child of someone in the tree.');
			}
			const p = change.person;
			const { lastId } = run(
				`INSERT INTO people (${PERSON_FIELDS.join(', ')}) VALUES (${PERSON_FIELDS.map(() => '?').join(', ')})`,
				...PERSON_FIELDS.map((f) => p[f]),
			);
			const link = change.link;
			if (link?.relation === 'parent') addParent(lastId, link.personId);
			if (link?.relation === 'child') {
				addParent(link.personId, lastId);
				if (link.otherParentId) addParent(link.otherParentId, lastId);
			}
			if (link?.relation === 'partner') addPartner(lastId, link.personId, 'married');
			return lastId;
		}
		case 'person.update': {
			requirePerson(change.id);
			const keys = Object.keys(change.fields).filter((k) =>
				(PERSON_FIELDS as readonly string[]).includes(k),
			) as (keyof PersonFields)[];
			if (keys.length === 0) return change.id;
			run(
				`UPDATE people SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = datetime('now') WHERE id = ?`,
				...keys.map((k) => change.fields[k]),
				change.id,
			);
			return change.id;
		}
		case 'person.delete':
			requirePerson(change.id);
			run('DELETE FROM people WHERE id = ?', change.id);
			return null;
		case 'parent.add':
			addParent(change.parentId, change.childId);
			return change.childId;
		case 'parent.remove': {
			const r = run('DELETE FROM parent_child WHERE parent_id = ? AND child_id = ?', change.parentId, change.childId);
			if (!r.changes) throw new ChangeError('That parent link no longer exists.');
			return change.childId;
		}
		case 'partner.add':
			addPartner(change.aId, change.bId, change.status);
			return change.aId;
		case 'partner.remove': {
			const [lo, hi] = change.aId < change.bId ? [change.aId, change.bId] : [change.bId, change.aId];
			const r = run('DELETE FROM partnerships WHERE a_id = ? AND b_id = ?', lo, hi);
			if (!r.changes) throw new ChangeError('That partnership no longer exists.');
			return change.aId;
		}
		case 'partner.update': {
			const [lo, hi] = change.aId < change.bId ? [change.aId, change.bId] : [change.bId, change.aId];
			const r = run('UPDATE partnerships SET status = ? WHERE a_id = ? AND b_id = ?', change.status, lo, hi);
			if (!r.changes) throw new ChangeError('That partnership no longer exists.');
			return change.aId;
		}
	}
}

// ---------- describing ----------

function nameOf(id: number) {
	const p = getPerson(id);
	return p ? fullName(p) : `#${id}`;
}

export function describe(change: Change): string {
	switch (change.type) {
		case 'person.create': {
			const name = fullName(change.person);
			const link = change.link;
			if (!link) return `Add ${name}`;
			if (link.relation === 'child') {
				const parents = [link.personId, link.otherParentId].filter((x): x is number => !!x).map(nameOf);
				return `Add ${name} as child of ${parents.join(' & ')}`;
			}
			return `Add ${name} as ${link.relation} of ${nameOf(link.personId)}`;
		}
		case 'person.update': {
			const fields = Object.keys(change.fields).map((k) => FIELD_LABELS[k as keyof PersonFields].toLowerCase());
			return `Update ${nameOf(change.id)}: ${fields.join(', ')}`;
		}
		case 'person.delete':
			return `Remove ${change.name} from the tree`;
		case 'parent.add':
			return `Set ${nameOf(change.parentId)} as parent of ${nameOf(change.childId)}`;
		case 'parent.remove':
			return `Remove ${nameOf(change.parentId)} as parent of ${nameOf(change.childId)}`;
		case 'partner.add':
			return `Link ${nameOf(change.aId)} and ${nameOf(change.bId)} (${PARTNER_LABELS[change.status].toLowerCase()})`;
		case 'partner.remove':
			return `Unlink ${nameOf(change.aId)} and ${nameOf(change.bId)} as partners`;
		case 'partner.update':
			return `Change ${nameOf(change.aId)} and ${nameOf(change.bId)} from ${PARTNER_LABELS[change.before].toLowerCase()} to ${PARTNER_LABELS[change.status].toLowerCase()}`;
	}
}

// ---------- submitting & reviewing ----------

export type SubmitResult = { applied: true; personId: number | null } | { applied: false; changeId: number };

/**
 * Admin changes apply immediately; member changes are checked, then queued
 * for approval. Throws ChangeError if the change is invalid either way.
 */
export function submit(user: SessionUser, change: Change): SubmitResult {
	if (change.type === 'person.delete' && !isAdmin(user.role)) {
		throw new ChangeError('Only admins can remove people from the tree.');
	}
	const summary = describe(change);
	if (isAdmin(user.role)) {
		return tx(() => {
			const personId = apply(change);
			run(
				`INSERT INTO changes (user_id, type, payload, summary, status, reviewer_id, reviewed_at, person_id)
				 VALUES (?, ?, ?, ?, 'approved', ?, datetime('now'), ?)`,
				user.id,
				change.type,
				JSON.stringify(change),
				summary,
				user.id,
				personId,
			);
			return { applied: true, personId };
		});
	}
	dryRun(() => apply(change));
	const { lastId } = run(
		'INSERT INTO changes (user_id, type, payload, summary) VALUES (?, ?, ?, ?)',
		user.id,
		change.type,
		JSON.stringify(change),
		summary,
	);
	return { applied: false, changeId: lastId };
}

function pendingChange(id: number) {
	const row = get<{ payload: string; user_id: number | null }>(
		"SELECT payload, user_id FROM changes WHERE id = ? AND status = 'pending'",
		id,
	);
	if (!row) throw new ChangeError('That change has already been handled.');
	return row;
}

export function approve(id: number, reviewer: SessionUser) {
	tx(() => {
		const change = JSON.parse(pendingChange(id).payload) as Change;
		const personId = apply(change);
		run(
			"UPDATE changes SET status = 'approved', reviewer_id = ?, reviewed_at = datetime('now'), person_id = ? WHERE id = ?",
			reviewer.id,
			personId,
			id,
		);
	});
}

export function reject(id: number, reviewer: SessionUser, note: string | null) {
	pendingChange(id);
	run(
		"UPDATE changes SET status = 'rejected', reviewer_id = ?, review_note = ?, reviewed_at = datetime('now') WHERE id = ?",
		reviewer.id,
		note,
		id,
	);
}

export function cancel(id: number, user: SessionUser) {
	if (pendingChange(id).user_id !== user.id) throw new ChangeError('You can only cancel your own changes.');
	run("UPDATE changes SET status = 'cancelled', reviewed_at = datetime('now') WHERE id = ?", id);
}

const SELECT_CHANGES = `
	SELECT c.*, u.name AS user_name, r.name AS reviewer_name
	FROM changes c
	LEFT JOIN users u ON u.id = c.user_id
	LEFT JOIN users r ON r.id = c.reviewer_id`;

export function pendingChanges() {
	return all<ChangeRow>(`${SELECT_CHANGES} WHERE c.status = 'pending' ORDER BY c.id`);
}

export function recentChanges(limit = 50) {
	return all<ChangeRow>(`${SELECT_CHANGES} WHERE c.status != 'pending' ORDER BY c.id DESC LIMIT ?`, limit);
}

export function changesBy(userId: number, limit = 50) {
	return all<ChangeRow>(`${SELECT_CHANGES} WHERE c.user_id = ? ORDER BY c.id DESC LIMIT ?`, userId, limit);
}

export function pendingCount(userId?: number) {
	return userId === undefined
		? get<{ n: number }>("SELECT COUNT(*) AS n FROM changes WHERE status = 'pending'")!.n
		: get<{ n: number }>("SELECT COUNT(*) AS n FROM changes WHERE status = 'pending' AND user_id = ?", userId)!.n;
}

/** For an update, the list of fields that changed with their old and new values. */
export function updateDiff(change: Change) {
	if (change.type !== 'person.update') return [];
	return Object.entries(change.fields).map(([key, to]) => ({
		label: FIELD_LABELS[key as keyof PersonFields],
		from: change.before[key as keyof PersonFields],
		to,
	}));
}

/** Builds a person.update containing only fields that differ from the current record. */
export function updateFrom(id: number, data: PersonFields): Change | null {
	const current = getPerson(id);
	if (!current) return null;
	const fields: Partial<PersonFields> = {};
	const before: Partial<PersonFields> = {};
	for (const key of PERSON_FIELDS) {
		if (current[key] !== data[key]) {
			(fields as Record<string, unknown>)[key] = data[key];
			(before as Record<string, unknown>)[key] = current[key];
		}
	}
	return Object.keys(fields).length ? { type: 'person.update', id, fields, before } : null;
}
