import { describe, expect, it } from 'vitest';
import { isVersion, setAppVersion, setJsonVersion, tagVersion } from './release.ts';

describe('versions', () => {
	it('accepts plain release versions only', () => {
		expect(isVersion('0.2.0')).toBe(true);
		expect(isVersion('0.2')).toBe(false);
		expect(isVersion('v0.2.0')).toBe(false);
	});

	it('reads the version from a tag', () => {
		expect(tagVersion('v0.2.0')).toBe('0.2.0');
		expect(tagVersion('refs/tags/v1.10.3')).toBe('1.10.3');
		expect(tagVersion('nightly')).toBeNull();
	});

	it('sets the version in each file and leaves the rest', () => {
		const json = '{\n\t"name": "songbird",\n\t"version": "0.0.1",\n\t"x": {"version": "9"}\n}';
		expect(setJsonVersion(json, '0.2.0')).toBe(json.replace('"0.0.1"', '"0.2.0"'));

		const ts = "/** doc */\nexport const APP_VERSION = '0.0.1';\n";
		expect(setAppVersion(ts, '0.2.0')).toBe("/** doc */\nexport const APP_VERSION = '0.2.0';\n");
	});

	it('refuses a file it cannot find the version in', () => {
		expect(() => setJsonVersion('{}', '1.0.0')).toThrow();
	});
});
