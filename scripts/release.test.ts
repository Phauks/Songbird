import { describe, expect, it } from 'vitest';
import { isVersion, setAppVersion, setCargoVersion, setJsonVersion, tagVersion, updateFeed, updaterConfig } from './release.ts';

describe('updaterConfig', () => {
	it('adds nothing without a public key, so test builds have no updater', () => {
		expect(updaterConfig(undefined, 'a/b')).toEqual({});
		expect(updaterConfig('  ', 'a/b')).toEqual({});
	});

	it('turns on signed update files and points at the latest release', () => {
		const config = updaterConfig('KEY\n', 'Phauks/Songbird') as {
			bundle: { createUpdaterArtifacts: boolean };
			plugins: { updater: { pubkey: string; endpoints: string[] } };
		};
		expect(config.bundle.createUpdaterArtifacts).toBe(true);
		expect(config.plugins.updater.pubkey).toBe('KEY');
		expect(config.plugins.updater.endpoints).toEqual([
			'https://github.com/Phauks/Songbird/releases/latest/download/latest.json'
		]);
	});

	it('uses GitHub latest release, which skips drafts', () => {
		expect(updateFeed('x/y')).toContain('/releases/latest/download/');
	});
});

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

		const cargo = '[package]\nname = "songbird-desktop"\nversion = "0.0.1"\n\n[dependencies]\ntauri = { version = "2" }\n';
		expect(setCargoVersion(cargo, '0.2.0')).toBe(cargo.replace('"0.0.1"', '"0.2.0"'));

		const ts = "/** doc */\nexport const APP_VERSION = '0.0.1';\n";
		expect(setAppVersion(ts, '0.2.0')).toBe("/** doc */\nexport const APP_VERSION = '0.2.0';\n");
	});

	it('refuses a file it cannot find the version in', () => {
		expect(() => setJsonVersion('{}', '1.0.0')).toThrow();
		expect(() => setCargoVersion('[workspace]\n', '1.0.0')).toThrow();
	});
});
