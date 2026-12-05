import { describe, expect, it } from 'vitest';
import { DE_ESS, DeEsser, GATE, Gate } from './dynamics.ts';

const RATE = 48000;

function tone(hz: number, db: number, seconds: number): Float32Array {
	const out = new Float32Array(Math.round(RATE * seconds));
	const amp = 10 ** (db / 20);
	for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * hz * i) / RATE);
	return out;
}

function rmsDb(samples: Float32Array, from = 0, to = samples.length): number {
	let sum = 0;
	for (let i = from; i < to; i++) sum += samples[i] ** 2;
	return 10 * Math.log10(sum / (to - from) || 1e-12);
}

describe('automatic mute (gate)', () => {
	it('passes everything through while off', () => {
		const gate = new Gate(RATE);
		const quiet = tone(200, -70, 0.2);
		const copy = quiet.slice();
		gate.process(quiet);
		expect(quiet).toEqual(copy);
	});

	it('lets singing through and turns quiet room sound down to the floor', () => {
		const gate = new Gate(RATE);
		gate.on = true;
		const sung = tone(220, -20, 0.5);
		gate.process(sung);
		expect(rmsDb(sung, RATE * 0.1)).toBeCloseTo(rmsDb(tone(220, -20, 0.5), RATE * 0.1), 1);

		const room = new Gate(RATE);
		room.on = true;
		const hum = tone(100, -60, 2);
		const before = rmsDb(hum, RATE * 1.5);
		room.process(hum);
		expect(before - rmsDb(hum, RATE * 1.5)).toBeGreaterThan(-GATE.floorDb - 1);
		expect(room.open).toBe(false);
	});

	it('stays open for the hold time after the singing stops, then closes', () => {
		const gate = new Gate(RATE);
		gate.on = true;
		gate.process(tone(220, -20, 0.2));
		gate.process(new Float32Array(Math.round((RATE * GATE.holdMs) / 2000)));
		expect(gate.open).toBe(true);
		gate.process(new Float32Array(Math.round((RATE * GATE.holdMs) / 1000)));
		expect(gate.open).toBe(false);
	});
});

describe('softer S sounds (de-esser)', () => {
	it('turns down a loud hiss far more than a voice tone at the same level', () => {
		const hiss = tone(7000, -12, 0.3);
		const voice = tone(300, -12, 0.3);
		const before = { hiss: rmsDb(hiss, RATE * 0.1), voice: rmsDb(voice, RATE * 0.1) };
		const a = new DeEsser(RATE);
		a.on = true;
		a.process(hiss);
		const b = new DeEsser(RATE);
		b.on = true;
		b.process(voice);
		expect(before.hiss - rmsDb(hiss, RATE * 0.1)).toBeGreaterThan(6);
		expect(before.voice - rmsDb(voice, RATE * 0.1)).toBeLessThan(0.5);
	});

	it('never turns the high part down more than its limit', () => {
		const deEss = new DeEsser(RATE);
		deEss.on = true;
		deEss.process(tone(8000, 0, 0.3));
		expect(20 * Math.log10(deEss.gain)).toBeGreaterThan(DE_ESS.maxCutDb - 0.01);
		expect(20 * Math.log10(deEss.gain)).toBeLessThan(DE_ESS.maxCutDb + 0.5);
	});

	it('passes everything through while off', () => {
		const hiss = tone(7000, -12, 0.1);
		const copy = hiss.slice();
		new DeEsser(RATE).process(hiss);
		expect(hiss).toEqual(copy);
	});
});
