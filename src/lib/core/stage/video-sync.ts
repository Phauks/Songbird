/**
 * Keeping a song's music video with the stems on stage (video mode). The stems are the clock: the
 * video is muted and follows the song time the stage already works out (`songSecondsAt`, which
 * leaves out trimmed parts). Our own rule; the limits below are our own choices, not measured.
 */

/** How far a playing video may drift from the song before it is moved, in seconds. */
export const VIDEO_DRIFT_SECONDS = 0.3;
/** How close a paused video is put to the song time, in seconds. */
export const VIDEO_PAUSED_SECONDS = 0.05;

/** Where the song is: its time in seconds (negative during the countdown), and whether it plays. */
export interface SongClock {
	time: number;
	playing: boolean;
	/** Tempo, 1 is the original speed. */
	rate: number;
}

/** What the video element reports. */
export interface VideoState {
	time: number;
	/** Length in seconds; NaN or 0 while the video is still loading. */
	duration: number;
	/** The video is still moving to the last time it was given. */
	seeking: boolean;
}

/** What the video element should do now: play or pause, at which speed, and a time to move to. */
export interface VideoStep {
	play: boolean;
	rate: number;
	seek?: number;
}

export function videoStep(song: SongClock, video: VideoState): VideoStep {
	const length = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : Infinity;
	const target = Math.min(Math.max(song.time, 0), length);
	const play = song.playing && song.time >= 0 && song.time < length;
	const rate = song.rate > 0 ? song.rate : 1;
	if (video.seeking) return { play, rate };
	const allowed = play ? VIDEO_DRIFT_SECONDS : VIDEO_PAUSED_SECONDS;
	return Math.abs(video.time - target) > allowed ? { play, rate, seek: target } : { play, rate };
}
