import { describe, expect, it } from 'vitest';
import {
	accountName,
	nameFromEmail,
	safeBack,
	canSend,
	firstSignInStep,
	nextSignInStep,
	MAX_SIGN_IN_STEPS,
	emptySignIn,
	MAX_CODE_TRIES,
	MAX_SENDS_PER_HOUR,
	normalizeEmail,
	readCode,
	sessionCookie,
	sessionFromCookie,
	SESSION_TOUCH_MS,
	SIGN_IN_TTL_MS,
	touchedSession,
	upgradeSignIn,
	useCode,
	useLink,
	withSent,
	withSession,
	withoutSession
} from './accounts.ts';

const ACCOUNT = 'a'.repeat(64);
const SECRET = 'S'.repeat(43);

describe('emails and codes', () => {
	it('makes an email the same however it is typed', () => {
		expect(normalizeEmail('  Trevor@Example.COM ')).toBe('trevor@example.com');
		expect(normalizeEmail('no-at-sign')).toBeNull();
		expect(normalizeEmail('two words@example.com')).toBeNull();
		expect(normalizeEmail('a@b')).toBeNull();
		expect(normalizeEmail(`${'x'.repeat(250)}@example.com`)).toBeNull();
		expect(normalizeEmail(42)).toBeNull();
	});

	it('reads a code with spaces or dashes', () => {
		expect(readCode('482 107')).toBe('482107');
		expect(readCode('482-107')).toBe('482107');
		expect(readCode('48210')).toBeNull();
		expect(readCode('48210a')).toBeNull();
	});

	it('keeps a name short and tidy', () => {
		expect(accountName('  Trevor   G ')).toBe('Trevor G');
		expect(accountName('   ')).toBeNull();
		expect(accountName('x'.repeat(80))).toHaveLength(40);
	});
});

describe('signing in', () => {
	it('signs in once with the right code', () => {
		const sent = withSent(emptySignIn(), 'code', 'link', 0);
		const first = useCode(sent, 'code', 1000);
		expect(first.ok).toBe(true);
		expect(useCode(first.state, 'code', 2000)).toMatchObject({ ok: false, reason: 'expired' });
	});

	it('stops a code after its time', () => {
		const sent = withSent(emptySignIn(), 'code', 'link', 0);
		expect(useCode(sent, 'code', SIGN_IN_TTL_MS)).toMatchObject({ ok: false, reason: 'expired' });
		expect(useLink(sent, 'link', SIGN_IN_TTL_MS)).toMatchObject({ ok: false, reason: 'expired' });
	});

	it('stops every code after five wrong ones, until a new email', () => {
		let state = withSent(emptySignIn(), 'code', 'link', 0);
		for (let i = 1; i < MAX_CODE_TRIES; i++) {
			const wrong = useCode(state, 'nope', i);
			expect(wrong).toMatchObject({ ok: false, reason: 'wrong' });
			state = wrong.state;
		}
		const last = useCode(state, 'nope', 10);
		expect(last).toMatchObject({ ok: false, reason: 'tries' });
		expect(useCode(last.state, 'code', 11)).toMatchObject({ ok: false, reason: 'tries' });
		// The link in that email still works: only the person with the mailbox has it.
		expect(useLink(last.state, 'link', 12).ok).toBe(true);
		const again = withSent(last.state, 'code2', 'link2', 20);
		expect(useCode(again, 'code2', 21).ok).toBe(true);
	});

	it('lets an earlier email work until one is used, then none', () => {
		const two = withSent(withSent(emptySignIn(), 'c1', 'l1', 0), 'c2', 'l2', 10);
		const byFirst = useLink(two, 'l1', 20);
		expect(byFirst.ok).toBe(true);
		expect(useCode(byFirst.state, 'c2', 30).ok).toBe(false);
	});

	it('sends at most five emails an hour to one address', () => {
		let state = emptySignIn();
		for (let i = 0; i < MAX_SENDS_PER_HOUR; i++) {
			expect(canSend(state, i)).toBe(true);
			state = withSent(state, `c${i}`, `l${i}`, i);
		}
		expect(canSend(state, 100)).toBe(false);
		expect(canSend(state, 60 * 60 * 1000 + 10)).toBe(true);
	});

	it('reads any stored state', () => {
		expect(upgradeSignIn(null)).toEqual(emptySignIn());
		expect(upgradeSignIn({ account: ACCOUNT, sends: [1, 'x'] })).toMatchObject({ account: ACCOUNT, sends: [1] });
	});
});

describe('sessions', () => {
	it('writes and reads the session cookie', () => {
		const set = sessionCookie({ account: ACCOUNT, secret: SECRET });
		expect(set).toContain('HttpOnly');
		expect(set).toContain(`Max-Age=${400 * 24 * 60 * 60}`);
		expect(sessionFromCookie(`songbird_room=MELODY; ${set.split(';')[0]}`)).toEqual({ account: ACCOUNT, secret: SECRET });
		expect(sessionCookie(null)).toContain('Max-Age=0');
		expect(sessionFromCookie(`songbird_session=${ACCOUNT}`)).toBeNull();
		expect(sessionFromCookie(`songbird_session=xyz.${SECRET}`)).toBeNull();
		expect(sessionFromCookie(null)).toBeNull();
	});

	it('keeps one entry per device and writes last use at most daily', () => {
		const one = withSession([], { id: 'a', device: 'Chrome on Android', at: 0, lastAt: 0 });
		const two = withSession(one, { id: 'b', device: 'Safari on iPhone', at: 5, lastAt: 5 });
		expect(two.map((s) => s.id)).toEqual(['a', 'b']);
		expect(withoutSession(two, 'a').map((s) => s.id)).toEqual(['b']);
		expect(touchedSession(two, 'a', SESSION_TOUCH_MS - 1)).toBeNull();
		expect(touchedSession(two, 'a', SESSION_TOUCH_MS)?.[0].lastAt).toBe(SESSION_TOUCH_MS);
		expect(touchedSession(two, 'missing', SESSION_TOUCH_MS)).toBeNull();
	});
});

describe('after signing in', () => {
	it('returns only to Songbird pages', () => {
		expect(safeBack('/admin')).toBe('/admin');
		expect(safeBack('/stage')).toBe('/stage');
		expect(safeBack('/')).toBe('/');
		expect(safeBack('//evil.example')).toBe('/');
		expect(safeBack('https://evil.example')).toBe('/');
		expect(safeBack(undefined)).toBe('/');
	});

	it('names a new account from its email', () => {
		expect(nameFromEmail('trevor.g@example.com')).toBe('trevor g');
	});

	it('counts sign-in pages from the page that opened them', () => {
		const origin = 'https://songbird.example';
		expect(firstSignInStep(`${origin}/admin`, '/admin', origin)).toBe(1);
		expect(firstSignInStep(`${origin}/`, '/', origin)).toBe(1);
		expect(firstSignInStep(`${origin}/stage`, '/admin', origin)).toBe(0);
		expect(firstSignInStep('https://example.com/admin', '/admin', origin)).toBe(0);
		expect(firstSignInStep(null, '/admin', origin)).toBe(0);
		expect(firstSignInStep('not a url', '/admin', origin)).toBe(0);
		expect(nextSignInStep('1')).toBe(2);
		expect(nextSignInStep('0')).toBe(0);
		expect(nextSignInStep(undefined)).toBe(0);
		expect(nextSignInStep('-3')).toBe(0);
		expect(nextSignInStep('2.5')).toBe(0);
		expect(nextSignInStep(String(MAX_SIGN_IN_STEPS))).toBe(0);
	});
});
