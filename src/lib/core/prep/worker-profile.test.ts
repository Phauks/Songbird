import { describe, expect, it } from 'vitest';
import raw from '../../../../worker/profile.json' with { type: 'json' };
import { bundleUrls, parseWorkerProfile, WORKER_PROFILE, workerImage } from './worker-profile.ts';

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

	it("looks for the bundle on this version's release, then the development prerelease", () => {
		const { repo, asset, devTag } = WORKER_PROFILE.bundle;
		expect(bundleUrls(WORKER_PROFILE, '0.2.0')).toEqual([
			`https://github.com/${repo}/releases/download/v0.2.0/${asset}`,
			`https://github.com/${repo}/releases/download/${devTag}/${asset}`
		]);
		expect(bundleUrls(WORKER_PROFILE, '0.2.0', ' https://example.test/w.tgz ')).toEqual(['https://example.test/w.tgz']);
		expect(bundleUrls(WORKER_PROFILE, '0.2.0', 'http://example.test/w.tgz')).toEqual([]);
		expect(bundleUrls(WORKER_PROFILE, '0.2.0', "https://x/w';rm")).toEqual([]);
	});

	it('names the first bad field, so a typo fails CI', () => {
		const p = copy();
		p.engine.backend = 'metal';
		expect(() => parseWorkerProfile(p)).toThrow('engine.backend');
		const q = copy();
		q.machine.race = 9;
		expect(() => parseWorkerProfile(q)).toThrow('machine.race');
		const r = copy();
		r.bundle.repo = 'not a repo';
		expect(() => parseWorkerProfile(r)).toThrow('bundle.repo');
		expect(() => parseWorkerProfile(null)).toThrow();
	});

	it('reads the preferred machines and avoided hosts as ids, and refuses anything else', () => {
		const p = copy();
		(p.tiers as Record<string, Record<string, unknown>>).fast.preferredMachines = [123, '456'];
		expect(parseWorkerProfile(p).tiers.fast.preferredMachines).toEqual(['123', '456']);
		const q = copy();
		(q.tiers as Record<string, Record<string, unknown>>).budget.preferredHosts = ['1; rm'];
		expect(() => parseWorkerProfile(q)).toThrow('preferredMachines and preferredHosts');
		const r = copy();
		r.machine.avoidHosts = ['x y'];
		expect(() => parseWorkerProfile(r)).toThrow('avoidHosts');
		const t = copy();
		t.worker.youtubeCheck = 'not an id';
		expect(() => parseWorkerProfile(t)).toThrow('worker.youtubeCheck');
		const u = copy();
		u.worker.textModel = '--rm';
		expect(() => parseWorkerProfile(u)).toThrow('worker.textModel');
		const none = copy();
		none.worker.textModel = '';
		expect(parseWorkerProfile(none).worker.textModel).toBe('');
	});

	it('holds the host study values', () => {
		const m = WORKER_PROFILE.machine;
		expect(m.race).toBeGreaterThanOrEqual(1);
		expect(m.excludeGpus).toContain('Tesla T4');
		expect(m.avoidHosts.length).toBeGreaterThan(0);
		expect(WORKER_PROFILE.tiers.budget.preferredMachines.length).toBeGreaterThan(0);
		expect(WORKER_PROFILE.tiers.fast.preferredHosts.length).toBeGreaterThan(0);
	});

	it('needs a budget and a fast tier, each complete', () => {
		const p = copy();
		delete (p.tiers as Record<string, unknown>).fast;
		expect(() => parseWorkerProfile(p)).toThrow('budget and fast');
		const q = copy();
		(q.tiers as Record<string, Record<string, unknown>>).budget.maxDollarsPerHour = 50;
		expect(() => parseWorkerProfile(q)).toThrow('tier budget');
	});

	it('says how much a machine does at once', () => {
		expect(WORKER_PROFILE.worker.downloadsAtOnce).toBeGreaterThanOrEqual(1);
		expect(WORKER_PROFILE.tiers.budget.songsAtOnce).toBeGreaterThanOrEqual(1);
		expect(WORKER_PROFILE.tiers.fast.songsAtOnce).toBeGreaterThanOrEqual(1);
		const p = copy();
		(p.tiers as Record<string, Record<string, unknown>>).fast.songsAtOnce = 0;
		expect(() => parseWorkerProfile(p)).toThrow('tier fast');
		const q = copy();
		(q as Record<string, Record<string, unknown>>).worker.downloadsAtOnce = 20;
		expect(() => parseWorkerProfile(q)).toThrow('worker.downloadsAtOnce');
	});
});
