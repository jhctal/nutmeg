import { SUPPORT_EMAIL } from '../lib/site';
import type { TourStep } from './tour';

export interface TourOptions {
	firstName: string;
	admin: boolean;
	superadmin: boolean;
	/** Their person in the tree, if they've linked themselves. */
	meId: number | null;
}

/** The welcome tour, written for people who may not use apps much. */
export function nutmegTour({ firstName, admin, superadmin, meId }: TourOptions): TourStep[] {
	const person = () =>
		(meId !== null && document.querySelector(`.tree .card[data-id="${meId}"]`)) || document.querySelector('.tree .card:not(.leaving)');
	const steps: (TourStep | false)[] = [
		{
			title: `Welcome to Nutmeg${firstName ? `, ${firstName}` : ''}!`,
			body: "This is your family's own private tree. Let's take a quick look around. It only takes a minute. Press Next to carry on.",
		},
		{
			target: '.tree-canvas',
			title: 'Your family tree',
			body: 'Everyone in the family is shown here. To move around, drag with your finger or mouse. To get closer, pinch with two fingers or use the + and − buttons.',
		},
		{
			target: '.tree-zoom[role=group]',
			title: 'Three ways to look',
			body: 'Circle shows the whole family in rings, with the oldest generation in the middle. Focused shows one person with their parents and children. Whole family shows everyone as name cards.',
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
		{
			target: '.topbar nav a[href="/people"]',
			title: 'Everyone in a list',
			body: 'People lists the whole family in alphabetical order. It can be easier than the tree for finding someone.',
		},
		{
			target: '.topbar nav a[href="/notifications"]',
			title: 'Birthdays and news',
			body: "Upcoming birthdays, anniversaries and family announcements are here. A red number means there's something new.",
		},
		admin
			? {
					target: '.topbar nav a[href="/changes"]',
					title: 'Approvals',
					body: 'When family members add someone or correct details, the change waits here until you or another admin approves it.',
				}
			: {
					target: '.topbar nav a[href="/changes"]',
					title: 'Adding and correcting',
					body: "You can add relatives or fix details from anyone's page. An admin checks each change before it appears, so don't worry about making mistakes. You can follow your changes here.",
				},
		admin && {
			target: '.topbar nav a[href="/admin/users"]',
			title: 'Inviting family',
			body: superadmin
				? 'Invite new family members, make someone an admin, and create password reset links here.'
				: 'Invite new family members and create password reset links here.',
		},
		{
			target: '.topbar nav a[href="/account"]',
			title: meId === null ? 'Tell Nutmeg who you are' : 'Your account',
			body:
				meId === null
					? "Open Account and pick yourself from the list. Then Nutmeg can tell you how everyone is related to you, like 'your great-aunt'."
					: 'Change your name or password here.',
		},
		{
			target: '[data-guide]',
			title: 'Need a reminder?',
			body: `Press Guide at any time to see this tour again. If you get stuck, ask a family admin or email ${SUPPORT_EMAIL}.`,
		},
	];
	return steps.filter((s): s is TourStep => !!s);
}
