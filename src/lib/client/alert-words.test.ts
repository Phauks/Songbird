import { describe, expect, it } from 'vitest';
import { alertsFrom } from '#lib/core/errors/alerts.ts';
import { GPU_PROBLEMS } from '#lib/core/prep/rented-gpu.ts';
import { alertWords, opensRentedGpu } from './alert-words.ts';

describe('alert words', () => {
	it("says the rented GPU's own reason, and points at its card", () => {
		const [alert] = alertsFrom([{ id: 'a', code: 'separator-missing', at: 1, songId: 's1', cause: 'no-key' }]);
		expect(alertWords(alert)).toEqual({
			title: "Songbird can't rent a GPU machine",
			fix: 'No rental account is signed in yet. Sign in on the Rented GPU card in Settings.'
		});
		expect(opensRentedGpu(alert)).toBe(true);
	});

	it('words every reason, and falls back without one', () => {
		for (const cause of GPU_PROBLEMS) {
			const [alert] = alertsFrom([{ id: 'a', code: 'separator-missing', at: 1, cause }]);
			expect(alertWords(alert)?.fix.length, cause).toBeGreaterThan(20);
		}
		const [plain] = alertsFrom([{ id: 'a', code: 'separator-missing', at: 1 }]);
		expect(alertWords(plain)?.fix).toContain('Check the Rented GPU card in Settings');
	});

	it('words other alerts as their problem, never the admin page', () => {
		const [alert] = alertsFrom([{ id: 'a', code: 'lyrics-missing', at: 1, subject: 'Dancing Queen' }]);
		expect(alertWords(alert)?.title).toBe('Dancing Queen will play without lyrics');
		expect(opensRentedGpu(alert)).toBe(false);
		for (const cause of [...GPU_PROBLEMS, undefined]) {
			const [gpu] = alertsFrom([{ id: 'a', code: 'separator-missing', at: 1, cause }]);
			expect(JSON.stringify(alertWords(gpu))).not.toMatch(/admin page/i);
		}
	});
});
