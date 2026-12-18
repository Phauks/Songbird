import { describe, expect, it } from 'vitest';
import { deezerTrackPath, hasPreview, LISTEN_DUCK, listenDuck, previewAddress, previewFromDeezer, previewProgress, previewRequest } from './preview.ts';

describe('song previews', () => {
	it('looks a Deezer song up by its id', () => {
		expect(deezerTrackPath({ id: 'deezer:884025', isrc: 'SEAYD7601020' })).toBe('/track/884025');
	});

	it('looks a song from another catalogue up by ISRC', () => {
		expect(deezerTrackPath({ id: 'musicbrainz:5b11f4ce-a62d-471e-81fc-a69a8278c7da', isrc: 'seayd7601020' })).toBe('/track/isrc:SEAYD7601020');
	});

	it('gives no preview without a Deezer id or an ISRC', () => {
		expect(hasPreview({ id: 'musicbrainz:5b11f4ce-a62d-471e-81fc-a69a8278c7da' })).toBe(false);
		expect(hasPreview({ id: 'demo:1', isrc: 'not an isrc' })).toBe(false);
		expect(previewAddress({ id: 'demo:1' })).toBeNull();
	});

	it('builds the address a screen plays and reads it back', () => {
		const address = previewAddress({ id: 'musicbrainz:x', isrc: 'SEAYD7601020' })!;
		expect(address).toBe('/api/preview?id=musicbrainz%3Ax&isrc=SEAYD7601020');
		expect(previewRequest(new URL(address, 'https://example.org').searchParams)).toEqual({ id: 'musicbrainz:x', isrc: 'SEAYD7601020' });
	});

	it('refuses odd requests', () => {
		expect(previewRequest(new URLSearchParams())).toBeNull();
		expect(previewRequest(new URLSearchParams({ id: 'musicbrainz:x' }))).toBeNull();
		expect(previewRequest(new URLSearchParams({ id: 'deezer:1', isrc: 'bad' }))).toBeNull();
		expect(previewRequest(new URLSearchParams({ id: 'x'.repeat(201) }))).toBeNull();
	});

	it("takes only https links on Deezer's preview servers", () => {
		const good = 'https://cdnt-preview.dzcdn.net/api/1/1/9/1/6/0/916f.mp3?hdnea=exp=1796422989~hmac=4a8a';
		expect(previewFromDeezer({ preview: good })).toBe(good);
		expect(previewFromDeezer({ preview: '' })).toBeNull();
		expect(previewFromDeezer({ preview: 'http://cdnt-preview.dzcdn.net/a.mp3' })).toBeNull();
		expect(previewFromDeezer({ preview: 'https://dzcdn.net.example.org/a.mp3' })).toBeNull();
		expect(previewFromDeezer({ preview: 'not a link' })).toBeNull();
		expect(previewFromDeezer(null)).toBeNull();
	});

	it('measures how far the preview has played', () => {
		expect(previewProgress(12)).toBeCloseTo(0.4);
		expect(previewProgress(45)).toBe(1);
		expect(previewProgress(Number.NaN)).toBe(0);
		expect(previewProgress(5, 0)).toBe(0);
	});

	it('lowers the room\'s song to a fifth while something plays on this screen', () => {
		expect(LISTEN_DUCK).toBe(0.2);
		expect(listenDuck(true)).toBe(0.2);
		expect(listenDuck(false)).toBe(1);
	});
});
