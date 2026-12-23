import { SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import es from '../../messages/es.json';
import settings from '../../project.inlang/settings.json';
import { MESSAGES, wordsIn } from '../src/page-words.ts';
import { signInEmail } from '../src/sign-in.ts';

const ORIGIN = 'https://songbird.test';
let visitors = 0;
const get = (path: string, headers: Record<string, string>) => SELF.fetch(`${ORIGIN}${path}`, { headers: { 'cf-connecting-ip': `10.7.0.${++visitors}`, ...headers } });

describe('the language of the relay\'s own pages', () => {
	it('covers every language the app has', () => {
		expect(Object.keys(MESSAGES)).toEqual(settings.locales);
	});

	it('is Spanish on a device set to Spanish', async () => {
		const html = await (await get('/host', { 'accept-language': 'es-MX,es;q=0.9,en;q=0.8' })).text();
		expect(html).toContain('<html lang="es">');
		expect(html).toContain(`<h1>${es.relay_join_title}</h1>`);
		expect(html).toContain(es.relay_start_room);
		expect(html).toContain(es.about_version);
	});

	it('follows the language picked on the device before the device\'s own', async () => {
		const spanish = await (await get('/signin', { cookie: 'songbird_language=es', 'accept-language': 'en-US' })).text();
		expect(spanish).toContain('<html lang="es">');
		expect(spanish).toContain(es.account_send_link);
		const english = await (await get('/signin', { cookie: 'songbird_language=en', 'accept-language': 'es' })).text();
		expect(english).toContain('<html lang="en">');
	});

	it('words a problem in the page\'s language', async () => {
		const html = await (await get('/?code=wrong', { 'accept-language': 'es' })).text();
		expect(html).toContain('<html lang="es" class="noted">');
		expect(html).toContain(es.relay_wrong_code);
	});

	it('is English when the device names no language Songbird has', async () => {
		for (const headers of [{}, { 'accept-language': 'ko-KR,ko' }] as Record<string, string>[]) expect(await (await get('/host', headers)).text()).toContain('<html lang="en">');
	});

	it('lists every language on the room-code page, with the picked one chosen', async () => {
		const options = async (headers: Record<string, string>) =>
			[...(await (await get('/host', headers)).text()).matchAll(/<option value="([^"]*)"[^>]*?( selected)?>([^<]*)</g)].map(([, value, selected, name]) => `${value}:${name}${selected ? ' (picked)' : ''}`);
		expect(await options({ 'accept-language': 'es' })).toEqual([`:${es.language_device_default}`, 'en:English', 'es:Español']);
		expect(await options({ cookie: 'songbird_language=es', 'accept-language': 'en' })).toEqual([`:${es.language_device_default}`, 'en:English', 'es:Español (picked)']);
		// A pick Songbird has no words for is no pick.
		expect(await options({ cookie: 'songbird_language=ko', 'accept-language': 'en' })).toEqual([':Device default', 'en:English', 'es:Español']);
	});

	it('words the sign-in email too', () => {
		const email = signInEmail(wordsIn('es'), '123456', 'https://songbird.test/signin/link?e=1');
		expect(email.subject).toBe(es.account_email_subject);
		expect(email.text).toContain(es.account_email_body);
		expect(email.text).toContain('123456');
		expect(email.html).toContain('<html lang="es">');
		expect(email.html).toContain(es.account_email_ignore);
	});
});
