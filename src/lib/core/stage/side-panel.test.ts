import { describe, expect, it } from 'vitest';
import { SIDE_TURN_SECONDS, sidePanel } from './side-panel.ts';

const turns = (upNext: boolean, facts: number, at: number[]) => at.map((seconds) => sidePanel(seconds, upNext, facts)?.turn ?? null);

describe('side panel', () => {
	it('starts on a fact and swaps with Up next every turn', () => {
		const t = SIDE_TURN_SECONDS;
		expect(turns(true, 3, [0, t - 1, t, 2 * t - 1, 2 * t])).toEqual(['fact', 'fact', 'upNext', 'upNext', 'fact']);
	});

	it('shows the next fact on each fact turn', () => {
		const t = SIDE_TURN_SECONDS;
		expect([0, 2 * t, 4 * t].map((seconds) => sidePanel(seconds, true, 3)?.factIndex)).toEqual([0, 1, 2]);
	});

	it('stays on Up next when there are no facts, and on facts when Up next is off', () => {
		expect(turns(true, 0, [0, 25, 50])).toEqual(['upNext', 'upNext', 'upNext']);
		expect(turns(false, 2, [0, 25, 50])).toEqual(['fact', 'fact', 'fact']);
		expect([0, 25, 45].map((seconds) => sidePanel(seconds, false, 2)?.factIndex)).toEqual([0, 1, 2]);
		expect(sidePanel(0, true, 0)?.alternates).toBe(false);
		expect(sidePanel(0, true, 1)?.alternates).toBe(true);
	});

	it('shows nothing when Up next is off and there are no facts', () => {
		expect(sidePanel(10, false, 0)).toBeNull();
	});

	it('reports progress through the turn and treats a clock before zero as zero', () => {
		expect(sidePanel(5, true, 1, 20)?.progress).toBeCloseTo(0.25);
		expect(sidePanel(-8, true, 1)).toMatchObject({ turn: 'fact', factIndex: 0, progress: 0 });
	});
});
