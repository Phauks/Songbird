/**
 * The sign-in pages (mockup approved by Trevor 2026-12-11,
 * https://claude.ai/artifact/8BcGeQmH2R9U92epbQXPHZ): an email box, then a box for the code the
 * email carries. Plain forms like the room-code page (src/page.ts), so they work with no script,
 * on any browser, and the host screen, Soundstage and guest pages all open the same ones. Rules
 * are in src/lib/core/accounts/accounts.ts; src/sign-in.ts answers the forms.
 */
import { ArrowLeft, LogOut, Mail } from 'lucide';
import messages from '../../messages/en.json';
import { CODE_DIGITS, MAX_EMAIL_LENGTH } from '../../src/lib/core/accounts/accounts.ts';
import { BRAND_BLOCK, escape, icon, relayDocument } from './page.ts';

/** Why the person is shown a page again. */
export type SignInProblem = 'email' | 'send-failed' | 'too-many-emails' | 'busy' | 'wrong-code' | 'expired' | 'tries' | 'link-expired';

const PROBLEMS: Record<SignInProblem, string> = {
	email: messages.account_wrong_email,
	'send-failed': messages.account_send_failed,
	'too-many-emails': messages.account_too_many_emails,
	busy: messages.relay_too_many_tries,
	'wrong-code': messages.account_wrong_code,
	expired: messages.account_code_expired,
	tries: messages.account_code_tries,
	'link-expired': messages.account_link_expired
};

function page(main: string, status: number, headers: Record<string, string> = {}): Response {
	return new Response(relayDocument(messages.account_sign_in, `${BRAND_BLOCK}\n${main}`), {
		status,
		headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', ...headers }
	});
}

function problemLine(problem: SignInProblem | null | undefined): string {
	return problem ? `<p id="why" class="problem" role="alert">${escape(PROBLEMS[problem])}</p>` : '';
}

const backLink = (back: string) => `<a class="ghost" href="${escape(back)}">${icon(ArrowLeft, 'back')}${escape(messages.account_back)}</a>`;

/** Step one: the email. */
export function emailPage(back: string, options: { problem?: SignInProblem | null; email?: string; status?: number } = {}): Response {
	const { problem, email = '', status = 200 } = options;
	return page(
		`<form class="card" method="post" action="/signin">
<h1>${escape(messages.account_sign_in)}</h1>
<p>${escape(messages.account_sign_in_note)}</p>
<label for="email">${escape(messages.account_email)}</label>
<input id="email" class="plain" name="email" type="email" required maxlength="${MAX_EMAIL_LENGTH}" value="${escape(email)}" autocomplete="email" autocapitalize="off" spellcheck="false" enterkeyhint="send"${problem ? ' aria-invalid="true" aria-describedby="why"' : ''} autofocus>
${problemLine(problem)}
<input type="hidden" name="back" value="${escape(back)}">
<button type="submit">${escape(messages.account_send_link)}</button>
<p class="small">${escape(messages.account_email_note)}</p>
</form>
${backLink(back)}`,
		status
	);
}

/** Step two: the code from the email, typed on the screen that asked. */
export function codePage(email: string, back: string, problem: SignInProblem | null = null, status = 200): Response {
	const hidden = `<input type="hidden" name="email" value="${escape(email)}"><input type="hidden" name="back" value="${escape(back)}">`;
	return page(
		`<form class="card" method="post" action="/signin/code">
<h1>${escape(messages.account_check_email)}</h1>
<p class="who-line">${icon(Mail, 'mail')} ${escape(email)}</p>
<label for="code">${escape(messages.account_code_label)}</label>
<input id="code" class="digits" name="code" inputmode="numeric" pattern="[0-9 \\-]*" required maxlength="${CODE_DIGITS + 4}" autocomplete="one-time-code" enterkeyhint="go"${problem ? ' aria-invalid="true" aria-describedby="why"' : ''} autofocus>
${problemLine(problem)}
${hidden}
<button type="submit">${escape(messages.account_sign_in)}</button>
<p class="small">${escape(messages.account_code_note)}</p>
</form>
<div class="row">
<form method="post" action="/signin">${hidden}<button class="ghost" type="submit">${escape(messages.account_send_again)}</button></form>
<a class="ghost" href="/signin?back=${encodeURIComponent(back)}">${escape(messages.account_change_email)}</a>
</div>`,
		status
	);
}

/** Already signed in: who, and Sign out. */
export function signedInPage(name: string, email: string, back: string): Response {
	return page(
		`<form class="card" method="post" action="/signout">
<h1>${escape(name)}</h1>
<p class="who-line">${escape(email)}</p>
<input type="hidden" name="back" value="${escape(back)}">
<button class="ghost" type="submit">${icon(LogOut, 'out')}${escape(messages.account_sign_out)}</button>
</form>
${backLink(back)}`,
		200
	);
}
