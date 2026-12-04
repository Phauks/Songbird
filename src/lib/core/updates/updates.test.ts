import { describe, expect, it } from 'vitest';
import { headerShowsUpdate, releaseNotes, updateCard, type UpdateStatus } from './updates.ts';

const base: UpdateStatus = {
	canUpdate: true,
	current: '0.1.0',
	settings: { checkOnOpen: true, installByItself: false },
	phase: 'idle',
	checkedAt: 1_700_000_000_000,
	newer: null,
	downloaded: 0,
	total: null,
	error: null
};
const newer = { version: '0.2.0', notes: '## What\'s Changed\n* Faster vocal removal by @Phauks in https://github.com/x/y/pull/40', date: '2026-12-10T00:00:00Z' };

describe('updateCard', () => {
	it('says when this copy cannot update itself', () => {
		expect(updateCard({ ...base, canUpdate: false }, false)).toEqual({ kind: 'unavailable' });
	});

	it('is up to date with nothing newer', () => {
		expect(updateCard(base, false)).toEqual({ kind: 'upToDate', checkedAt: base.checkedAt });
	});

	it('shows checking only while nothing newer is known', () => {
		expect(updateCard({ ...base, phase: 'checking' }, false).kind).toBe('checking');
		expect(updateCard({ ...base, phase: 'checking', newer }, false).kind).toBe('available');
	});

	it('offers Update between songs only', () => {
		const between = updateCard({ ...base, newer }, false);
		const singing = updateCard({ ...base, newer }, true);
		expect(between).toMatchObject({ kind: 'available', version: '0.2.0', canInstall: true, notes: ['Faster vocal removal'] });
		expect(singing).toMatchObject({ kind: 'available', canInstall: false });
	});

	it('follows a download in megabytes', () => {
		const card = updateCard({ ...base, newer, phase: 'downloading', downloaded: 38_200_000, total: 90_000_000 }, false);
		expect(card).toEqual({ kind: 'downloading', version: '0.2.0', doneMb: 38, totalMb: 90, share: 38_200_000 / 90_000_000 });
	});

	it('handles a download of unknown size', () => {
		const card = updateCard({ ...base, newer, phase: 'downloading', downloaded: 5_000_000, total: null }, false);
		expect(card).toMatchObject({ totalMb: null, share: null });
	});

	it('says an update waits for Songbird to close', () => {
		expect(updateCard({ ...base, newer, phase: 'readyOnClose' }, true)).toEqual({ kind: 'readyOnClose', version: '0.2.0' });
	});

	it('still offers the button while a background download runs', () => {
		expect(updateCard({ ...base, newer, phase: 'preparing' }, false)).toMatchObject({ kind: 'available', canInstall: true });
	});

	it('shows restarting', () => {
		expect(updateCard({ ...base, newer, phase: 'restarting' }, false)).toEqual({ kind: 'restarting', version: '0.2.0' });
	});
});

describe('headerShowsUpdate', () => {
	it('shows only when something new can be acted on', () => {
		expect(headerShowsUpdate(null)).toBe(false);
		expect(headerShowsUpdate(base)).toBe(false);
		expect(headerShowsUpdate({ ...base, newer })).toBe(true);
		expect(headerShowsUpdate({ ...base, newer, phase: 'readyOnClose' })).toBe(false);
		expect(headerShowsUpdate({ ...base, newer, canUpdate: false })).toBe(false);
	});
});

describe('releaseNotes', () => {
	it("keeps GitHub's bullet points without credits or links", () => {
		const body = [
			"## What's Changed",
			'* Faster vocal removal on Mac by @Phauks in https://github.com/Phauks/Songbird/pull/40',
			'- Steam Deck: bigger buttons',
			'',
			'**Full Changelog**: https://github.com/Phauks/Songbird/compare/v0.1.0...v0.2.0'
		].join('\n');
		expect(releaseNotes(body)).toEqual(['Faster vocal removal on Mac', 'Steam Deck: bigger buttons']);
	});

	it('stops at the limit and handles no notes', () => {
		expect(releaseNotes('* a\n* b\n* c', 2)).toEqual(['a', 'b']);
		expect(releaseNotes(null)).toEqual([]);
		expect(releaseNotes('Just a sentence.')).toEqual([]);
	});
});
