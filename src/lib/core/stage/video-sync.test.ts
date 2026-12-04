import { describe, expect, it } from 'vitest';
import { VIDEO_DRIFT_SECONDS, videoStep } from './video-sync.ts';

const at = (time: number, duration = 240, seeking = false) => ({ time, duration, seeking });

describe('videoStep', () => {
	it('plays along without moving while the video is close to the song', () => {
		expect(videoStep({ time: 30, playing: true, rate: 1 }, at(30.2))).toEqual({ play: true, rate: 1 });
	});

	it('moves the video when it drifts too far', () => {
		expect(videoStep({ time: 30, playing: true, rate: 1 }, at(30 + VIDEO_DRIFT_SECONDS + 0.1))).toEqual({ play: true, rate: 1, seek: 30 });
	});

	it('follows a jump over a trimmed part', () => {
		expect(videoStep({ time: 95, playing: true, rate: 1 }, at(60)).seek).toBe(95);
	});

	it('waits on the first frame during the countdown', () => {
		expect(videoStep({ time: -4, playing: true, rate: 1 }, at(0))).toEqual({ play: false, rate: 1 });
		expect(videoStep({ time: -4, playing: true, rate: 1 }, at(12)).seek).toBe(0);
	});

	it('holds a paused video on the exact frame', () => {
		expect(videoStep({ time: 50, playing: false, rate: 1 }, at(50.2))).toEqual({ play: false, rate: 1, seek: 50 });
	});

	it('stays on the last frame when the song runs past the video', () => {
		expect(videoStep({ time: 250, playing: true, rate: 1 }, at(240))).toEqual({ play: false, rate: 1 });
	});

	it('does not move again while a move is still going on', () => {
		expect(videoStep({ time: 95, playing: true, rate: 1 }, at(60, 240, true))).toEqual({ play: true, rate: 1 });
	});

	it('plays at the song tempo, and at normal speed for a bad tempo', () => {
		expect(videoStep({ time: 10, playing: true, rate: 0.9 }, at(10)).rate).toBe(0.9);
		expect(videoStep({ time: 10, playing: true, rate: 0 }, at(10)).rate).toBe(1);
	});

	it('works before the video knows its length', () => {
		expect(videoStep({ time: 10, playing: true, rate: 1 }, at(0, Number.NaN))).toEqual({ play: true, rate: 1, seek: 10 });
	});
});
