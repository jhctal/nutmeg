import { select } from 'd3-selection';
import 'd3-transition';
import { zoom, zoomIdentity, zoomTransform, type ZoomBehavior } from 'd3-zoom';
import type { TreeData } from '../lib/people';
import { makeRelationshipFinder } from '../lib/relationship';
import { CARD_H, CARD_W, makeLayouts, type Placed, type Positions } from './tree-layout';

type TreePerson = TreeData['people'][number];

const SVG_NS = 'http://www.w3.org/2000/svg';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function formatDate(value: string | null) {
	if (!value) return '';
	const [y, m, d] = value.split('-');
	if (!m) return y;
	return d ? `${+d} ${MONTHS[+m - 1]} ${y}` : `${MONTHS[+m - 1]} ${y}`;
}

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}) {
	const el = document.createElementNS(SVG_NS, tag);
	for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
	return el;
}

function html<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...children: (Node | string)[]) {
	const el = Object.assign(document.createElement(tag), props);
	el.append(...children);
	return el;
}

/** Truncate text to fit a width, using the browser's own measurement. */
function fitText(el: SVGTextElement, text: string, width: number) {
	el.textContent = text;
	if (el.getComputedTextLength() <= width) return;
	let lo = 0;
	let hi = text.length;
	while (lo < hi) {
		const mid = (lo + hi + 1) >> 1;
		el.textContent = text.slice(0, mid) + '…';
		if (el.getComputedTextLength() <= width) lo = mid;
		else hi = mid - 1;
	}
	el.textContent = text.slice(0, lo) + '…';
}

