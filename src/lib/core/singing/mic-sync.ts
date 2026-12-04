/**
 * Putting a singer's mic on the song's timeline.
 *
 * A phone's pitch frames carry the phone's own clock. Three steps bring them onto the song:
 *
 * 1. Clock offset: the phone pings the room server a few times and keeps the exchange with the
 *    shortest round trip, as NTP does (RFC 5905, section 8: offset = ((t2 - t1) + (t3 - t4)) / 2).
 * 2. Song start: the room says at which server time the song's 0 s left the stage.
 * 3. Delay check: the stage plays a few beeps at known server times and the mic listens for them.
 *    How late it hears them is everything between the stage and the mic in one number: the TV or
 *    speaker's output delay, sound travelling across the room, and the mic's input delay. We measure
 *    it instead of trusting the browser's reported latencies, which MDN marks as estimates and
 *    which have been found unreliable for mics (MDN, MediaTrackSettings.latency; "Browser audio
 *    latency", LessWrong, 2023). A singer sings along to what they hear, so that same delay sits
 *    in their voice and is taken off.
 *
 * Then: song time = server time of the frame - song start - measured delay.
 * Pure TypeScript.
 */

/** One ping: phone send time, server reply time, phone receive time, all in seconds. */
export interface ClockSample {
	sent: number;
	server: number;
	received: number;
}

/** Server clock minus device clock, from the ping with the smallest round trip. */
export function clockOffset(samples: readonly ClockSample[]): { offset: number; roundTrip: number } | null {
	let best: ClockSample | null = null;
	for (const s of samples) {
		if (!(s.received >= s.sent)) continue;
		if (!best || s.received - s.sent < best.received - best.sent) best = s;
	}
	if (!best) return null;
	return { offset: best.server - (best.sent + best.received) / 2, roundTrip: best.received - best.sent };
}

/** The beeps the stage plays for a delay check. */
export interface BeepPlan {
	/** Server times, in seconds, at which each beep starts leaving the stage. */
	times: number[];
	/** Tone of the beeps in Hz: high enough to stand out from voices and room hum. */
	hz: number;
	/** Length of each beep in seconds. */
	length: number;
}

/** Four beeps 0.6 s apart, starting `lead` seconds after `now` (server time). */
export function planBeeps(now: number, lead = 1.5, count = 4, gap = 0.6): BeepPlan {
	return { times: Array.from({ length: count }, (_, i) => now + lead + i * gap), hz: 2000, length: 0.08 };
}

/**
 * Onsets of a tone in a block of mic audio: Goertzel power at `hz` every `step` seconds, and a
 * rise from quiet to loud marks a beep. Returns onset times in seconds from the block's start.
 */
export function findBeeps(samples: ArrayLike<number>, sampleRate: number, hz: number, step = 0.0025): number[] {
	const n = Math.max(16, Math.round(step * sampleRate));
	const coeff = 2 * Math.cos((2 * Math.PI * hz) / sampleRate);
	const powers: number[] = [];
	// Share of each window's energy that is the tone itself: near 1 for a clean beep, near 0 for
	// voices, music or a loud tone at another pitch.
	const tonal: number[] = [];
	const len = 4 * n;
	for (let start = 0; start + len <= samples.length; start += n) {
		// Window of 4 steps (10 ms) for each power reading.
		let s1 = 0;
		let s2 = 0;
		let energy = 0;
		for (let i = start; i < start + len; i++) {
			const s0 = samples[i] + coeff * s1 - s2;
			s2 = s1;
			s1 = s0;
			energy += samples[i] * samples[i];
		}
		const raw = s1 * s1 + s2 * s2 - coeff * s1 * s2;
		powers.push(raw / len);
		tonal.push(energy > 0 ? raw / (energy * (len / 2)) : 0);
	}
	if (powers.length === 0) return [];
	const sorted = [...powers].sort((a, b) => a - b);
	const floor = sorted[Math.floor(sorted.length * 0.3)];
	const peak = sorted[sorted.length - 1];
	// A beep must stand 20 dB over the quiet part of the recording.
	if (peak < floor * 100 || peak <= 0) return [];
	const rise = Math.sqrt(floor * peak); // halfway in dB
	const onsets: number[] = [];
	let armed = true;
	for (let k = 0; k < powers.length; k++) {
		if (armed && powers[k] >= rise && tonal[k] > 0.3) {
			// The window that first crosses ends at the onset; step back to where it began rising.
			onsets.push(((k + 2) * n) / sampleRate);
			armed = false;
		} else if (!armed && powers[k] < Math.sqrt(floor * rise)) {
			armed = true;
		}
	}
	return onsets;
}

export interface DelayResult {
	/** Seconds the mic hears the stage late, or null when the check failed. */
	delay: number | null;
	/** How many planned beeps were heard and agreed. */
	heard: number;
	reason?: 'too-few-beeps' | 'beeps-disagree';
}

/**
 * The delay from heard beep times (already in server time) against the plan: each heard beep is
 * matched to the planned beep just before it, the median gap wins, and at least `need` beeps must
 * agree with it within `agree` seconds.
 */
export function measureDelay(plan: BeepPlan, heard: readonly number[], need = 3, agree = 0.02, maxDelay = 0.6): DelayResult {
	const gaps: number[] = [];
	for (const t of plan.times) {
		const h = heard.find((x) => x >= t - 0.02 && x <= t + maxDelay);
		if (h !== undefined) gaps.push(h - t);
	}
	if (gaps.length < need) return { delay: null, heard: gaps.length, reason: 'too-few-beeps' };
	const sorted = [...gaps].sort((a, b) => a - b);
	const median = sorted[Math.floor(sorted.length / 2)];
	const agreeing = gaps.filter((g) => Math.abs(g - median) <= agree);
	if (agreeing.length < need) return { delay: null, heard: agreeing.length, reason: 'beeps-disagree' };
	const mean = agreeing.reduce((a, b) => a + b, 0) / agreeing.length;
	return { delay: Math.max(0, mean), heard: agreeing.length };
}

/**
 * Fallback when the room is too loud to hear the beeps: the singer taps along. Taps have no mic
 * input delay in them, so an estimate of it is added (the browser's figure when it gives one,
 * otherwise 30 ms, our own rough guess for phone mics).
 */
export function delayFromTaps(plan: BeepPlan, taps: readonly number[], micLatency?: number): DelayResult {
	const result = measureDelay(plan, taps, 3, 0.08, 0.8);
	if (result.delay === null) return result;
	return { ...result, delay: result.delay + (micLatency && micLatency > 0 ? micLatency : 0.03) };
}

/** Everything needed to move a device's frame times onto the song. */
export interface MicTimeline {
	/** Server clock minus device clock, seconds. */
	clockOffset: number;
	/** Server time at which the song's 0 s left the stage. */
	songStart: number;
	/** Measured stage-to-mic delay, seconds. */
	delay: number;
}

export function songTime(deviceTime: number, line: MicTimeline): number {
	return deviceTime + line.clockOffset - line.songStart - line.delay;
}
