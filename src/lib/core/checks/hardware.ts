/** The "This device" card: what the device says about itself, as facts the screen words. */
import type { CheckFact, DeviceCheck } from './device-check.ts';

export const hardwareCheck: DeviceCheck = {
	id: 'hardware',
	area: 'hardware',
	cost: 'instant',
	runsOn: ['desktop', 'box', 'android', 'ios'],
	async run({ probe }) {
		const hw = await probe.hardware();
		const facts: CheckFact[] = [
			{ code: 'cpu', value: hw.cpu },
			{ code: 'cores', value: hw.cores, unit: 'cores' },
			{ code: 'memory', value: hw.memoryBytes, unit: 'bytes' },
			{ code: 'system', value: hw.system }
		];
		if (hw.freeMemoryBytes !== undefined) facts.push({ code: 'free-memory', value: hw.freeMemoryBytes, unit: 'bytes' });
		if (hw.freeDiskBytes !== undefined) facts.push({ code: 'free-disk', value: hw.freeDiskBytes, unit: 'bytes' });
		if (hw.gpu) facts.push({ code: 'gpu', value: hw.gpu });
		if (hw.gpuBackend) facts.push({ code: 'gpu-backend', value: hw.gpuBackend });
		if (hw.batteryPercent !== undefined) facts.push({ code: 'battery', value: hw.batteryPercent, unit: 'percent' });
		if (hw.charging !== undefined) facts.push({ code: 'charging', value: hw.charging });
		return { verdict: 'ready', facts };
	}
};
