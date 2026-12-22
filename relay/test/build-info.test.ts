import { SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import messages from '../../messages/en.json';
import { APP_VERSION } from '../../src/lib/core/updates/version.ts';
import { wordsIn } from '../src/page-words.ts';
import { codePage } from '../src/page.ts';

const ORIGIN = 'https://songbird.test';
const sha = 'abcdef0123456789abcdef0123456789abcdef01';

describe('the build on the room-code page', () => {
	it('shows the version, the build time and the commit', async () => {
		const html = await codePage(wordsIn('en'), null, 200, { version: '0.1.0', builtAt: '2026-12-11T01:30:00.000Z', commit: sha }).text();
		expect(html).toContain(`<dt>${messages.about_version}</dt><dd>0.1.0</dd>`);
		expect(html).toContain('<time datetime="2026-12-11T01:30:00.000Z">Dec 11, 2026, 1:30 AM UTC</time>');
		expect(html).toContain(`href="https://github.com/Phauks/Songbird/commit/${sha}"`);
		expect(html).toContain('<code>abcdef0</code>');
	});

	it('shows the version alone when the build carries no stamp', async () => {
		const html = await codePage(wordsIn('en'), 'wrong', 404, { version: '0.1.0', builtAt: '', commit: '' }).text();
		expect(html).toContain(`<dt>${messages.about_version}</dt><dd>0.1.0</dd>`);
		expect(html).not.toContain('<time');
		expect(html).not.toContain(messages.about_commit);
	});

	it('sizes the page to the screen height, with more to fit when a note shows', async () => {
		const build = { version: '0.1.0', builtAt: '', commit: '' };
		const plain = await codePage(wordsIn('en'), null, 200, build).text();
		const noted = await codePage(wordsIn('en'), 'closed', 404, build).text();
		expect(plain).toContain('<html lang="en">');
		expect(noted).toContain('<html lang="en" class="noted">');
		expect(plain).toMatch(/html\{--full:\d+;[^}]*font-size:clamp\([\d.]+px,calc\(\(100dvh - \d+px\) \* 16 \/ var\(--full\)\),16px\)\}/);
		expect(plain).toMatch(/html\.noted\{--full:\d+\}/);
		// The build stays at the bottom edge of the screen, and the page measures itself to fit.
		expect(plain).toMatch(/\.build\{position:sticky;bottom:0;/);
		expect(plain).toContain("addEventListener('resize',fit)");
		// It measures its own content, without the body's 100dvh, which is taller than the page's box
		// while a phone browser's address bar is hidden (Trevor, 2026-12-13: smaller after a reload).
		expect(plain).toContain('html.fitting body{min-height:0}');
		expect(plain).toContain("root.classList.add('fitting')");
		expect(plain).toContain("root.classList.remove('fitting')");
	});

	it('is on the page the relay serves', async () => {
		const html = await (await SELF.fetch(`${ORIGIN}/host`)).text();
		expect(html).toContain(`<dt>${messages.about_version}</dt><dd>${APP_VERSION}</dd>`);
	});
});
