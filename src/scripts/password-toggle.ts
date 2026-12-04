// Gives every password field a Show/Hide button, so people can check what
// they've typed. Fields are hidden again when the form is sent, so the
// browser never treats a password as ordinary text to remember.

function addToggle(input: HTMLInputElement) {
	const wrap = document.createElement('span');
	wrap.className = 'password-field';
	input.replaceWith(wrap);
	wrap.append(input);

	const button = document.createElement('button');
	button.type = 'button';
	button.className = 'password-toggle';
	wrap.append(button);

	const label = input.labels?.[0]?.textContent?.trim().toLowerCase() || 'password';
	const update = () => {
		const shown = input.type === 'text';
		button.textContent = shown ? 'Hide' : 'Show';
		button.setAttribute('aria-label', `${shown ? 'Hide' : 'Show'} ${label}`);
		button.setAttribute('aria-pressed', String(shown));
	};
	button.addEventListener('click', () => {
		input.type = input.type === 'password' ? 'text' : 'password';
		update();
		input.focus();
	});
	input.form?.addEventListener('submit', () => {
		input.type = 'password';
		update();
	});
	update();
}

document.querySelectorAll<HTMLInputElement>('input[type="password"]').forEach(addToggle);
