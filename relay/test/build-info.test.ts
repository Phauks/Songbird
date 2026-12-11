import { SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import messages from '../../messages/en.json';
import { APP_VERSION } from '../../src/lib/core/updates/version.ts';
import { codePage } from '../src/page.ts';

const ORIGIN = 'https://songbird.test';
const sha = 'abcdef0123456789abcdef0123456789abcdef01';

describe('the build on the room-code page', () => {
	it('shows the version, the build time and the commit', async () => {
		const html = await codePage(null, 200, { version: '0.1.0', builtAt: '2026-12-11T01:30:00.000Z', commit: sha }).text();
		expect(html).toContain(`<dt>${messages.about_version}</dt><dd>0.1.0</dd>`);
		expect(html).toContain('<time datetime="2026-12-11T01:30:00.000Z">Dec 11, 2026, 1:30 AM UTC</time>');
		expect(html).toContain(`href="https://github.com/Phauks/Songbird/commit/${sha}"`);
		expect(html).toContain('<code>abcdef0</code>');
	});

	it('shows the version alone when the build carries no stamp', async () => {
		const html = await codePage('wrong', 404, { version: '0.1.0', builtAt: '', commit: '' }).text();
		expect(html).toContain(`<dt>${messages.about_version}</dt><dd>0.1.0</dd>`);
		expect(html).not.toContain('<time');
		expect(html).not.toContain(messages.about_commit);
	});

	it('is on the page the relay serves', async () => {
		const html = await (await SELF.fetch(`${ORIGIN}/host`)).text();
		expect(html).toContain(`<dt>${messages.about_version}</dt><dd>${APP_VERSION}</dd>`);
	});
});
