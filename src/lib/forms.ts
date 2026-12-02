export const str = (form: FormData, key: string) => String(form.get(key) ?? '').trim();

export function id(value: FormDataEntryValue | string | null | undefined) {
	const n = Number(value);
	return Number.isInteger(n) && n > 0 ? n : null;
}

/** Only allow redirects back into this site. */
export const safeNext = (next: string | null) =>
	next && next.startsWith('/') && !next.startsWith('//') ? next : '/';

export const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
