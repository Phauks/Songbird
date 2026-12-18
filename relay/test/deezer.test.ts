import { describe, expect, it } from 'vitest';
import { deezerData, DeezerError } from '../src/deezer.ts';

describe('asking Deezer', () => {
	it('throws on the error Deezer sends as a normal answer, so it is never kept as an empty page', () => {
		// The shape of Deezer's quota error (https://developers.deezer.com/api/errors, code 4).
		expect(() => deezerData({ error: { type: 'Exception', message: 'Quota limit exceeded', code: 4 } })).toThrow(new DeezerError('Deezer: Quota limit exceeded'));
		expect(() => deezerData({ error: {} })).toThrow('Deezer: error');
		expect(deezerData({ data: [] })).toEqual({ data: [] });
	});
});
