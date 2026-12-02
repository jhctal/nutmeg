// Works out how two people are related. Pure code with no database access,
// so the tree page can run it in the browser too.
import type { PartnerStatus, Sex } from './people';

export interface Kinship {
	parents: [number, number][];
	partners: { a: number; b: number; status: PartnerStatus }[];
	sex: Record<number, Sex | null>;
	names: Record<number, string>;
}

export interface Relationship {
	/** e.g. "great-grandmother", "first cousin once removed", "sister-in-law" */
	label: string;
	/** A short explanation, e.g. "Common ancestors: Edith & Albert Brown". */
	detail?: string;
}

const ENDED: PartnerStatus[] = ['divorced', 'separated'];

export function ordinal(n: number) {
	const suffix = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th';
	return `${n}${suffix}`;
}

const ORDINAL_WORDS = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];
const ordinalWord = (n: number) => ORDINAL_WORDS[n] ?? ordinal(n);

/** "", "great-", "great-great-", then "3rd great-" and so on. */
function greats(k: number) {
	if (k <= 0) return '';
	if (k <= 2) return 'great-'.repeat(k);
	return `${ordinal(k)} great-`;
}

function removed(n: number) {
	if (n === 0) return '';
	if (n === 1) return ' once removed';
	if (n === 2) return ' twice removed';
	return ` ${n} times removed`;
}

const word = (sex: Sex | null | undefined, female: string, male: string, neutral: string) =>
	sex === 'female' ? female : sex === 'male' ? male : neutral;

/** Names a blood relation where `a` and `b` are generations up to the common ancestor. */
function bloodLabel(a: number, b: number, sex: Sex | null | undefined, half: boolean) {
	const h = half ? 'half-' : '';
	if (a === 0 && b === 0) return 'you';
	if (b === 0) {
		const base = word(sex, 'mother', 'father', 'parent');
		return a === 1 ? base : `${greats(a - 2)}grand${base}`;
	}
	if (a === 0) {
		const base = word(sex, 'daughter', 'son', 'child');
		return b === 1 ? base : `${greats(b - 2)}grand${base === 'child' ? 'child' : base}`;
	}
	if (a === 1 && b === 1) return h + word(sex, 'sister', 'brother', 'sibling');
	if (b === 1) return h + greats(a - 2) + word(sex, 'aunt', 'uncle', 'aunt/uncle');
	if (a === 1) return h + greats(b - 2) + word(sex, 'niece', 'nephew', 'niece/nephew');
	return `${half ? 'half ' : ''}${ordinalWord(Math.min(a, b) - 1)} cousin${removed(Math.abs(a - b))}`;
}

