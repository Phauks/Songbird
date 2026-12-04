/**
 * Checks that depend on what the host set up rather than on the hardware. All song prep runs on
 * a rented GPU (Trevor, 2026-12-04: "we are not doing local separation. we have moved to total
 * rental."), so most of these look at the rental: the account, machines for rent within the host's
 * limits, and the program a machine runs. None of them rents a machine or spends money.
 */
import type { DeviceCheck } from './device-check.ts';

/** The rented GPU account: a key is kept and the provider accepts it. */
export const rentedGpuCheck: DeviceCheck = {
	id: 'rented-gpu',
	area: 'song-prep',
	cost: 'instant',
	runsOn: ['desktop', 'box', 'android', 'ios'],
	async run({ probe }) {
		const { rental } = await probe.setup();
		if (!rental) return { verdict: 'not-here', facts: [] };
		const provider = { code: 'provider', value: rental.provider };
		if (rental.key === 'none') return { verdict: 'not-set-up', facts: [provider] };
		if (rental.key === 'refused') return { verdict: 'failed', facts: [provider, { code: 'key-refused', value: true }] };
		const facts = rental.balance === undefined ? [provider] : [provider, { code: 'balance', value: rental.balance }];
		return { verdict: 'cloud', facts };
	}
};

/** Machines for rent right now within the host's price limit. Asking costs nothing. */
export const gpuOffersCheck: DeviceCheck = {
	id: 'gpu-offers',
	area: 'song-prep',
	cost: 'quick',
	runsOn: ['desktop', 'box', 'android', 'ios'],
	async run({ probe }) {
		const { rental } = await probe.setup();
		if (!rental || rental.key !== 'kept') return { verdict: 'not-set-up', facts: [] };
		const offers = await probe.gpuOffers();
		if (offers.length === 0) return { verdict: 'failed', facts: [{ code: 'offers', value: 0 }] };
		const cheapest = offers.reduce((a, b) => (b.dollarsPerHour < a.dollarsPerHour ? b : a));
		return {
			verdict: 'cloud',
			facts: [
				{ code: 'offers', value: offers.length },
				{ code: 'cheapest-gpu', value: cheapest.gpu },
				{ code: 'cheapest-per-hour', value: Math.round(cheapest.dollarsPerHour * 1000) / 1000 }
			]
		};
	}
};

/** The program a rented machine downloads and runs, published for this version of Songbird. */
export const gpuWorkerCheck: DeviceCheck = {
	id: 'gpu-worker',
	area: 'song-prep',
	cost: 'quick',
	runsOn: ['desktop', 'box', 'android', 'ios'],
	async run({ probe }) {
		return (await probe.gpuWorkerPublished()) ? { verdict: 'ready', facts: [] } : { verdict: 'failed', facts: [{ code: 'no-worker', value: true }] };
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
