import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

// Each entry runs once, in order. Append new migrations; never edit old ones.
const MIGRATIONS = [
	`
	CREATE TABLE people (
		id INTEGER PRIMARY KEY,
		given_names TEXT NOT NULL,
		family_name TEXT,
		birth_family_name TEXT,
		nickname TEXT,
		sex TEXT CHECK (sex IN ('female', 'male', 'other')),
		birth_date TEXT,
		birth_place TEXT,
		deceased INTEGER NOT NULL DEFAULT 0,
		death_date TEXT,
		death_place TEXT,
		email TEXT,
		phone TEXT,
		notes TEXT,
		created_at TEXT NOT NULL DEFAULT (datetime('now')),
		updated_at TEXT NOT NULL DEFAULT (datetime('now'))
	);

	CREATE TABLE parent_child (
		parent_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
		child_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
		PRIMARY KEY (parent_id, child_id)
	);
	CREATE INDEX parent_child_child ON parent_child(child_id);

	CREATE TABLE partnerships (
		a_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
		b_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
		status TEXT NOT NULL DEFAULT 'married'
			CHECK (status IN ('married', 'partner', 'divorced', 'separated')),
		PRIMARY KEY (a_id, b_id),
		CHECK (a_id < b_id)
	);
	CREATE INDEX partnerships_b ON partnerships(b_id);

	CREATE TABLE users (
		id INTEGER PRIMARY KEY,
		email TEXT NOT NULL UNIQUE COLLATE NOCASE,
		name TEXT NOT NULL,
		password_hash TEXT NOT NULL,
		role TEXT NOT NULL CHECK (role IN ('superadmin', 'admin', 'user')),
		person_id INTEGER REFERENCES people(id) ON DELETE SET NULL,
		disabled INTEGER NOT NULL DEFAULT 0,
		created_at TEXT NOT NULL DEFAULT (datetime('now'))
	);

	CREATE TABLE sessions (
		token_hash TEXT PRIMARY KEY,
		user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
		expires_at INTEGER NOT NULL
	);

	-- One-time links: invitations and password resets.
	CREATE TABLE tokens (
		token_hash TEXT PRIMARY KEY,
		kind TEXT NOT NULL CHECK (kind IN ('invite', 'reset')),
		email TEXT,
		role TEXT,
		user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
		created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
		created_at INTEGER NOT NULL,
		expires_at INTEGER NOT NULL,
		used_at INTEGER
	);

	-- Every edit to the tree goes through here. Admin edits are recorded as
	-- already approved, so this doubles as the audit log.
	CREATE TABLE changes (
		id INTEGER PRIMARY KEY,
		user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
		type TEXT NOT NULL,
		payload TEXT NOT NULL,
		summary TEXT NOT NULL,
		status TEXT NOT NULL DEFAULT 'pending'
			CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
		reviewer_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
		review_note TEXT,
		created_at TEXT NOT NULL DEFAULT (datetime('now')),
		reviewed_at TEXT
	);
	CREATE INDEX changes_status ON changes(status);

	CREATE TABLE settings (
		key TEXT PRIMARY KEY,
		value TEXT
	);
	`,
	`
	-- When the user last opened notifications; NULL means since they joined.
	ALTER TABLE users ADD COLUMN seen_at TEXT;

	-- The person a change created or touched, so notifications can link to them.
	ALTER TABLE changes ADD COLUMN person_id INTEGER;

	CREATE TABLE announcements (
		id INTEGER PRIMARY KEY,
		title TEXT NOT NULL,
		body TEXT NOT NULL,
		kind TEXT NOT NULL DEFAULT 'general'
			CHECK (kind IN ('general', 'event', 'maintenance', 'update')),
		event_date TEXT,
		pinned INTEGER NOT NULL DEFAULT 0,
		created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
		created_at TEXT NOT NULL DEFAULT (datetime('now')),
		updated_at TEXT NOT NULL DEFAULT (datetime('now'))
	);
	`,
	`
	-- When the user finished or closed the guided tour; NULL means show it on next visit.
	ALTER TABLE users ADD COLUMN toured_at TEXT;
	`,
];

function open() {
	const file = resolve(process.env.DATABASE_PATH ?? 'data/family.db');
	mkdirSync(dirname(file), { recursive: true });
	const conn = new DatabaseSync(file);
	conn.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
	return conn;
}

function migrate(conn: DatabaseSync) {
	const { user_version } = conn.prepare('PRAGMA user_version').get() as { user_version: number };
	for (let v = user_version; v < MIGRATIONS.length; v++) {
		conn.exec('BEGIN');
		try {
			conn.exec(MIGRATIONS[v]);
			conn.exec(`PRAGMA user_version = ${v + 1}`);
			conn.exec('COMMIT');
		} catch (err) {
			conn.exec('ROLLBACK');
			throw err;
		}
	}
}

// Keep one connection across dev-server reloads, but migrate on every reload
// of this module so newly added migrations apply without a restart.
const g = globalThis as { __familyDb?: DatabaseSync };
let migrated = false;
export function db() {
	const conn = (g.__familyDb ??= open());
	if (!migrated) {
		migrate(conn);
		migrated = true;
	}
	return conn;
}

type Param = SQLInputValue | undefined | boolean;
const clean = (params: Param[]) =>
	params.map((p) => (p === undefined ? null : typeof p === 'boolean' ? Number(p) : p));

export function all<T>(sql: string, ...params: Param[]): T[] {
	return db().prepare(sql).all(...clean(params)) as T[];
}

export function get<T>(sql: string, ...params: Param[]): T | undefined {
	return db().prepare(sql).get(...clean(params)) as T | undefined;
}

export function run(sql: string, ...params: Param[]) {
	const r = db().prepare(sql).run(...clean(params));
	return { changes: Number(r.changes), lastId: Number(r.lastInsertRowid) };
}

let depth = 0;

/** Runs fn atomically. Nested calls become savepoints. fn must be synchronous. */
export function tx<T>(fn: () => T): T {
	const name = `sp${depth++}`;
	db().exec(`SAVEPOINT ${name}`);
	try {
		const result = fn();
		db().exec(`RELEASE ${name}`);
		return result;
	} catch (err) {
		db().exec(`ROLLBACK TO ${name}; RELEASE ${name}`);
		throw err;
	} finally {
		depth--;
	}
}

/** Runs fn and always rolls it back. Used to check a change is valid without applying it. */
export function dryRun(fn: () => void) {
	const name = `dry${depth++}`;
	db().exec(`SAVEPOINT ${name}`);
	try {
		fn();
	} finally {
		db().exec(`ROLLBACK TO ${name}; RELEASE ${name}`);
		depth--;
	}
}

export function getSetting(key: string): string | null {
	return get<{ value: string | null }>('SELECT value FROM settings WHERE key = ?', key)?.value ?? null;
}

export function setSetting(key: string, value: string | null) {
	run(
		'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
		key,
		value,
	);
}
