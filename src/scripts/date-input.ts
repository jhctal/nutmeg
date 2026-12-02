// Formats date fields (inputs with data-date) as people type: digits only,
// with the hyphens in YYYY-MM-DD added for them. A hyphen appears only once
// the digit after it is typed, so year-only (1923) and year-month (1923-05)
// dates stay valid. Anyone typing day-first out of habit (14/05/1923) is
// converted to year-first.

/** Puts up to eight digits into YYYY, YYYY-MM or YYYY-MM-DD shape. */
export function formatDigits(digits: string) {
	const d = digits.replace(/\D/g, '').slice(0, 8);
	if (d.length <= 4) return d;
	if (d.length <= 6) return `${d.slice(0, 4)}-${d.slice(4)}`;
	return `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`;
}

const pad = (n: string) => n.padStart(2, '0');

/** Day-first input: a separator after one or two digits, which a year-first date never has. */
const dayFirstStart = /^\d{1,2}[/.\- ]/;

/** Converts a complete day-first date (14/05/1923 or 05/1923) to year-first, or null. */
export function fromDayFirst(value: string) {
	const v = value.trim();
	const full = v.match(/^(\d{1,2})[/.\- ](\d{1,2})[/.\- ](\d{4})$/);
	if (full) return `${full[3]}-${pad(full[2])}-${pad(full[1])}`;
	const monthYear = v.match(/^(\d{1,2})[/.\- ](\d{4})$/);
	if (monthYear) return `${monthYear[2]}-${pad(monthYear[1])}`;
	return null;
}

const isDateInput = (el: EventTarget | null): el is HTMLInputElement => el instanceof HTMLInputElement && el.matches('[data-date]');

/** Sets the value and puts the cursor after the same number of digits as before. */
function setKeepingCaret(input: HTMLInputElement, value: string, digitsBefore: number) {
	input.value = value;
	let pos = 0;
	for (let seen = 0; pos < value.length && seen < digitsBefore; pos++) if (/\d/.test(value[pos])) seen++;
	input.setSelectionRange(pos, pos);
}

document.addEventListener('input', (e) => {
	const input = e.target;
	if (!isDateInput(input)) return;
	const value = input.value;
	const converted = fromDayFirst(value);
	if (converted) {
		input.value = converted;
		return;
	}
	// Mid-way through typing a day-first date: leave it alone until it's complete.
	if (dayFirstStart.test(value)) return;
	const caret = input.selectionStart ?? value.length;
	const next = formatDigits(value);
	// Re-adds a hyphen if one was deleted, and drops anything that isn't a digit.
	if (next !== value) setKeepingCaret(input, next, value.slice(0, caret).replace(/\D/g, '').length);
});

// Backspace just after a hyphen (or Delete just before one) removes the digit
// beside it. Otherwise the hyphen would be re-added and the cursor would be stuck.
document.addEventListener('keydown', (e) => {
	const input = e.target;
	if (!isDateInput(input)) return;
	const { value, selectionStart: start, selectionEnd: end } = input;
	if (start === null || start !== end) return;

	// In a complete date, typing a digit replaces the next one, so a single
	// wrong digit can be fixed by clicking on it and typing the right one.
	if (/^\d$/.test(e.key) && !e.ctrlKey && !e.metaKey && /^\d{4}-\d{2}-\d{2}$/.test(value) && start < value.length) {
		e.preventDefault();
		const at = value[start] === '-' ? start + 1 : start;
		input.value = value.slice(0, at) + e.key + value.slice(at + 1);
		const after = input.value[at + 1] === '-' ? at + 2 : at + 1;
		input.setSelectionRange(after, after);
		return;
	}

	if (e.key !== 'Backspace' && e.key !== 'Delete') return;
	const back = e.key === 'Backspace';
	if (value[back ? start - 1 : start] !== '-' || dayFirstStart.test(value)) return;
	e.preventDefault();
	const at = back ? start - 2 : start + 1;
	if (at < 0 || at >= value.length) return;
	const without = value.slice(0, at) + value.slice(at + 1);
	setKeepingCaret(input, formatDigits(without), without.slice(0, at).replace(/\D/g, '').length);
});

// If someone leaves a day-first date half-finished, tidy what we can when they move on.
document.addEventListener(
	'blur',
	(e) => {
		const input = e.target;
		if (!isDateInput(input)) return;
		const converted = fromDayFirst(input.value);
		if (converted) input.value = converted;
	},
	true,
);
