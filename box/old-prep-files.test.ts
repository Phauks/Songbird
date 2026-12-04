/**
 * The one-time removal of local song prep's programs and models. Run with `bun test box`.
 */
import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { removeOldPrepFiles } from './old-prep-files.ts';

const dirs: string[] = [];
function dataDir(): string {
	const dir = mkdtempSync(join(tmpdir(), 'songbird-old-prep-'));
	dirs.push(dir);
	return dir;
}

afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('removeOldPrepFiles', () => {
	test('removes the old tools, models and settings and reports the bytes freed', async () => {
		const dir = dataDir();
		mkdirSync(join(dir, 'tools', 'yt-dlp'), { recursive: true });
		writeFileSync(join(dir, 'tools', 'yt-dlp', 'yt-dlp'), 'x'.repeat(1000));
		mkdirSync(join(dir, 'models'));
		writeFileSync(join(dir, 'models', 'htdemucs.gguf'), 'x'.repeat(500));
		writeFileSync(join(dir, 'tool-settings.json'), '{}');
		writeFileSync(join(dir, 'prep-speed.json'), '{"separation":1.3}');
		const messages: string[] = [];

		const freed = await removeOldPrepFiles(dir, (message) => messages.push(message));

		expect(freed).toBe(1000 + 500 + 2 + 18);
		for (const name of ['tools', 'models', 'tool-settings.json', 'prep-speed.json']) expect(existsSync(join(dir, name))).toBe(false);
		expect(messages).toEqual(['removed old song prep files']);
	});

	test('keeps songs, stems and settings that are still used', async () => {
		const dir = dataDir();
		for (const name of ['stems', 'songs', 'downloads', 'logs']) mkdirSync(join(dir, name));
		writeFileSync(join(dir, 'stems', 'vocals.wav'), 'old song');
		for (const name of ['prep-settings.json', 'storage-settings.json', 'library.json']) writeFileSync(join(dir, name), '{}');

		expect(await removeOldPrepFiles(dir)).toBe(0);
		for (const name of ['stems/vocals.wav', 'songs', 'downloads', 'logs', 'prep-settings.json', 'storage-settings.json', 'library.json'])
			expect(existsSync(join(dir, name))).toBe(true);
	});

	test('does nothing and logs nothing once they are gone', async () => {
		const messages: string[] = [];
		expect(await removeOldPrepFiles(dataDir(), (message) => messages.push(message))).toBe(0);
		expect(messages).toEqual([]);
	});
});
