import { SUPPORT_EMAIL } from '../lib/site';
import type { TourStep } from './tour';

export interface TourOptions {
	firstName: string;
	admin: boolean;
	superadmin: boolean;
	/** Their person in the tree, if they've linked themselves. */
	meId: number | null;
	meName: string | null;
}

/** The welcome tour, written for people who may not use apps much. */
export function nutmegTour({ firstName, admin, superadmin, meId, meName }: TourOptions): TourStep[] {
	// Only mention the arrow keys on computers; phones and tablets have no keyboard to press.
	const keyboard = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
	const person = () =>
		(meId !== null && document.querySelector(`.tree .card[data-id="${meId}"]`)) || document.querySelector('.tree .card:not(.leaving)');
	const steps: (TourStep | false)[] = [
		{
			title: `Welcome to Nutmeg${firstName ? `, ${firstName}` : ''}!`,
			body: [
				"This is your family's own private tree. Let's take a quick look around. It only takes a minute.",
				`Press Next to carry on${keyboard ? ', or use the → and ← arrow keys on your keyboard to go forward and back' : ''}.`,
			],
		},
		{
			target: '.tree-canvas',
			title: 'Your family tree',
			body: [
				'Everyone in the family is shown here.',
				'To move around, drag with your finger or mouse. To get closer, pinch with two fingers or use the + and − buttons.',
			],
		},
		{
			target: '.tree-zoom[role=group]',
			title: 'Three ways to look',
			body: [
				'Circle shows the whole family in rings, with the oldest generation in the middle.',
				'Focused shows one person with their parents and children.',
				'Whole family shows everyone as name cards.',
			],
		},
		{
			target: '.tree-search',
			title: 'Find someone',
			body: 'Type a name here to jump straight to that person.',
		},
		{
			target: person,
			title: "See someone's details",
			body: "Tap or click on anyone to see their birthday, how to contact them, and how they're related to you.",
		},
		// Linking is what makes relationships and "the tree opens on you" work, so it
		// gets its own step, explained, with a way to do it there and then.
		meId === null
			? {
					target: '.topbar nav a[href="/account"]',
					title: 'Show Nutmeg which one is you',
					body: [
						"Your account isn't connected to your place in the tree yet, so Nutmeg doesn't know which person is you.",
						"Once you link yourself, it can tell you how everyone is related to you, like 'your great-aunt' or 'your second cousin', and the tree will open on you.",
						'It only takes a moment.',
					],
					action: { label: 'Link myself now', href: '/account#link' },
				}
			: {
					target: '.topbar nav a[href="/account"]',
					title: "You're linked to the tree",
					body: [
						`Your account is linked to ${meName ?? 'you'} in the tree. That's how Nutmeg knows which person is you, so it can show how everyone is related to you and open the tree on you.`,
						"If it's the wrong person, change it on the Account page, where you can also change your password.",
					],
				},
		{
			target: '.topbar nav a[href="/people"]',
			title: 'Everyone in a list',
			body: ['People lists the whole family in alphabetical order.', 'It can be easier than the tree for finding someone.'],
		},
		{
			target: '.topbar nav a[href="/notifications"]',
			title: 'Birthdays and news',
			body: ["Upcoming birthdays, anniversaries and family announcements are here.", "A red number means there's something new."],
		},
		admin
			? {
					target: '.topbar nav a[href="/changes"]',
					title: 'Approvals',
					body: [
						'When family members add someone or correct details, the change waits here.',
						"It only appears in the tree once you or another admin approves it.",
					],
				}
			: {
					target: '.topbar nav a[href="/changes"]',
					title: 'Adding and correcting',
					body: [
						"You can add relatives or fix details from anyone's page.",
						"An admin checks each change before it appears, so don't worry about making mistakes.",
						'You can follow your changes here.',
					],
				},
		admin && {
			target: '.topbar nav a[href="/admin/users"]',
			title: 'Inviting family',
			body: superadmin
				? 'Invite new family members, make someone an admin, and create password reset links here.'
				: 'Invite new family members and create password reset links here.',
		},
		{
			target: '[data-guide]',
			title: 'Need a reminder?',
			body: ['Press Guide at any time to see this tour again.', `If you get stuck, ask a family admin or email ${SUPPORT_EMAIL}.`],
		},
	];
	return steps.filter((s): s is TourStep => !!s);
}
