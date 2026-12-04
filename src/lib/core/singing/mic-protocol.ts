/**
 * Messages for singing mics, for the room protocol (protocol.ts and hub.ts own the wiring).
 *
 * A mic device (a phone, or the laptop for its wired mics) works out pitch itself and sends only
 * numbers: a pitch every 10 ms as whole cents, about 100 small integers a second per singer. No
 * sound is ever sent (Trevor, 2026-12-03). Times are room-server milliseconds, the clock of
 * `RoomState.playback` and of each state message's `serverTime`.
 *
 * Delay check: the host asks for one; the room plans beeps (`planBeeps`), the stage plays them and
 * the mic device listens (`findBeeps`); the device reports when it heard them, and the room stores
 * `measureDelay`'s answer as the mic's delay (`setMicDelay`).
 *
 * Pure TypeScript.
 */
import { delayFromTaps, measureDelay, type BeepPlan, type DelayResult } from './mic-sync.ts';
import type { LivePitchFrame } from './live-pitch.ts';
import type { SungFrame } from './scoring.ts';
import { playedSecondsAt } from '../playback/key-tempo.ts';
import { songTimeAt, type PlayPlan } from '../playback/trim.ts';

/** Most frames in one message: one second of singing. Devices send every 100 ms or so. */
export const MAX_FRAMES_PER_MESSAGE = 100;

/** Mic device to room: a batch of pitch readings. */
export interface PitchFramesMessage {
	type: 'pitchFrames';
	micId: string;
	/** Server time (ms) of the first frame's centre. */
	t0: number;
	/** Milliseconds between frames. */
	hop: number;
	/** Pitch of each frame as MIDI x 100 (6900 is A4), or 0 when nothing was sung. */
	cents: number[];
}

/** Room to stage and mic device: play (stage) or listen for (device) these beeps. */
export interface DelayCheckMessage {
	type: 'delayCheck';
	micId: string;
	/** Beep start times in server seconds, tone and length. */
	plan: BeepPlan;
}

/** Mic device to room: when it heard each beep, in server seconds. */
export interface DelayHeardMessage {
	type: 'delayHeard';
	micId: string;
	heard: number[];
	/** True when the singer tapped along instead (too loud to hear the beeps). */
	taps?: boolean;
	/** For taps: the browser's reported mic input delay in seconds, when it gives one. */
	micLatency?: number;
}

export type MicMessage = PitchFramesMessage | DelayCheckMessage | DelayHeardMessage;

const isId = (v: unknown) => typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v);
const isNum = (v: unknown) => typeof v === 'number' && Number.isFinite(v);

/** Checks a pitchFrames or delayHeard message from a device; anything malformed gives null. */
export function parseMicMessage(data: unknown): PitchFramesMessage | DelayHeardMessage | null {
	if (typeof data !== 'object' || data === null) return null;
	const m = data as Record<string, unknown>;
	if (!isId(m.micId)) return null;
	if (m.type === 'pitchFrames') {
		if (!isNum(m.t0) || !isNum(m.hop) || (m.hop as number) < 5 || (m.hop as number) > 100) return null;
		if (!Array.isArray(m.cents) || m.cents.length === 0 || m.cents.length > MAX_FRAMES_PER_MESSAGE) return null;
		if (!m.cents.every((c) => Number.isInteger(c) && c >= 0 && c < 12800)) return null;
		return { type: 'pitchFrames', micId: m.micId as string, t0: m.t0 as number, hop: m.hop as number, cents: m.cents as number[] };
	}
	if (m.type === 'delayHeard') {
		if (!Array.isArray(m.heard) || m.heard.length > 16 || !m.heard.every(isNum)) return null;
		const out: DelayHeardMessage = { type: 'delayHeard', micId: m.micId as string, heard: m.heard as number[] };
		if (m.taps === true) out.taps = true;
		if (isNum(m.micLatency) && (m.micLatency as number) >= 0 && (m.micLatency as number) < 0.5) out.micLatency = m.micLatency as number;
		return out;
	}
	return null;
}

/**
 * Device side: turn detector frames into messages. `deviceToServerMs` maps the detector's clock
 * (seconds) to server milliseconds, from the device's clock offset.
 */
export function framesToMessage(
	micId: string,
	frames: readonly LivePitchFrame[],
	deviceToServerMs: (deviceSeconds: number) => number,
	minClarity = 0.5
): PitchFramesMessage | null {
	if (frames.length === 0) return null;
	const first = frames[0];
	const hop = frames.length > 1 ? ((frames[frames.length - 1].time - first.time) / (frames.length - 1)) * 1000 : 10;
	return {
		type: 'pitchFrames',
		micId,
		t0: Math.round(deviceToServerMs(first.time) * 10) / 10,
		hop: Math.round(hop * 100) / 100,
		cents: frames
			.slice(0, MAX_FRAMES_PER_MESSAGE)
			.map((f) => (f.midi === null || f.clarity < minClarity ? 0 : Math.max(1, Math.min(12799, Math.round(f.midi * 100)))))
	};
}

/** What the room knows about playback (RoomState.playback): server milliseconds. */
export interface PlaybackClock {
	startedAt: number;
	pausedAt: number | null;
	/** Song seconds per real second (key-tempo.ts); absent means 1. */
	rate?: number;
	/** Skipped intros and breaks (trim.ts): frames are placed in original song time. */
	plan?: PlayPlan;
}

/**
 * Room side: a message's frames on the song's timeline, ready for ScoreSession.push.
 * Frames sent while paused or before the song started are dropped.
 */
export function songFrames(message: PitchFramesMessage, playback: PlaybackClock, delaySeconds: number): SungFrame[] {
	const out: SungFrame[] = [];
	message.cents.forEach((c, i) => {
		const server = message.t0 + i * message.hop;
		if (playback.pausedAt !== null && server >= playback.pausedAt) return;
		// The mic heard this `delaySeconds` of real time after it was sung; at a tempo change the
		// song clock runs at `rate`, so step back in real time first (key-tempo.ts).
		const played = playedSecondsAt({ ...playback, pausedAt: null }, server - delaySeconds * 1000);
		if (played < 0) return;
		const t = playback.plan ? songTimeAt(playback.plan, played) : played;
		out.push({ t, midi: c === 0 ? null : c / 100 });
	});
	return out;
}

/** Room side: the delay to store for a mic, from its report against the beeps it was sent. */
export function delayFromReport(plan: BeepPlan, report: DelayHeardMessage): DelayResult {
	return report.taps ? delayFromTaps(plan, report.heard, report.micLatency) : measureDelay(plan, report.heard);
}
