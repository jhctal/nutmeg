// A step-by-step guided tour. Each step highlights part of the page and
// explains it in a card with large, clear buttons. Steps whose element isn't
// on the page are shown as a plain card in the middle of the screen.

export interface TourStep {
	/** CSS selector (or finder) for the element to highlight; leave out for a centred card. */
	target?: string | (() => Element | null);
	title: string;
	body: string;
}

const GAP = 12;
const EDGE = 16;
const PAD = 6;

export function startTour(steps: TourStep[], onEnd: () => void) {
	if (!steps.length || document.querySelector('dialog.tour')) return;

	const dialog = document.createElement('dialog');
	dialog.className = 'tour';
	dialog.setAttribute('aria-labelledby', 'tour-title');
	dialog.setAttribute('aria-describedby', 'tour-body');
	dialog.innerHTML = `
		<div class="tour-spot" aria-hidden="true"></div>
		<div class="tour-card">
			<p class="tour-count"></p>
			<h2 id="tour-title"></h2>
			<p id="tour-body"></p>
			<div class="tour-actions">
				<button type="button" class="tour-close">Close tour</button>
				<button type="button" class="tour-back">Back</button>
				<button type="button" class="tour-next primary"></button>
			</div>
		</div>`;
	document.body.append(dialog);

	const spot = dialog.querySelector<HTMLElement>('.tour-spot')!;
	const card = dialog.querySelector<HTMLElement>('.tour-card')!;
	const count = dialog.querySelector<HTMLElement>('.tour-count')!;
	const title = dialog.querySelector<HTMLElement>('#tour-title')!;
	const body = dialog.querySelector<HTMLElement>('#tour-body')!;
	const back = dialog.querySelector<HTMLButtonElement>('.tour-back')!;
	const next = dialog.querySelector<HTMLButtonElement>('.tour-next')!;

	let index = 0;
	let target: Element | null = null;

	const find = (step: TourStep) => {
		const el = typeof step.target === 'function' ? step.target() : step.target ? document.querySelector(step.target) : null;
		// Skip anything hidden, like a button that only shows in another view.
		return el && el.getClientRects().length ? el : null;
	};

	function show(i: number) {
		index = i;
		const step = steps[i];
		target = find(step);
		target?.scrollIntoView({ block: 'nearest', inline: 'center' });
		count.textContent = `Step ${i + 1} of ${steps.length}`;
		title.textContent = step.title;
		body.textContent = step.body;
		back.hidden = i === 0;
		next.textContent = i === steps.length - 1 ? 'Finish' : 'Next';
		place();
		next.focus();
	}

	/** Puts the highlight round the target and the card next to it, kept on screen. */
	function place() {
		dialog.classList.toggle('centred', !target);
		const vw = window.innerWidth;
		const vh = window.innerHeight;
		const cw = card.offsetWidth;
		const ch = card.offsetHeight;
		if (!target) {
			card.style.left = `${(vw - cw) / 2}px`;
			card.style.top = `${Math.max(EDGE, (vh - ch) / 2)}px`;
			return;
		}
		const r = target.getBoundingClientRect();
		const box = {
			left: Math.max(0, r.left - PAD),
			top: Math.max(0, r.top - PAD),
			right: Math.min(vw, r.right + PAD),
			bottom: Math.min(vh, r.bottom + PAD),
		};
		Object.assign(spot.style, {
			left: `${box.left}px`,
			top: `${box.top}px`,
			width: `${box.right - box.left}px`,
			height: `${box.bottom - box.top}px`,
		});
		let top: number;
		if (box.bottom + GAP + ch <= vh - EDGE) top = box.bottom + GAP;
		else if (box.top - GAP - ch >= EDGE) top = box.top - GAP - ch;
		// A big target (like the whole tree) leaves no room either side: sit over its lower part.
		else top = vh - ch - EDGE;
		const left = Math.min(Math.max(EDGE, (box.left + box.right) / 2 - cw / 2), vw - cw - EDGE);
		card.style.left = `${left}px`;
		card.style.top = `${top}px`;
	}

	function end() {
		window.removeEventListener('resize', place);
		dialog.close();
		dialog.remove();
		onEnd();
	}

	next.addEventListener('click', () => (index === steps.length - 1 ? end() : show(index + 1)));
	back.addEventListener('click', () => index > 0 && show(index - 1));
	dialog.querySelector('.tour-close')!.addEventListener('click', end);
	// Escape closes the tour like the Close button.
	dialog.addEventListener('cancel', (e) => {
		e.preventDefault();
		end();
	});
	dialog.addEventListener('keydown', (e) => {
		if (e.key === 'ArrowRight' && index < steps.length - 1) show(index + 1);
		if (e.key === 'ArrowLeft' && index > 0) show(index - 1);
	});
	window.addEventListener('resize', place);

	dialog.showModal();
	show(0);
}