export function makeRelationshipFinder(k: Kinship) {
	const parentsOf = new Map<number, number[]>();
	for (const [p, c] of k.parents) (parentsOf.get(c) ?? parentsOf.set(c, []).get(c)!).push(p);
	const partnersOf = new Map<number, { id: number; status: PartnerStatus }[]>();
	for (const { a, b, status } of k.partners) {
		(partnersOf.get(a) ?? partnersOf.set(a, []).get(a)!).push({ id: b, status });
		(partnersOf.get(b) ?? partnersOf.set(b, []).get(b)!).push({ id: a, status });
	}

	const ancestorCache = new Map<number, Map<number, number>>();
	/** Every ancestor of id (including id itself) with the fewest generations to reach them. */
	function ancestors(id: number) {
		let found = ancestorCache.get(id);
		if (found) return found;
		found = new Map([[id, 0]]);
		let frontier = [id];
		for (let depth = 1; frontier.length; depth++) {
			const next: number[] = [];
			for (const person of frontier) {
				for (const p of parentsOf.get(person) ?? []) {
					if (!found.has(p)) {
						found.set(p, depth);
						next.push(p);
					}
				}
			}
			frontier = next;
		}
		ancestorCache.set(id, found);
		return found;
	}

	/** Blood relation of `to` from `from`'s point of view, or null if they share no ancestor. */
	function blood(from: number, to: number) {
		const up = ancestors(from);
		const theirs = ancestors(to);
		let best: { a: number; b: number } | null = null;
		let common: number[] = [];
		for (const [id, a] of up) {
			const b = theirs.get(id);
			if (b === undefined) continue;
			if (!best || a + b < best.a + best.b) {
				best = { a, b };
				common = [id];
			} else if (a === best.a && b === best.b) {
				common.push(id);
			}
		}
		if (!best) return null;
		// "Half" only when the two lines split at children who both have two parents
		// recorded and share just one. If a parent is missing we can't tell, so
		// assume a full relation rather than call someone's aunt a half-aunt.
		let half = false;
		if (best.a > 0 && best.b > 0 && common.length === 1) {
			const branch = (anc: Map<number, number>, depth: number) =>
				[...anc].find(([id, d]) => d === depth && parentsOf.get(id)?.includes(common[0]))?.[0];
			const twoParents = (id: number | undefined) => id !== undefined && parentsOf.get(id)?.length === 2;
			half = twoParents(branch(up, best.a - 1)) && twoParents(branch(theirs, best.b - 1));
		}
		return { ...best, common, label: bloodLabel(best.a, best.b, k.sex[to], half) };
	}

	const commonText = (ids: number[]) =>
		`Common ancestor${ids.length > 1 ? 's' : ''}: ${ids.map((id) => k.names[id] ?? 'unknown').join(' & ')}`;

	function spouseWord(of: number, status: PartnerStatus) {
		const ex = ENDED.includes(status) ? 'ex-' : '';
		if (status === 'partner') return 'partner';
		return ex + word(k.sex[of], 'wife', 'husband', 'spouse');
	}

	/** Partners, current relationships first. */
	const partnersByPreference = (id: number) =>
		[...(partnersOf.get(id) ?? [])].sort((x, y) => Number(ENDED.includes(x.status)) - Number(ENDED.includes(y.status)));

	return function relationship(from: number, to: number): Relationship | null {
		if (from === to) return { label: 'you' };

		const direct = blood(from, to);
		if (direct) {
			const isLine = direct.a === 0 || direct.b === 0;
			return { label: direct.label, detail: isLine ? undefined : commonText(direct.common) };
		}

		// Their partner (or ex) is me.
		const mine = partnersOf.get(from)?.find((p) => p.id === to);
		if (mine) return { label: spouseWord(to, mine.status) };

		// They are a blood relative of my partner: in-laws and stepchildren.
		for (const p of partnersByPreference(from)) {
			const rel = blood(p.id, to);
			if (!rel) continue;
			const via = `your ${spouseWord(p.id, p.status)} ${k.names[p.id] ?? ''}`.trim();
			const sex = k.sex[to];
			if (!ENDED.includes(p.status)) {
				if (rel.a === 1 && rel.b === 0) return { label: word(sex, 'mother-in-law', 'father-in-law', 'parent-in-law'), detail: `Parent of ${via}` };
				if (rel.a === 1 && rel.b === 1) return { label: word(sex, 'sister-in-law', 'brother-in-law', 'sibling-in-law'), detail: `Sibling of ${via}` };
				if (rel.a === 0 && rel.b === 1) return { label: word(sex, 'stepdaughter', 'stepson', 'stepchild'), detail: `Child of ${via}` };
				if (rel.a === 0) return { label: `step-${rel.label}`, detail: `${rel.label[0].toUpperCase()}${rel.label.slice(1)} of ${via}` };
			}
			return { label: `${spouseWord(p.id, p.status)}'s ${rel.label}`, detail: `${rel.label[0].toUpperCase()}${rel.label.slice(1)} of ${via}` };
		}

		// Their partner is my blood relative: siblings-in-law, children-in-law, step-parents.
		for (const q of partnersByPreference(to)) {
			const rel = blood(from, q.id);
			if (!rel) continue;
			const sex = k.sex[to];
			const spouse = spouseWord(to, q.status);
			const detail = `${spouse[0].toUpperCase()}${spouse.slice(1)} of your ${rel.label} ${k.names[q.id] ?? ''}`.trim();
			if (!ENDED.includes(q.status)) {
				// Same position as their partner, but named for their own sex.
				const same = bloodLabel(rel.a, rel.b, sex, false);
				if (rel.a === 1 && rel.b === 1) return { label: word(sex, 'sister-in-law', 'brother-in-law', 'sibling-in-law'), detail };
				if (rel.a === 0) return { label: `${same}-in-law`, detail };
				if (rel.b === 0 && rel.a === 1) return { label: word(sex, 'stepmother', 'stepfather', 'step-parent'), detail };
				if (rel.b === 1) return { label: `${same} by marriage`, detail };
			}
			return { label: `${spouse} of your ${rel.label}`, detail };
		}

		return null;
	};
}
