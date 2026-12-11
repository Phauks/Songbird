import { describe, expect, it } from 'vitest';
import { handleSongPartsSettings, SONG_PARTS_SETTINGS_PATH, type SongPartsSettingsStore } from '../src/song-parts-settings.ts';
import { upgradeSongPartsSettings, type SongPartsSettings } from '../../src/lib/core/prep/separation-model.ts';

function store(): SongPartsSettingsStore & { saved: unknown } {
	const s = {
		saved: undefined as unknown,
		async songPartsSettings() {
			return upgradeSongPartsSettings(s.saved);
		},
		async saveSongPartsSettings(settings: SongPartsSettings) {
			s.saved = settings;
		}
	};
	return s;
}

const url = `https://relay.test${SONG_PARTS_SETTINGS_PATH}`;
const post = (body: string) => new Request(url, { method: 'POST', body });

describe('the host song parts settings', () => {
	it('answers BS-RoFormer SW before anything is saved', async () => {
		const answer = await handleSongPartsSettings(new Request(url), store());
		expect(await answer.json()).toEqual({ model: 'bs-roformer-sw' });
	});

	it('saves a valid choice and answers it', async () => {
		const s = store();
		const answer = await handleSongPartsSettings(post(JSON.stringify({ model: 'htdemucs6' })), s);
		expect(await answer.json()).toEqual({ model: 'htdemucs6' });
		expect(s.saved).toEqual({ model: 'htdemucs6' });
	});

	it('refuses a model it does not know, and anything but JSON', async () => {
		const s = store();
		expect((await handleSongPartsSettings(post(JSON.stringify({ model: 'mega-53' })), s)).status).toBe(400);
		expect((await handleSongPartsSettings(post('htdemucs6'), s)).status).toBe(400);
		expect(s.saved).toBeUndefined();
		expect((await handleSongPartsSettings(new Request(url, { method: 'PUT' }), s)).status).toBe(405);
	});
});
