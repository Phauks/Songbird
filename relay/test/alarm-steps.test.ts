import { describe, expect, it } from 'vitest';
import { runAlarmSteps } from '../src/alarm-steps.ts';

describe('runAlarmSteps', () => {
	it('runs every step in order and says all went well', async () => {
		const ran: string[] = [];
		const clean = await runAlarmSteps(
			[
				['a', () => void ran.push('a')],
				['b', async () => void ran.push('b')]
			],
			() => {
				throw new Error('nothing failed');
			}
		);
		expect(ran).toEqual(['a', 'b']);
		expect(clean).toBe(true);
	});

	it('keeps going after a step that throws, and names it', async () => {
		const ran: string[] = [];
		const failed: string[] = [];
		const clean = await runAlarmSteps(
			[
				['song end', () => void ran.push('song end')],
				[
					'machines',
					async () => {
						throw new Error('The room has no host');
					}
				],
				[
					'prep',
					() => {
						throw new Error('sync');
					}
				],
				['next alarm', () => void ran.push('next alarm')]
			],
			(name, error) => failed.push(`${name}: ${String(error)}`)
		);
		expect(ran).toEqual(['song end', 'next alarm']);
		expect(failed).toEqual(['machines: Error: The room has no host', 'prep: Error: sync']);
		expect(clean).toBe(false);
	});

	it('still runs the rest when telling about a failure throws', async () => {
		const ran: string[] = [];
		const clean = await runAlarmSteps(
			[
				[
					'a',
					() => {
						throw new Error('a');
					}
				],
				['b', () => void ran.push('b')]
			],
			() => {
				throw new Error('the log is full');
			}
		);
		expect(ran).toEqual(['b']);
		expect(clean).toBe(false);
	});
});
