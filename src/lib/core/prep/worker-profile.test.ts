import { describe, expect, it } from 'vitest';
import raw from '../../../../worker/profile.json' with { type: 'json' };
import { bundleRef, parseWorkerProfile, WORKER_PROFILE, workerImage } from './worker-profile.ts';

const copy = () => JSON.parse(JSON.stringify(raw)) as Record<string, Record<string, unknown>>;

describe('the GPU worker profile', () => {
	it('reads the checked-in profile', () => {
		expect(WORKER_PROFILE.tiers.budget.minVramGb).toBeGreaterThan(0);
		expect(WORKER_PROFILE.tiers.fast.gpus.length).toBeGreaterThan(0);
		expect(WORKER_PROFILE.machine.race).toBeGreaterThanOrEqual(1);
		expect(Object.keys(WORKER_PROFILE.tiers).some((id) => id.startsWith('$'))).toBe(false);
	});

	it('names the image to rent, or a whole reference given instead', () => {
		expect(workerImage(WORKER_PROFILE)).toBe(WORKER_PROFILE.image.rent);
		expect(workerImage(WORKER_PROFILE, ' vastai/base-image:other ')).toBe('vastai/base-image:other');
		expect(workerImage(WORKER_PROFILE, '')).toBe(WORKER_PROFILE.image.rent);
	});

	it('splits the bundle reference into registry, repository and tag', () => {
		const [registry, ...rest] = WORKER_PROFILE.bundle.name.split('/');
		expect(bundleRef(WORKER_PROFILE)).toEqual({ registry, repository: rest.join('/'), tag: WORKER_PROFILE.bundle.tag });
		expect(bundleRef(WORKER_PROFILE, 'ghcr.io/me/worker:dev')).toEqual({ registry: 'ghcr.io', repository: 'me/worker', tag: 'dev' });
		expect(bundleRef(WORKER_PROFILE, 'no-tag')).toBeNull();
		expect(bundleRef(WORKER_PROFILE, "ghcr.io/me/w:x';rm")).toBeNull();
	});

	it('names the first bad field, so a typo fails CI', () => {
		const p = copy();
		p.engine.backend = 'metal';
		expect(() => parseWorkerProfile(p)).toThrow('engine.backend');
		const q = copy();
		q.machine.race = 9;
		expect(() => parseWorkerProfile(q)).toThrow('machine.race');
		const r = copy();
		r.bundle.name = 'Not A Bundle';
		expect(() => parseWorkerProfile(r)).toThrow('bundle.name');
		expect(() => parseWorkerProfile(null)).toThrow();
	});

	it('needs a budget and a fast tier, each complete', () => {
		const p = copy();
		delete (p.tiers as Record<string, unknown>).fast;
		expect(() => parseWorkerProfile(p)).toThrow('budget and fast');
		const q = copy();
		(q.tiers as Record<string, Record<string, unknown>>).budget.maxDollarsPerHour = 50;
		expect(() => parseWorkerProfile(q)).toThrow('tier budget');
	});
});
