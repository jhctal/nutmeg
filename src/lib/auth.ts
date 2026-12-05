import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { AstroCookies } from 'astro';
import { get, run } from './db';

export type Role = 'superadmin' | 'admin' | 'user';

export interface SessionUser {
	id: number;
	email: string;
	name: string;
	role: Role;
	personId: number | null;
	/** When they last finished or closed the guided tour. */
	touredAt: string | null;
}

export const ROLE_LABELS: Record<Role, string> = {
	superadmin: 'Super admin',
	admin: 'Admin',
	user: 'Member',
};

export const isAdmin = (role: Role) => role === 'admin' || role === 'superadmin';

/** Admins manage members; only the super admin manages admins. */
export const canManage = (actor: Role, target: Role) =>
	actor === 'superadmin' ? target !== 'superadmin' : actor === 'admin' && target === 'user';

// ---------- passwords ----------

export const MIN_PASSWORD = 8;

export function passwordProblem(password: string, confirm?: string): string | null {
	if (password.length < MIN_PASSWORD) return `Password must be at least ${MIN_PASSWORD} characters.`;
	if (confirm !== undefined && password !== confirm) return 'Passwords do not match.';
	return null;
}

export function hashPassword(password: string) {
	const salt = randomBytes(16);
	const key = scryptSync(password, salt, 64);
	return `scrypt$${salt.toString('base64url')}$${key.toString('base64url')}`;
}

export function verifyPassword(password: string, stored: string) {
	const [scheme, salt, key] = stored.split('$');
	if (scheme !== 'scrypt' || !salt || !key) return false;
	const expected = Buffer.from(key, 'base64url');
	const actual = scryptSync(password, Buffer.from(salt, 'base64url'), expected.length);
	return timingSafeEqual(actual, expected);
}

// Checked when there's no account for an email, so a wrong email takes as long
// as a wrong password and response times don't reveal who has an account.
const DUMMY_HASH = hashPassword(randomBytes(16).toString('hex'));
export const burnPasswordCheck = (password: string) => void verifyPassword(password, DUMMY_HASH);

// ---------- sessions ----------

export const SESSION_COOKIE = 'ft_session';
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;

const newToken = () => randomBytes(32).toString('base64url');
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

// Secure cookies need HTTPS. Set COOKIE_SECURE=false only when testing a production build over plain HTTP.
export const SECURE_COOKIES = import.meta.env.PROD && process.env.COOKIE_SECURE !== 'false';

export function startSession(cookies: AstroCookies, userId: number) {
	const token = newToken();
	run(
		'INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)',
		sha256(token),
		userId,
		Date.now() + SESSION_MS,
	);
	cookies.set(SESSION_COOKIE, token, {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		secure: SECURE_COOKIES,
		maxAge: SESSION_MS / 1000,
	});
}

export function endSession(cookies: AstroCookies) {
	const token = cookies.get(SESSION_COOKIE)?.value;
	if (token) run('DELETE FROM sessions WHERE token_hash = ?', sha256(token));
	cookies.delete(SESSION_COOKIE, { path: '/' });
}

export function endAllSessions(userId: number) {
	run('DELETE FROM sessions WHERE user_id = ?', userId);
}

export function sessionUser(token: string): SessionUser | null {
	const hash = sha256(token);
	const row = get<SessionUser & { expiresAt: number }>(
		`SELECT u.id, u.email, u.name, u.role, u.person_id AS personId, u.toured_at AS touredAt, s.expires_at AS expiresAt
		 FROM sessions s JOIN users u ON u.id = s.user_id
		 WHERE s.token_hash = ? AND u.disabled = 0`,
		hash,
	);
	if (!row) return null;
	const now = Date.now();
	if (row.expiresAt < now) {
		run('DELETE FROM sessions WHERE token_hash = ?', hash);
		return null;
	}
	// Sliding expiry: extend once less than half the lifetime remains.
	if (row.expiresAt - now < SESSION_MS / 2) {
		run('UPDATE sessions SET expires_at = ? WHERE token_hash = ?', now + SESSION_MS, hash);
	}
	const { expiresAt: _, ...user } = row;
	return user;
}

// ---------- invite and reset links ----------

export type LinkKind = 'invite' | 'reset';

export interface LinkToken {
	kind: LinkKind;
	email: string | null;
	role: Role | null;
	userId: number | null;
	/** Name of the admin who made the link, for the invite's share preview. */
	createdByName: string | null;
}

const LINK_TTL_HOURS: Record<LinkKind, number> = { invite: 7 * 24, reset: 24 };

/** Creates a one-time link token and returns the raw value. Only its hash is stored. */
export function createLink(
	kind: LinkKind,
	fields: { email?: string; role?: Role; userId?: number; createdBy: number },
) {
	const token = newToken();
	const now = Date.now();
	if (kind === 'reset') {
		// Only the most recent reset link for a user should work.
		run("DELETE FROM tokens WHERE kind = 'reset' AND user_id = ? AND used_at IS NULL", fields.userId);
	}
	run(
		`INSERT INTO tokens (token_hash, kind, email, role, user_id, created_by, created_at, expires_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		sha256(token),
		kind,
		fields.email,
		fields.role,
		fields.userId,
		fields.createdBy,
		now,
		now + LINK_TTL_HOURS[kind] * 3600 * 1000,
	);
	return token;
}

export function findLink(kind: LinkKind, token: string): LinkToken | null {
	return (
		get<LinkToken>(
			`SELECT kind, email, role, user_id AS userId,
			 (SELECT name FROM users WHERE id = tokens.created_by) AS createdByName FROM tokens
			 WHERE token_hash = ? AND kind = ? AND used_at IS NULL AND expires_at > ?`,
			sha256(token),
			kind,
			Date.now(),
		) ?? null
	);
}

export class LinkUsedError extends Error {}

/** Marks the link used. Throws LinkUsedError if it already was, e.g. by a second submit racing this one. */
export function useLink(token: string) {
	const { changes } = run('UPDATE tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL', Date.now(), sha256(token));
	if (!changes) throw new LinkUsedError('This link has already been used.');
}

// ---------- login throttling ----------

// In-memory is enough for a single small server; it resets on restart.
const failures = new Map<string, { count: number; until: number }>();
const MAX_FAILURES = 8;
const LOCKOUT_MS = 15 * 60 * 1000;

/** Pass a higher max for keys shared by many visitors, like an email across all IPs. */
export function isLockedOut(key: string, max = MAX_FAILURES) {
	const f = failures.get(key);
	if (!f) return false;
	if (f.until < Date.now()) {
		failures.delete(key);
		return false;
	}
	return f.count >= max;
}

export function recordFailure(key: string) {
	const f = failures.get(key);
	if (f && f.until > Date.now()) f.count++;
	else failures.set(key, { count: 1, until: Date.now() + LOCKOUT_MS });
}

export function clearFailures(key: string) {
	failures.delete(key);
}