export function mountTree(root: HTMLElement, data: TreeData, startId: number | null, openPanel: boolean, meId: number | null, canDelete: boolean) {
	const byId = new Map(data.people.map((p) => [p.id, p]));
	const relationship = makeRelationshipFinder({
		parents: data.parents,
		partners: data.partners,
		sex: Object.fromEntries(data.people.map((p) => [p.id, p.sex])),
		names: Object.fromEntries(data.people.map((p) => [p.id, p.name])),
	});
	const svgEl = root.querySelector<SVGSVGElement>('svg.tree-canvas')!;
	const panel = root.querySelector<HTMLElement>('.tree-panel')!;
	const viewport = svg('g');
	let edgeLayer = svg('g', { class: 'edges' });
	const nodeLayer = svg('g', { class: 'nodes' });
	viewport.append(edgeLayer, nodeLayer);
	svgEl.append(viewport);

	// ---------- layout ----------

	type Mode = 'focus' | 'family' | 'radial';
	const MODES: Mode[] = ['radial', 'focus', 'family'];
	const MODE_KEY = 'tree-mode';
	const layouts = makeLayouts(data);
	const known = (id: number | null | undefined): id is number => id != null && byId.has(id);
	let mode: Mode = (() => {
		try {
			const saved = localStorage.getItem(MODE_KEY) as Mode;
			return MODES.includes(saved) ? saved : 'radial';
		} catch {
			return 'radial';
		}
	})();
	let focusId = [startId, meId, data.homeId].find(known) ?? data.people[0].id;
	let pos: Positions = new Map();
	let selected: number | null = null;

	const at = (id: number) => pos.get(id)!;

	/** Someone in the focused view with parents, partners or children not on screen. */
	const hasHidden = (id: number) => [...layouts.parents(id), ...layouts.children(id), ...layouts.coParents(id)].some((q) => !pos.has(q));

	// ---------- cards ----------

	const cards = new Map<number, SVGGElement>();

	function makeCard(p: TreePerson) {
		const card = svg('g', {
			class: `card ${p.sex ?? ''} ${p.deceased ? 'deceased' : ''}`,
			'data-id': p.id,
			tabindex: 0,
			role: 'button',
			'aria-label': p.name,
		});
		// Each node has a card form and a dot form (for the circle view); CSS shows one.
		const body = svg('g', { class: 'card-body' });
		body.append(
			svg('rect', { width: CARD_W, height: CARD_H, rx: 10, class: 'card-bg' }),
			svg('rect', { width: 5, height: CARD_H - 16, x: 8, y: 8, rx: 2.5, class: 'card-stripe' }),
		);
		const name = svg('text', { x: 22, y: 25, class: 'card-name' });
		const sub = svg('text', { x: 22, y: 44, class: 'card-sub' });
		const more = svg('text', { x: CARD_W - 14, y: CARD_H - 11, class: 'card-more', 'text-anchor': 'middle' });
		more.textContent = '+';
		body.append(name, sub, more);
		if (p.deceased) {
			const cross = svg('text', { x: CARD_W - 14, y: 20, class: 'card-cross', 'text-anchor': 'middle' });
			cross.textContent = '✝';
			body.append(cross);
		}
		const dot = svg('g', { class: 'dot-body' });
		const label = svg('text', { class: 'dot-label', dy: '0.35em' });
		label.textContent = p.short;
		dot.append(svg('circle', { r: 9, class: 'dot' }), label);
		card.append(body, dot);
		// Text can only be measured once it's in the document.
		nodeLayer.append(card);
		fitText(name, p.short, CARD_W - 32);
		fitText(sub, [p.nickname && `“${p.nickname}”`, p.years].filter(Boolean).join(' · ') || ' ', CARD_W - 32);

		card.addEventListener('click', (e) => {
			e.stopPropagation();
			selectPerson(p.id, false);
		});
		card.addEventListener('keydown', (e) => {
			if (e.key === 'Enter' || e.key === ' ') {
				e.preventDefault();
				selectPerson(p.id, false);
			}
		});
		return card;
	}

	/** Lays out the current view. Cards that stay slide to their new place; others fade. */
	function render(animate: boolean) {
		const home = [meId, data.homeId].find(known) ?? null;
		pos = mode === 'focus' ? layouts.focus(focusId) : mode === 'family' ? layouts.family(home) : layouts.radial(home);
		root.classList.toggle('animate', animate);
		root.classList.toggle('radial', mode === 'radial');
		for (const [id, card] of cards) {
			if (pos.has(id)) continue;
			cards.delete(id);
			if (animate) {
				card.classList.add('leaving');
				setTimeout(() => card.remove(), 300);
			} else card.remove();
		}
		for (const id of pos.keys()) {
			const n = at(id);
			const transform = mode === 'radial' ? `translate(${n.x}px, ${n.y}px)` : `translate(${n.x - CARD_W / 2}px, ${n.y - CARD_H / 2}px)`;
			let card = cards.get(id);
			if (!card) {
				card = makeCard(byId.get(id)!);
				cards.set(id, card);
				if (animate) {
					const entering = card;
					entering.classList.add('entering');
					requestAnimationFrame(() => requestAnimationFrame(() => entering.classList.remove('entering')));
				}
			}
			card.style.transform = transform;
			card.classList.toggle('focus', mode === 'focus' && id === focusId);
			card.classList.toggle('selected', id === selected);
			card.classList.toggle('more', mode === 'focus' && hasHidden(id));
			if (mode === 'radial') placeLabel(card.querySelector<SVGTextElement>('.dot-label')!, n);
		}
		drawEdges(animate);
	}

	/** Names point outwards from the centre, flipped on the left so they never read upside down. */
	function placeLabel(label: SVGTextElement, n: Placed) {
		if (!n.r) {
			Object.entries({ x: 0, y: 24, transform: '', 'text-anchor': 'middle' }).forEach(([k, v]) => label.setAttribute(k, String(v)));
			return;
		}
		const deg = ((n.angle! * 180) / Math.PI - 90 + 360) % 360;
		const flip = deg > 90 && deg < 270;
		label.setAttribute('x', String(flip ? -15 : 15));
		label.setAttribute('y', '0');
		label.setAttribute('transform', `rotate(${flip ? deg - 180 : deg})`);
		label.setAttribute('text-anchor', flip ? 'end' : 'start');
	}

	// ---------- edges ----------

	function drawEdges(animate: boolean) {
		const layer = svg('g', { class: animate ? 'edges fade' : 'edges' });
		edgeLayer.replaceWith(layer);
		edgeLayer = layer;
		if (mode === 'radial') return drawRings(layer);
		const shown = (id: number) => pos.has(id);

		// Couples: recorded partners, plus any two parents of a child on screen.
		const couples = new Map<string, boolean>();
		for (const x of data.partners) {
			if (shown(x.a) && shown(x.b)) couples.set(`${x.a}-${x.b}`, x.status === 'divorced' || x.status === 'separated');
		}
		const families = new Map<string, { parents: number[]; children: number[] }>();
		for (const id of pos.keys()) {
			const ps = layouts.parents(id).filter(shown).sort((a, b) => a - b);
			if (!ps.length) continue;
			const key = ps.join('-');
			(families.get(key) ?? families.set(key, { parents: ps, children: [] }).get(key)!).children.push(id);
			if (ps.length === 2 && !couples.has(key)) couples.set(key, false);
		}
		for (const [key, ended] of couples) {
			const [a, b] = key.split('-').map(Number).map(at).sort((p, q) => p.x - q.x);
			layer.append(svg('path', { d: `M${a.x + CARD_W / 2},${a.y} L${b.x - CARD_W / 2},${b.y}`, class: ended ? 'edge ended' : 'edge' }));
		}

		// Each family's line to its children gets its own height in the gap below
		// the parents, so lines belonging to different families never run together.
		const plans = [...families.values()].map((f) => {
			const ps = f.parents.map(at);
			const kids = f.children.map(at);
			const ux = ps.reduce((s, p) => s + p.x, 0) / ps.length;
			const xs = [ux, ...kids.map((k) => k.x)];
			return {
				ux,
				uy: ps.length === 2 ? (ps[0].y + ps[1].y) / 2 : ps[0].y + CARD_H / 2,
				bottom: Math.max(...ps.map((p) => p.y)) + CARD_H / 2,
				kids,
				lo: Math.min(...xs),
				hi: Math.max(...xs),
				couple: ps.length === 2,
				level: 0,
			};
		});
		const levelEnds = new Map<number, number[]>();
		for (const plan of [...plans].sort((a, b) => a.lo - b.lo)) {
			const ends = levelEnds.get(plan.bottom) ?? levelEnds.set(plan.bottom, []).get(plan.bottom)!;
			plan.level = ends.findIndex((end) => end + 16 < plan.lo);
			if (plan.level === -1) plan.level = ends.length;
			ends[plan.level] = plan.hi;
		}
		for (const plan of plans) {
			const childTop = Math.min(...plan.kids.map((k) => k.y)) - CARD_H / 2;
			const railY = Math.min(plan.bottom + 20 + plan.level * 12, childTop - 12);
			let d = `M${plan.ux},${plan.uy} V${railY}`;
			if (plan.lo < plan.hi) d += ` M${plan.lo},${railY} H${plan.hi}`;
			for (const k of plan.kids) d += ` M${k.x},${railY} V${k.y - CARD_H / 2}`;
			layer.append(svg('path', { d, class: 'edge' }));
			if (plan.couple) layer.append(svg('circle', { cx: plan.ux, cy: plan.uy, r: 3.5, class: 'union' }));
		}
	}

	/** Families on the same ring join along an arc; children branch outwards on curves. */
	function drawRings(layer: SVGGElement) {
		const polar = (angle: number, r: number) => `${r * Math.sin(angle)},${-r * Math.cos(angle)}`;
		const families = new Map<string, { parents: number[]; children: number[] }>();
		for (const id of pos.keys()) {
			const ps = layouts.parents(id).filter((q) => pos.has(q)).sort((a, b) => a - b);
			if (!ps.length) continue;
			const key = ps.join('-');
			(families.get(key) ?? families.set(key, { parents: ps, children: [] }).get(key)!).children.push(id);
		}
		const couples = new Map<string, boolean>();
		for (const x of data.partners) {
			if (pos.has(x.a) && pos.has(x.b)) couples.set(`${x.a}-${x.b}`, x.status === 'divorced' || x.status === 'separated');
		}
		for (const f of families.values()) if (f.parents.length === 2 && !couples.has(f.parents.join('-'))) couples.set(f.parents.join('-'), false);

		// A faint circle for each generation.
		for (const r of new Set([...pos.values()].map((n) => n.r!))) if (r) layer.append(svg('circle', { r, class: 'ring' }));

		for (const [key, ended] of couples) {
			const [a, b] = key.split('-').map(Number).map(at).sort((p, q) => p.angle! - q.angle!);
			const d =
				a.r === b.r && a.r
					? `M${a.x},${a.y} A${a.r},${a.r} 0 ${b.angle! - a.angle! > Math.PI ? 1 : 0} 1 ${b.x},${b.y}`
					: `M${a.x},${a.y} L${b.x},${b.y}`;
			layer.append(svg('path', { d, class: ended ? 'edge ended' : 'edge' }));
		}
		for (const f of families.values()) {
			const ps = f.parents.map(at);
			const angle = ps.reduce((s, p) => s + p.angle!, 0) / ps.length;
			const r = ps.reduce((s, p) => s + p.r!, 0) / ps.length;
			let d = '';
			for (const c of f.children.map(at)) {
				const mid = (r + c.r!) / 2;
				d += `M${polar(angle, r)} C${polar(angle, mid)} ${polar(c.angle!, mid)} ${polar(c.angle!, c.r!)} `;
			}
			layer.append(svg('path', { d, class: 'edge' }));
			if (ps.length === 2) {
				const [x, y] = polar(angle, r).split(',');
				layer.append(svg('circle', { cx: x, cy: y, r: 3, class: 'union' }));
			}
		}
	}

	// ---------- zoom ----------

	const zoomer: ZoomBehavior<SVGSVGElement, unknown> = zoom<SVGSVGElement, unknown>()
		.scaleExtent([0.08, 2.5])
		.on('zoom', (e) => viewport.setAttribute('transform', e.transform.toString()));
	const sel = select(svgEl).call(zoomer).on('dblclick.zoom', null);
	const size = () => svgEl.getBoundingClientRect();

	function bounds() {
		const xs = [...pos.values()].map((n) => n.x);
		const ys = [...pos.values()].map((n) => n.y);
		// Room for a card, or for a dot's name pointing outwards.
		const [w, h] = mode === 'radial' ? [240, 240] : [CARD_W, CARD_H];
		const x = Math.min(...xs) - w / 2;
		const y = Math.min(...ys) - h / 2;
		return { x, y, w: Math.max(...xs) + w / 2 - x, h: Math.max(...ys) + h / 2 - y };
	}

	const fitScale = () => {
		const { width, height } = size();
		const b = bounds();
		return Math.min(1.1, 0.9 * Math.min(width / b.w, height / b.h));
	};

	function moveTo(t: ReturnType<typeof zoomIdentity.scale>, animate: boolean) {
		(animate ? sel.transition().duration(500) : sel).call(zoomer.transform as never, t);
	}

	function fit(animate = true) {
		const { width, height } = size();
		const b = bounds();
		const k = fitScale();
		moveTo(zoomIdentity.translate(width / 2 - (b.x + b.w / 2) * k, height / 2 - (b.y + b.h / 2) * k).scale(k), animate);
	}

	function centerOn(id: number, animate = true, scale?: number) {
		const { width, height } = size();
		const { x, y } = at(id);
		const k = scale ?? Math.min(1.2, Math.max(zoomTransform(svgEl).k, 0.5));
		moveTo(zoomIdentity.translate(width / 2 - x * k, height / 2 - y * k).scale(k), animate);
	}

	root.querySelector('[data-zoom="in"]')?.addEventListener('click', () => sel.transition().duration(250).call(zoomer.scaleBy as never, 1.3));
	root.querySelector('[data-zoom="out"]')?.addEventListener('click', () => sel.transition().duration(250).call(zoomer.scaleBy as never, 1 / 1.3));
	root.querySelector('[data-zoom="fit"]')?.addEventListener('click', () => fit());

	// ---------- view toggle ----------

	const modeButtons = root.querySelectorAll<HTMLButtonElement>('[data-mode]');
	const showMode = () => modeButtons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));

	function setMode(next: Mode) {
		if (next === mode) return;
		mode = next;
		showMode();
		try {
			localStorage.setItem(MODE_KEY, mode);
		} catch {}
		if (mode === 'focus' && selected !== null) focusId = selected;
		render(true);
		if (mode === 'focus') centerOn(focusId);
		else if (mode === 'family' && selected !== null) centerOn(selected);
		else fit();
		remember(false);
	}
	modeButtons.forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode as Mode)));

	// ---------- selection & details panel ----------

	function showPanel(id: number | null) {
		if (selected !== null) cards.get(selected)?.classList.remove('selected');
		selected = id;
		if (id === null) {
			panel.hidden = true;
			return;
		}
		cards.get(id)?.classList.add('selected');
		renderPanel(byId.get(id)!);
	}

	function selectPerson(id: number, move: boolean) {
		// The focused view re-centres on whoever you pick.
		const refocus = mode === 'focus' && id !== focusId;
		if (refocus) {
			focusId = id;
			render(true);
			centerOn(id);
		} else if (move) centerOn(id);
		showPanel(id);
		remember(refocus);
	}

	function clearSelection() {
		showPanel(null);
		remember(false);
	}

	svgEl.addEventListener('click', clearSelection);

	// ---------- back & home ----------

	// Each re-centre in the focused view is a browser history entry, so Back
	// (the button here or the browser's own) returns to the previous person.
	interface ViewState {
		focus: number;
		selected: number | null;
		depth: number;
	}
	const saved = (): ViewState | null => (known(history.state?.focus) ? history.state : null);
	const depth = () => saved()?.depth ?? 0;
	const home = [meId, data.homeId].find(known);
	const backButton = root.querySelector<HTMLButtonElement>('[data-nav="back"]');
	const homeButton = root.querySelector<HTMLButtonElement>('[data-nav="home"]');
	if (homeButton && meId === undefined) homeButton.textContent = 'Start';

	function remember(push: boolean) {
		const state: ViewState = { focus: focusId, selected, depth: depth() + (push ? 1 : 0) };
		const url = selected === null ? location.pathname : `?focus=${selected}`;
		if (push) history.pushState(state, '', url);
		else history.replaceState(state, '', url);
		updateNav();
	}

	function updateNav() {
		const focused = mode === 'focus';
		if (backButton) backButton.hidden = !focused || depth() === 0;
		if (homeButton) homeButton.hidden = !focused || home === undefined || focusId === home;
		backButton?.parentElement?.toggleAttribute('hidden', !!backButton?.hidden && !!homeButton?.hidden);
	}

	backButton?.addEventListener('click', () => history.back());
	homeButton?.addEventListener('click', () => home !== undefined && selectPerson(home, true));

	window.addEventListener('popstate', () => {
		const state = saved();
		const next = state?.focus ?? home ?? focusId;
		if (mode === 'focus' && next !== focusId) {
			focusId = next;
			render(true);
			centerOn(next);
		} else focusId = next;
		showPanel(state && known(state.selected) ? state.selected : null);
		updateNav();
	});

	function relLinks(label: string, ids: number[]) {
		if (!ids.length) return null;
		const wrap = html('div', { className: 'panel-rel' }, html('span', { className: 'muted small' }, label));
		const list = html('div', { className: 'panel-chips' });
		for (const id of ids) {
			const p = byId.get(id);
			if (!p) continue;
			list.append(html('button', { type: 'button', className: 'chip', onclick: () => selectPerson(id, true) }, p.short));
		}
		wrap.append(list);
		return wrap;
	}

	function renderPanel(p: TreePerson) {
		panel.hidden = false;
		panel.replaceChildren();
		const close = html('button', { type: 'button', className: 'panel-close', ariaLabel: 'Close', onclick: clearSelection }, '×');
		const heading = html('h2', {}, p.name);
		const sub = html('p', { className: 'muted panel-sub' }, [p.nickname && `“${p.nickname}”`, p.years, p.deceased ? 'Deceased' : ''].filter(Boolean).join(' · ') || 'Dates unknown');

		const rows: [string, string][] = [];
		if (p.birth_family_name) rows.push(['Birth surname', p.birth_family_name]);
		if (p.birth_date || p.birth_place) rows.push(['Born', [formatDate(p.birth_date), p.birth_place].filter(Boolean).join(', ')]);
		if (p.deceased) rows.push(['Passed away', [formatDate(p.death_date) || 'Date unknown', p.death_place].filter(Boolean).join(', ')]);
		if (p.age) rows.push(['Age', p.age]);
		if (p.email) rows.push(['Email', p.email]);
		if (p.phone) rows.push(['Phone', p.phone]);

		const dl = html('dl', { className: 'details' });
		for (const [label, value] of rows) {
			const dd = html('dd');
			if (label === 'Email') dd.append(html('a', { href: `mailto:${value}` }, value));
			else dd.textContent = value;
			dl.append(html('dt', {}, label), dd);
		}

		const partners = data.partners.filter((x) => x.a === p.id || x.b === p.id).map((x) => (x.a === p.id ? x.b : x.a));
		const parents = layouts.parents(p.id);
		const rels = [relLinks('Parents', parents), relLinks('Partners', partners), relLinks('Children', layouts.children(p.id))].filter(
			(x): x is HTMLDivElement => !!x,
		);

		const actions = html(
			'div',
			{ className: 'panel-actions' },
			html('a', { className: 'button primary', href: `/people/${p.id}` }, 'Full profile'),
			html('a', { className: 'button', href: `/people/${p.id}/edit` }, 'Edit'),
		);
		const add = html('div', { className: 'panel-add' }, html('span', { className: 'muted small' }, 'Add:'));
		if (parents.length < 2) add.append(html('a', { href: `/people/new?relation=parent&of=${p.id}` }, 'Parent'));
		add.append(
			html('a', { href: `/people/new?relation=partner&of=${p.id}` }, 'Partner'),
			html('a', { href: `/people/new?relation=child&of=${p.id}` }, 'Child'),
		);

		panel.append(close, heading, sub, relationBox(p));
		if (rows.length) panel.append(dl);
		if (p.notes) panel.append(html('p', { className: 'panel-notes' }, p.notes.length > 280 ? p.notes.slice(0, 280) + '…' : p.notes));
		panel.append(...rels, actions, add);
		if (canDelete) panel.append(removeForm(p));
	}

	function relationBox(p: TreePerson) {
		const box = html('div', { className: 'panel-relation small' });
		const me = meId !== null ? byId.get(meId) : undefined;
		if (!me) {
			box.append('Link yourself on your ', html('a', { href: '/account' }, 'Account'), ' page to see how you’re related.');
			return box;
		}
		if (me.id === p.id) {
			box.append(html('strong', {}, 'This is you'));
			return box;
		}
		const rel = relationship(me.id, p.id);
		if (!rel) {
			box.append('No blood or marriage link to you is recorded yet.');
			return box;
		}
		box.append('Your ', html('strong', {}, rel.label));
		if (rel.detail) box.append(html('div', { className: 'muted' }, rel.detail));
		return box;
	}

	function removeForm(p: TreePerson) {
		const form = document.createElement('form');
		form.method = 'post';
		form.action = `/people/${p.id}`;
		form.className = 'panel-remove';
		form.dataset.confirm = `Remove ${p.name} and all their relationships from the tree? This can't be undone.`;
		form.dataset.confirmButton = 'Remove';
		const action = document.createElement('input');
		Object.assign(action, { type: 'hidden', name: 'action', value: 'delete' });
		form.append(action, html('button', { type: 'submit', className: 'link-button danger small' }, 'Remove from tree'));
		return form;
	}

	// ---------- search ----------

	const search = root.querySelector<HTMLInputElement>('.tree-search input');
	const results = root.querySelector<HTMLUListElement>('.tree-search ul');
	if (search && results) {
		const norm = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
		const haystack = data.people.map((p) => ({ p, text: norm([p.name, p.nickname, p.birth_family_name].filter(Boolean).join(' ')) }));
		const pick = (id: number) => {
			results.hidden = true;
			search.value = '';
			search.blur();
			selectPerson(id, true);
		};
		search.addEventListener('input', () => {
			const q = norm(search.value.trim());
			results.replaceChildren();
			if (!q) return void (results.hidden = true);
			const matches = haystack.filter((h) => q.split(/\s+/).every((w) => h.text.includes(w))).slice(0, 8);
			for (const { p } of matches) {
				results.append(html('li', {}, html('button', { type: 'button', onclick: () => pick(p.id) }, p.name, html('span', { className: 'muted small' }, ` ${p.years}`))));
			}
			if (!matches.length) results.append(html('li', { className: 'muted small search-empty' }, 'No matches'));
			results.hidden = false;
		});
		search.addEventListener('keydown', (e) => {
			if (e.key === 'Enter') results.querySelector('button')?.click();
			if (e.key === 'Escape') results.hidden = true;
		});
	}

	// ---------- start ----------

	// After a reload, pick up where this history entry left off.
	const resumed = saved();
	if (resumed) focusId = resumed.focus;
	showMode();
	render(false);
	if (mode === 'focus') centerOn(focusId, false, Math.min(1, Math.max(fitScale(), 0.55)));
	else fit(false);
	if (openPanel && known(startId)) {
		selectPerson(startId, false);
		if (mode === 'family') centerOn(startId, false);
	} else remember(false);
	window.addEventListener('resize', () => {
		if (mode === 'focus') centerOn(focusId, false);
		else if (selected === null) fit(false);
	});
}
