// Positions people for the tree view. The layouts share the same building blocks:
//
// - focus: an "hourglass" around one person. Their ancestors branch upwards
//   (two parents each, so lines never cross), their partners sit beside them,
//   siblings either side in birth order, and descendants hang below.
// - family: everyone. Each family is laid out from its oldest ancestor down,
//   then families that married in are packed alongside, nearest to where they join.
// - radial: the family layout bent into rings, oldest generation in the middle.
//
// x and y are a node's centre in pixels; row is its generation.
import type { TreeData } from '../lib/people';

export const CARD_W = 184;
export const CARD_H = 62;
export const ROW_H = CARD_H + 84;
const PARTNER_GAP = 28;
const SIBLING_GAP = 20;
const BRANCH_GAP = 44;
const RING_GAP = 190;
/** Minimum distance between neighbouring dots on a ring. */
const DOT_SPACING = 30;

export interface Placed {
	x: number;
	y: number;
	row: number;
	/** Radial layout only: direction from the centre (0 is straight up, clockwise) and distance. */
	angle?: number;
	r?: number;
}

export type Positions = Map<number, Placed>;

/** A set of placed cards plus the occupied span of each row, used to pack boxes side by side. */
class Box {
	nodes = new Map<number, { x: number; row: number }>();
	rows = new Map<number, [number, number]>();

	add(id: number, x: number, row: number) {
		this.nodes.set(id, { x, row });
		const span = this.rows.get(row);
		const l = x - CARD_W / 2;
		const r = x + CARD_W / 2;
		this.rows.set(row, span ? [Math.min(span[0], l), Math.max(span[1], r)] : [l, r]);
	}

	shift(dx: number) {
		for (const n of this.nodes.values()) n.x += dx;
		for (const span of this.rows.values()) {
			span[0] += dx;
			span[1] += dx;
		}
		return this;
	}

	merge(other: Box) {
		for (const [id, n] of other.nodes) this.add(id, n.x, n.row);
	}

	x(id: number) {
		return this.nodes.get(id)!.x;
	}

	get empty() {
		return this.nodes.size === 0;
	}
}

/** Smallest shift for `right` so it clears `left` on every row they share. -Infinity if they share none. */
function clearance(left: Box, right: Box, gap: (row: number) => number) {
	let dx = -Infinity;
	for (const [row, [l]] of right.rows) {
		const span = left.rows.get(row);
		if (span) dx = Math.max(dx, span[1] + gap(row) - l);
	}
	return dx;
}

