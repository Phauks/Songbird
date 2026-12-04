/**
 * Checks that depend on what the host set up rather than on the hardware: the song downloader,
 * guests joining from anywhere (the Songbird relay) and the optional rented GPU.
 */
import type { DeviceCheck } from './device-check.ts';

/** Song downloads: the downloader is there and answers. A phone downloads through the cloud (not built yet). */
export const songDownloadsCheck: DeviceCheck = {
	id: 'song-downloads',
	area: 'song-prep',
	cost: 'instant',
	runsOn: ['desktop', 'box'],
	async run({ probe }) {
		const { downloader } = await probe.setup();
		if (downloader === undefined) return { verdict: 'not-here', facts: [] };
		if (downloader === null) return { verdict: 'not-set-up', facts: [] };
		return { verdict: 'ready', facts: [{ code: 'downloader-version', value: downloader }] };
	}
};

/** Guests joining from anywhere, through the Songbird relay (relay/). */
export const guestsAnywhereCheck: DeviceCheck = {
	id: 'guests-anywhere',
	area: 'mics-guests',
	cost: 'quick',
	runsOn: ['desktop', 'box', 'android', 'ios'],
	async run({ probe }) {
		const { relay } = await probe.setup();
		if (relay === 'reachable') return { verdict: 'cloud', facts: [{ code: 'relay', value: 'reachable' }] };
		if (relay === 'unreachable') return { verdict: 'failed', facts: [{ code: 'relay', value: 'unreachable' }] };
		return { verdict: 'not-set-up', facts: [] };
	}
};

/** The optional rented GPU (box/rented-gpu.ts): off until the host keeps a key and turns it on. */
export const rentedGpuCheck: DeviceCheck = {
	id: 'rented-gpu',
	area: 'song-prep',
	cost: 'instant',
	runsOn: ['desktop', 'box', 'android', 'ios'],
	async run({ probe }) {
		const { rentedGpu } = await probe.setup();
		if (rentedGpu === undefined) return { verdict: 'not-here', facts: [] };
		return rentedGpu === 'on' ? { verdict: 'cloud', facts: [] } : { verdict: 'not-set-up', facts: [] };
	}
};
