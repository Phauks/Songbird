/**
 * The sign-in pages (mockup approved by Trevor 2026-12-11,
 * https://claude.ai/artifact/8BcGeQmH2R9U92epbQXPHZ): an email box, then a box for the code the
 * email carries. Plain forms like the room-code page (src/page.ts), so they work with no script,
 * on any browser, and the host screen, Soundstage and guest pages all open the same ones. Rules
 * are in src/lib/core/accounts/accounts.ts; src/sign-in.ts answers the forms.
 *
 * Each page carries `steps`, the sign-in pages in history since the page that opened them
 * (`firstSignInStep` in accounts.ts). With steps, Back and the end of signing in step back through
 * history to that page, so the phone's back gesture there never lands on a sign-in page (Trevor,
 * 2026-12-11). Without script, or with no steps, they open the page as a plain link does.
 */
import { ArrowLeft, LogOut, Mail } from 'lucide';
import { CODE_DIGITS, MAX_EMAIL_LENGTH } from '../../src/lib/core/accounts/accounts.ts';
import { brandBlock, escape, icon, relayDocument } from './page.ts';
import type { PageWords } from './page-words.ts';

/** Why the person is shown a page again. */
export type SignInProblem = 'email' | 'send-failed' | 'too-many-emails' | 'busy' | 'wrong-code' | 'expired' | 'tries' | 'link-expired';

const PROBLEMS = {
	email: 'account_wrong_email',
	'send-failed': 'account_send_failed',
	'too-many-emails': 'account_too_many_emails',
	busy: 'relay_too_many_tries',
	'wrong-code': 'account_wrong_code',
	expired: 'account_code_expired',
	tries: 'account_code_tries',
	'link-expired': 'account_link_expired'
} as const satisfies Record<SignInProblem, string>;

/** Links marked with `data-steps` step back through history that far rather than open their address. */
const STEP_BACK = `document.querySelectorAll('a[data-steps]').forEach((link)=>link.addEventListener('click',(event)=>{event.preventDefault();history.go(-Number(link.dataset.steps));}));`;

function page(words: PageWords, main: string, status: number, headers: Record<string, string> = {}, script = STEP_BACK): Response {
	return new Response(relayDocument(words.lang, words.messages.account_sign_in, `${brandBlock(words)}\n${main}`, { script }), {
		status,
		headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', ...headers }
	});
}

function problemLine({ messages }: PageWords, problem: SignInProblem | null | undefined): string {
	return problem ? `<p id="why" class="problem" role="alert">${escape(messages[PROBLEMS[problem]])}</p>` : '';
}

/** The page's Back: a step back through history when the sign-in opened from `back`. */
const backLink = ({ messages }: PageWords, back: string, steps: number) =>
	`<a class="ghost" href="${escape(back)}"${stepsAttribute(steps)}>${icon(ArrowLeft, 'back')}${escape(messages.account_back)}</a>`;

const stepsAttribute = (steps: number) => (steps > 0 ? ` data-steps="${steps}"` : '');
const stepsField = (steps: number) => `<input type="hidden" name="steps" value="${steps}">`;

/** Step one: the email. */
export function emailPage(words: PageWords, back: string, options: { problem?: SignInProblem | null; email?: string; status?: number; steps?: number } = {}): Response {
	const { problem, email = '', status = 200, steps = 0 } = options;
	const { messages } = words;
	return page(
		words,
		`<form class="card" method="post" action="/signin">
<h1>${escape(messages.account_sign_in)}</h1>
<p>${escape(messages.account_sign_in_note)}</p>
<label for="email">${escape(messages.account_email)}</label>
<input id="email" class="plain" name="email" type="email" required maxlength="${MAX_EMAIL_LENGTH}" value="${escape(email)}" autocomplete="email" autocapitalize="off" spellcheck="false" enterkeyhint="send"${problem ? ' aria-invalid="true" aria-describedby="why"' : ''} autofocus>
${problemLine(words, problem)}
<input type="hidden" name="back" value="${escape(back)}">${stepsField(steps)}
<button type="submit">${escape(messages.account_send_link)}</button>
<p class="small">${escape(messages.account_email_note)}</p>
</form>
${backLink(words, back, steps)}`,
		status
	);
}

/** Step two: the code from the email, typed on the screen that asked. */
export function codePage(words: PageWords, email: string, back: string, problem: SignInProblem | null = null, status = 200, steps = 0): Response {
	const hidden = `<input type="hidden" name="email" value="${escape(email)}"><input type="hidden" name="back" value="${escape(back)}">${stepsField(steps)}`;
	const { messages } = words;
	return page(
		words,
		`<form class="card" method="post" action="/signin/code">
<h1>${escape(messages.account_check_email)}</h1>
<p class="who-line">${icon(Mail, 'mail')} ${escape(email)}</p>
<label for="code">${escape(messages.account_code_label)}</label>
<input id="code" class="digits" name="code" inputmode="numeric" pattern="[0-9 \\-]*" required maxlength="${CODE_DIGITS + 4}" autocomplete="one-time-code" enterkeyhint="go"${problem ? ' aria-invalid="true" aria-describedby="why"' : ''} autofocus>
${problemLine(words, problem)}
${hidden}
<button type="submit">${escape(messages.account_sign_in)}</button>
<p class="small">${escape(messages.account_code_note)}</p>
</form>
<div class="row">
<form method="post" action="/signin">${hidden}<button class="ghost" type="submit">${escape(messages.account_send_again)}</button></form>
<a class="ghost" href="/signin?back=${encodeURIComponent(back)}${steps > 0 ? `&steps=${steps}` : ''}">${escape(messages.account_change_email)}</a>
</div>`,
		status
	);
}

/** Already signed in: who, and Sign out. */
export function signedInPage(words: PageWords, name: string, email: string, back: string, steps = 0): Response {
	const { messages } = words;
	return page(
		words,
		`<form class="card" method="post" action="/signout">
<h1>${escape(name)}</h1>
<p class="who-line">${escape(email)}</p>
<input type="hidden" name="back" value="${escape(back)}">${stepsField(steps)}
<button class="ghost" type="submit">${icon(LogOut, 'out')}${escape(messages.account_sign_out)}</button>
</form>
${backLink(words, back, steps)}`,
		200
	);
}

/**
 * Signed in or out: back to the page that opened sign-in, `steps` pages back in history, so the
 * sign-in pages stay ahead of it rather than behind it. The link is for a browser with no script.
 */
export function returnPage(words: PageWords, back: string, steps: number, headers: Headers): Response {
	const { lang, messages } = words;
	headers.set('content-type', 'text/html; charset=utf-8');
	headers.set('cache-control', 'no-store');
	const html = relayDocument(lang, messages.account_sign_in, `${brandBlock(words)}\n<a class="ghost" href="${escape(back)}">${icon(ArrowLeft, 'back')}${escape(messages.account_back)}</a>`, {
		script: `history.go(-${Math.max(1, Math.floor(steps))});`
	});
	return new Response(html, { status: 200, headers });
}