export function makeLayouts(data: TreeData) {
	const byId = new Map(data.people.map((p) => [p.id, p]));
	const parentsOf = new Map<number, number[]>();
	const childrenOf = new Map<number, number[]>();
	for (const [p, c] of data.parents) {
		(parentsOf.get(c) ?? parentsOf.set(c, []).get(c)!).push(p);
		(childrenOf.get(p) ?? childrenOf.set(p, []).get(p)!).push(c);
	}
	const ended = (s: string) => s === 'divorced' || s === 'separated';
	const partnersOf = new Map<number, { id: number; ended: boolean }[]>();
	for (const x of data.partners) {
		(partnersOf.get(x.a) ?? partnersOf.set(x.a, []).get(x.a)!).push({ id: x.b, ended: ended(x.status) });
		(partnersOf.get(x.b) ?? partnersOf.set(x.b, []).get(x.b)!).push({ id: x.a, ended: ended(x.status) });
	}

	const parents = (id: number) => parentsOf.get(id) ?? [];
	const children = (id: number) => childrenOf.get(id) ?? [];

	/** Oldest first; unknown birth dates go last, in the order they were added. */
	const byBirth = (a: number, b: number) => {
		const da = byId.get(a)?.birth_date ?? '9999';
		const db = byId.get(b)?.birth_date ?? '9999';
		return da < db ? -1 : da > db ? 1 : a - b;
	};

	/** Fathers on the left, mothers on the right, as on most charts. */
	const sideOrder = (a: number, b: number) => {
		const rank = (id: number) => ({ male: 0, other: 1, female: 2 })[byId.get(id)?.sex ?? 'other'] ?? 1;
		return rank(a) - rank(b) || a - b;
	};

	/** Partners, then anyone they've had children with but aren't recorded as partners with. */
	function coParents(id: number) {
		const out = [...(partnersOf.get(id) ?? [])].sort((x, y) => Number(x.ended) - Number(y.ended)).map((x) => x.id);
		for (const c of children(id)) for (const p of parents(c)) if (p !== id && !out.includes(p)) out.push(p);
		return out;
	}

	/**
	 * `id`, their partners on the same row, and all their descendants below.
	 * Anyone already in `placed` is skipped, so each person appears once.
	 */
	function descend(id: number, row: number, placed: Set<number>): Box {
		placed.add(id);
		const box = new Box();
		const partners = coParents(id).filter((p) => !placed.has(p));
		for (const p of partners) placed.add(p);

		// With two or more partners, the second sits on the left so both couples are adjacent.
		const line = partners.length >= 2 ? [partners[1], id, partners[0], ...partners.slice(2)] : [id, ...partners];
		line.forEach((p, i) => box.add(p, i * (CARD_W + PARTNER_GAP), row));

		// Children are grouped by their other parent, in the same left-to-right order
		// as the parents, so no line has to cross another family's.
		const groups = new Map<number | null, number[]>();
		for (const p of line) if (p !== id) groups.set(p, []);
		groups.set(null, []);
		for (const c of [...children(id)].sort(byBirth)) {
			if (placed.has(c)) continue;
			const other = parents(c).find((p) => p !== id);
			const key = other !== undefined && groups.has(other) ? other : null;
			groups.get(key)!.push(c);
		}
		const order = line.map((p) => (p === id ? null : p));

		const band = new Box();
		let pushed = 0;
		let count = 0;
		for (const key of order) {
			const kids = groups.get(key)!.filter((c) => !placed.has(c));
			if (!kids.length) continue;
			const group = new Box();
			const anchors: number[] = [];
			for (const c of kids) {
				const sub = descend(c, row + 1, placed);
				if (!group.empty) sub.shift(clearance(group, sub, () => SIBLING_GAP));
				anchors.push(sub.x(c));
				group.merge(sub);
			}
			// Centre the children under their parents' join, then push right if that
			// would overlap the previous group.
			const join = key === null ? box.x(id) : (box.x(id) + box.x(key)) / 2;
			group.shift(join - (anchors[0] + anchors.at(-1)!) / 2);
			const push = band.empty ? 0 : Math.max(0, clearance(band, group, () => BRANCH_GAP));
			group.shift(push);
			pushed += push;
			count++;
			band.merge(group);
		}
		// Pushing only ever moves groups right, so shift them all back by the average.
		if (count) band.shift(-pushed / count);
		box.merge(band);
		return box;
	}

	/** `id` and their ancestors above, each person centred under their parents. */
	function ascend(id: number, row: number, placed: Set<number>): Box {
		placed.add(id);
		const ps = parents(id).filter((p) => !placed.has(p)).sort(sideOrder);
		const box = new Box();
		if (ps.length === 0) {
			box.add(id, 0, row);
			return box;
		}
		const [a, b] = ps;
		const left = ascend(a, row - 1, placed);
		if (b !== undefined) {
			const right = ascend(b, row - 1, placed);
			// The couple sits close together; their own families need more room.
			right.shift(clearance(left, right, (r) => (r === row - 1 ? PARTNER_GAP : BRANCH_GAP)));
			box.merge(left);
			box.merge(right);
			box.add(id, (box.x(a) + box.x(b)) / 2, row);
		} else {
			box.merge(left);
			box.add(id, box.x(a), row);
		}
		return box;
	}

	function focus(id: number): Positions {
		const placed = new Set<number>();
		const box = ascend(id, 0, placed);
		const down = descend(id, 0, placed);
		box.merge(down.shift(box.x(id) - down.x(id)));

		// Siblings (and half-siblings) either side, older on the left.
		const sibs = new Set<number>();
		for (const p of parents(id)) for (const c of children(p)) if (!placed.has(c)) sibs.add(c);
		const all = [...sibs, id].sort(byBirth);
		const at = all.indexOf(id);
		let [l, r] = box.rows.get(0)!;
		for (const s of all.slice(0, at).reverse()) {
			box.add(s, l - SIBLING_GAP - CARD_W / 2, 0);
			l -= SIBLING_GAP + CARD_W;
		}
		for (const s of all.slice(at + 1)) {
			box.add(s, r + SIBLING_GAP + CARD_W / 2, 0);
			r += SIBLING_GAP + CARD_W;
		}
		return snapshot(box.shift(-box.x(id)));
	}

	/** How many descendants someone has, counting partners, to pick the biggest family first. */
	function familySize(id: number) {
		const seen = new Set<number>();
		const stack = [id];
		while (stack.length) {
			const p = stack.pop()!;
			if (seen.has(p)) continue;
			seen.add(p);
			stack.push(...children(p), ...coParents(p));
		}
		return seen.size;
	}

	function family(preferred: number | null): Positions {
		// Generation numbers across the whole graph, starting from the preferred person.
		const gen = new Map<number, number>();
		const starts = [...(preferred !== null && byId.has(preferred) ? [preferred] : []), ...byId.keys()];
		for (const start of starts) {
			if (gen.has(start)) continue;
			gen.set(start, 0);
			const queue = [start];
			while (queue.length) {
				const p = queue.shift()!;
				const g = gen.get(p)!;
				const visit = (q: number, v: number) => {
					if (!gen.has(q)) {
						gen.set(q, v);
						queue.push(q);
					}
				};
				parents(p).forEach((q) => visit(q, g - 1));
				children(p).forEach((q) => visit(q, g + 1));
				coParents(p).forEach((q) => visit(q, g));
			}
		}

		const placed = new Set<number>();
		const all = new Box();
		while (placed.size < byId.size) {
			// Next family: the oldest unplaced ancestor with the most descendants.
			const unplaced = [...byId.keys()].filter((id) => !placed.has(id));
			const roots = unplaced.filter((id) => parents(id).every((p) => placed.has(p)));
			const root = (roots.length ? roots : unplaced).sort((a, b) => familySize(b) - familySize(a) || byBirth(a, b))[0];
			const box = descend(root, gen.get(root)!, placed);
			if (all.empty) {
				all.merge(box);
				continue;
			}
			// Put it on whichever side brings it closest to the relatives it connects to.
			const targets: number[] = [];
			for (const [id] of box.nodes) {
				for (const q of [...children(id), ...coParents(id)]) {
					if (all.nodes.has(q)) targets.push(all.x(q) - box.x(id));
				}
			}
			const want = targets.length ? targets.reduce((s, t) => s + t, 0) / targets.length : Infinity;
			const right = clearance(all, box, () => BRANCH_GAP * 2);
			const left = -clearance(box, all, () => BRANCH_GAP * 2);
			let dx: number;
			if (right === -Infinity) dx = Number.isFinite(want) ? want : 0;
			else dx = Math.abs(left - want) < Math.abs(right - want) ? left : right;
			all.merge(box.shift(dx));
		}
		return snapshot(all);
	}

	function radial(preferred: number | null): Positions {
		const flat = [...family(preferred)];
		const xs = flat.map(([, n]) => n.x);
		const minX = Math.min(...xs);
		// Leave a gap where the two ends of the row meet, at the bottom of the circle.
		const pad = CARD_W + BRANCH_GAP;
		const span = Math.max(...xs) - minX + pad;
		const angleOf = (x: number) => Math.PI + (2 * Math.PI * (x - minX + pad / 2)) / span;

		// Each ring is far enough out for its closest neighbours not to overlap.
		const radius = new Map<number, number>();
		let r = -RING_GAP;
		for (const row of [...new Set(flat.map(([, n]) => n.row))].sort((a, b) => a - b)) {
			const angles = flat.filter(([, n]) => n.row === row).map(([, n]) => angleOf(n.x)).sort((a, b) => a - b);
			let closest = Infinity;
			for (let i = 1; i < angles.length; i++) closest = Math.min(closest, angles[i] - angles[i - 1]);
			const need = angles.length > 1 ? Math.max(DOT_SPACING / closest, 60) : 0;
			r = Math.max(r + RING_GAP, need);
			radius.set(row, r);
		}

		const out: Positions = new Map();
		for (const [id, n] of flat) {
			const angle = angleOf(n.x);
			const r = radius.get(n.row)!;
			out.set(id, { x: r * Math.sin(angle), y: -r * Math.cos(angle), row: n.row, angle, r });
		}
		return out;
	}

	return { focus, family, radial, parents, children, coParents };
}

function snapshot(box: Box): Positions {
	const out: Positions = new Map();
	for (const [id, n] of box.nodes) out.set(id, { x: n.x, y: n.row * ROW_H, row: n.row });
	return out;
}
