/**
 * The stage's side of a delay check: plays the planned beeps at their server times, so each
 * mic can hear how late the sound reaches it (mic-sync.ts). Scheduled on the audio clock, as the
 * song itself is, so the TV's own output delay is part of what the mics measure.
 */
import type { BeepPlan } from '#lib/core/singing/mic-sync.ts';

let context: AudioContext | null = null;

/** The stage's audio context, made on first use; browsers may need a tap before it plays. */
export function stageAudio(): AudioContext {
	// 48 kHz, the rate Opus decodes at, like the song engine's own context (stem-player.ts), so the
	// stems need no resampling when this context plays songs.
	context ??= new AudioContext({ latencyHint: 'interactive', sampleRate: 48000 });
	if (context.state === 'suspended') void context.resume();
	return context;
}

/**
 * Plays the beeps; `serverNow` is the server's clock in ms. Beeps already past are skipped. `audio`
 * is the context the song plays in, so the beeps take the song's way to the speakers.
 */
export function playBeeps(plan: BeepPlan, serverNow: () => number, audio: AudioContext = stageAudio()): void {
	const lag = (serverNow() / 1000) - audio.currentTime;
	for (const at of plan.times) {
		const when = at - lag;
		if (when < audio.currentTime) continue;
		const tone = audio.createOscillator();
		const gain = audio.createGain();
		tone.frequency.value = plan.hz;
		// A 5 ms fade in and out keeps the beep from clicking.
		gain.gain.setValueAtTime(0, when);
		gain.gain.linearRampToValueAtTime(0.6, when + 0.005);
		gain.gain.setValueAtTime(0.6, when + plan.length - 0.005);
		gain.gain.linearRampToValueAtTime(0, when + plan.length);
		tone.connect(gain).connect(audio.destination);
		tone.start(when);
		tone.stop(when + plan.length + 0.01);
	}
}
