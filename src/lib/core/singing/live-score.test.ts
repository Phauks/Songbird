import { describe, expect, it } from 'vitest';
import { handleSocketText } from '../room/hub.ts';
import { bestTonight, earlierBest, finalScore, LiveScoring, scoringOn, timing, type SongScore } from './live-score.ts';
import type { Melody } from './melody.ts';
import type { PitchFramesMessage } from './mic-protocol.ts';
import { emptyRoom, type RoomState } from '../room/queue.ts';
import { DEMO_SONGS } from '../songs/songs.ts';

const melody: Melody = {
	version: 1,
	pitchTag: 'test',
	hopSeconds: 0.01,
	tuningCents: 0,
	notes: [
		{ start: 1, end: 2, midi: 60, long: true },
		{ start: 2, end: 2.5, midi: 62, long: false },
		{ start: 4, end: 5.5, midi: 64, long: true }
	],
	contour: []
};

const entry = { id: 'e1', song: DEMO_SONGS[0], singer: 'Maya', round: 0, addedAt: 0 };

/** A room playing `entry` since server time 10 000 ms, Maya on mic 1 and a phone for Sam. */
function playing(): RoomState {
	const room = emptyRoom('ABCD');
	return {
		...room,
		nowPlaying: entry,
		playback: { startedAt: 10_000, pausedAt: null },
		mics: [
			{ ...room.mics[0], singer: 'Maya', delay: 0.1 },
			{ id: 'phone-sam', label: "Sam's phone", kind: 'phone', singer: 'Sam', deviceId: 'samphone1', delay: null }
		]
	};
}

/** Frames every 10 ms of song time from..to singing each note exactly, as a mic with `delay` hears it. */
function sung(micId: string, from: number, to: number, delay = 0.1): PitchFramesMessage[] {
	const out: PitchFramesMessage[] = [];
	for (let k = Math.round(from * 100); k < Math.round(to * 100); k += 50) {
		const cents: number[] = [];
		for (let i = 0; i < 50; i++) {
			const t = (k + i) / 100;
			const n = melody.notes.find((x) => x.start <= t && t < x.end);
			cents.push(n ? n.midi * 100 : 0);
		}
		out.push({ type: 'pitchFrames', micId, t0: 10_000 + (k / 100 + delay) * 1000, hop: 10, cents });
	}
	return out;
}

describe('LiveScoring', () => {
	it('scores the singer on each mic and sends short updates', () => {
		const scoring = new LiveScoring();
		const room = playing();
		scoring.setSong('e1', melody);
		for (const m of sung('mic1', 0, 3)) scoring.frames(room, m);
		const update = scoring.flush();
		expect(update?.entryId).toBe('e1');
		expect(update?.scores).toHaveLength(1);
		const live = update!.scores[0];
		expect(live).toMatchObject({ micId: 'mic1', singer: 'Maya', streak: 2 });
		expect(live.pitch).toBeGreaterThan(0.95);
		expect(live.frames.length).toBe(300 * 3);
		expect(live.notes.find(([i]) => i === 0)?.[1]).toBeGreaterThan(0.95);
		// Nothing new: no update.
		expect(scoring.flush()).toBeNull();
	});

	it('gives the final score at the end and leaves out a mic that stayed quiet', () => {
		const scoring = new LiveScoring();
		const room = playing();
		scoring.setSong('e1', melody);
		for (const m of sung('mic1', 0, 6)) scoring.frames(room, m);
		const score = scoring.finish(entry, 99);
		expect(score).toMatchObject({ entryId: 'e1', title: entry.song.title, at: 99 });
		expect(score!.singers.map((s) => s.singer)).toEqual(['Maya']);
		expect(score!.singers[0].total).toBeGreaterThan(95);
		expect(score!.singers[0].lines.length).toBeGreaterThan(0);
		expect(scoring.entryId).toBeNull();
	});

	it('keeps what each singer sang for learning their voice, once', () => {
		const scoring = new LiveScoring();
		scoring.setSong('e1', melody);
		for (const m of sung('mic1', 0, 3)) scoring.frames(playing(), m);
		scoring.finish(entry, 42, 3);
		const [performance, ...rest] = scoring.takePerformances();
		expect(rest).toEqual([]);
		expect(performance).toMatchObject({ singer: 'Maya', at: 42, upTo: 3, keyShift: 0, hop: 0.01 });
		expect(performance.frames.length).toBe(300);
		expect(performance.melody).toBe(melody);
		expect(scoring.takePerformances()).toEqual([]);
	});

	it('counts only the notes played when a song ends early', () => {
		const scoring = new LiveScoring();
		scoring.setSong('e1', melody);
		for (const m of sung('mic1', 0, 3)) scoring.frames(playing(), m);
		const score = scoring.finish(entry, 0, 3);
		expect(score!.singers[0].noteCount).toBe(2);
		expect(score!.singers[0].total).toBeGreaterThan(95);
	});

	it('gives a note sung all the way through full marks at any tempo, and a half-sung one half', () => {
		/** Frames every 10 ms of real time while the song plays at `rate`, singing each note exactly up to `upTo` of it. */
		const atRate = (rate: number, upTo: number): PitchFramesMessage[] => {
			const cents: number[] = [];
			for (let real = 0; real * rate < 3; real += 0.01) {
				const t = real * rate;
				const n = melody.notes.find((x) => x.start <= t && t < x.start + (x.end - x.start) * upTo);
				cents.push(n ? n.midi * 100 : 0);
			}
			return [{ type: 'pitchFrames', micId: 'mic1', t0: 10_000 + 100, hop: 10, cents }];
		};
		for (const rate of [0.5, 1.5]) {
			const room = { ...playing(), playback: { startedAt: 10_000, pausedAt: null, rate } };
			const whole = new LiveScoring();
			whole.setSong('e1', melody);
			for (const m of atRate(rate, 1)) whole.frames(room, m);
			expect(whole.flush()!.scores[0].notes.find(([i]) => i === 0)?.[1]).toBeGreaterThan(0.95);
			const half = new LiveScoring();
			half.setSong('e1', melody);
			for (const m of atRate(rate, 0.5)) half.frames(room, m);
			const share = half.flush()!.scores[0].notes.find(([i]) => i === 0)?.[1] ?? 0;
			expect(share).toBeGreaterThan(0.4);
			expect(share).toBeLessThan(0.6);
		}
	});

	it('follows a key change mid-song: the singer is judged in the new key', () => {
		const scoring = new LiveScoring();
		const room = playing();
		scoring.setSong('e1', melody);
		for (const m of sung('mic1', 0, 3)) scoring.frames(room, m);
		scoring.flush();
		const up = { ...room, mix: { ...room.mix, key: 2 } };
		for (const m of sung('mic1', 3.5, 5.5)) scoring.frames(up, { ...m, cents: m.cents.map((c) => (c ? c + 200 : 0)) });
		const note = scoring.flush()!.scores[0].notes.find(([i]) => i === 2);
		expect(note?.[1]).toBeGreaterThan(0.9);
	});
	it('scores a singer on their own track where two sing at once', () => {
		const scoring = new LiveScoring();
		const room = playing();
		scoring.setSong('e1', melody);
		for (const m of sung('mic1', 0, 3)) scoring.frames(room, m);
		// Maya's own track: the second note a fourth lower. Her earlier frames are dropped.
		const own: Melody = { ...melody, notes: [melody.notes[0], { start: 2, end: 2.5, midi: 57, long: false }, melody.notes[2]] };
		scoring.setMelodies((singer) => (singer === 'Maya' ? own : undefined));
		// Asked again with the same notes, nothing starts over.
		scoring.setMelodies((singer) => (singer === 'Maya' ? { ...own, notes: own.notes.map((n) => ({ ...n })) } : undefined));
		for (const m of sung('mic1', 0, 3)) scoring.frames(room, { ...m, cents: m.cents.map((c) => (c === 6200 ? 5700 : c)) });
		const live = scoring.flush()!.scores[0];
		expect(live.pitch).toBeGreaterThan(0.95);
		// The second-track note has no share on the song's notes; the shared first note does.
		expect(live.notes.map(([i]) => i)).toEqual([0]);
		expect(scoring.finish(entry, 0, 3)!.singers[0].total).toBeGreaterThan(95);
		expect(scoring.takePerformances()[0].melody.notes).toEqual(own.notes);
	});

	it('scores nothing when scoring is off, the mic has nobody, or another song plays', () => {
		const scoring = new LiveScoring();
		scoring.setSong('e1', melody);
		const off = { ...playing(), scoring: { ...playing().scoring, enabled: false } };
		for (const m of sung('mic1', 0, 3)) scoring.frames(off, m);
		const nobody = { ...playing(), mics: playing().mics.map((m) => ({ ...m, singer: null })) };
		for (const m of sung('mic1', 0, 3)) scoring.frames(nobody, m);
		const other = { ...playing(), nowPlaying: { ...entry, id: 'e2' } };
		for (const m of sung('mic1', 0, 3)) scoring.frames(other, m);
		expect(scoring.flush()).toBeNull();
	});

	it('scores nothing while finding the tune is off', () => {
		const scoring = new LiveScoring();
		scoring.setSong('e1', melody);
		const noTune = { ...playing(), scoring: { ...playing().scoring, tune: false } };
		expect(scoringOn(noTune.scoring)).toBe(false);
		for (const m of sung('mic1', 0, 3)) scoring.frames(noTune, m);
		expect(scoring.flush()).toBeNull();
	});

	it('plans beeps for a delay check and measures the report', () => {
		const scoring = new LiveScoring();
		const check = scoring.planCheck('phone-sam', 50_000);
		expect(check.plan.times[0]).toBeGreaterThan(50);
		const heard = check.plan.times.map((t) => t + 0.184);
		expect(scoring.heard({ type: 'delayHeard', micId: 'phone-sam', heard }, 52_000)?.delay).toBeCloseTo(0.184, 3);
		// A report only counts once, and not after the check ran out.
		expect(scoring.heard({ type: 'delayHeard', micId: 'phone-sam', heard }, 52_000)).toBeNull();
		const late = scoring.planCheck('phone-sam', 0);
		expect(scoring.heard({ type: 'delayHeard', micId: 'phone-sam', heard: late.plan.times }, 60_000)).toBeNull();
	});

	it('adds a mic latency to a tap-along delay', () => {
		const scoring = new LiveScoring();
		const check = scoring.planCheck('mic1', 0);
		const taps = check.plan.times.map((t) => t + 0.2);
		expect(scoring.heard({ type: 'delayHeard', micId: 'mic1', heard: taps, taps: true }, 1000)?.delay).toBeCloseTo(0.23, 3);
	});
});

describe('score words and bests', () => {
	it('describes timing', () => {
		expect(timing(null)).toBe('none');
		expect(timing(-0.1)).toBe('early');
		expect(timing(0.02)).toBe('on-beat');
		expect(timing(0.1)).toBe('late');
	});

	it('finds the best tonight and a singer’s earlier best on a song', () => {
		const one = (id: string, title: string, singer: string, total: number): SongScore => ({
			entryId: id,
			title,
			artist: 'x',
			at: 0,
			singers: [
				{
					singer,
					micId: 'mic1',
					total,
					pitch: 0,
					timing: 0,
					steadiness: 0,
					bonus: 0,
					onset: null,
					vibratoSeconds: 0,
					longNotes: 0,
					longNotesHeld: 0,
					notesInTune: 0,
					noteCount: 0,
					lines: []
				}
			]
		});
		const now = one('c', 'Neon Harbor', 'Maya', 88);
		const scores = [now, one('b', 'Neon Harbor', 'Maya', 84.9), one('a', 'Other', 'Maya', 91)];
		expect(bestTonight(scores)).toBe(91);
		expect(earlierBest(scores, now, 'Maya', 'Neon Harbor')).toBe(84.9);
		expect(earlierBest(scores, now, 'Jonah', 'Neon Harbor')).toBeNull();
		expect(finalScore(scores, 'b')).toBe(84.9);
		expect(finalScore(scores, 'zz')).toBeUndefined();
	});
});

describe('hub mic messages', () => {
	const ctx = (scoring: LiveScoring, now = 20_000) => ({ now, newId: () => 'id', listeners: 1, scoring });

	it('answers a clock ping with the server time', () => {
		const result = handleSocketText(playing(), JSON.stringify({ type: 'ping', sent: 5 }), { role: 'guest' }, ctx(new LiveScoring()));
		expect(result.reply).toEqual({ type: 'pong', sent: 5, server: 20_000 });
	});

	it('lets a phone speak only for its own mic', () => {
		const scoring = new LiveScoring();
		scoring.setSong('e1', melody);
		const [frames] = sung('phone-sam', 1, 1.5, 0);
		const stranger = handleSocketText(playing(), JSON.stringify(frames), { role: 'guest', deviceId: 'otherphone' }, ctx(scoring));
		expect(stranger.reply?.type).toBe('error');
		const wired = handleSocketText(playing(), JSON.stringify({ ...frames, micId: 'mic1' }), { role: 'guest', deviceId: 'samphone1' }, ctx(scoring));
		expect(wired.reply?.type).toBe('error');
		const own = handleSocketText(playing(), JSON.stringify(frames), { role: 'guest', deviceId: 'samphone1' }, ctx(scoring));
		expect(own.reply).toBeUndefined();
		expect(scoring.flush()?.scores[0].singer).toBe('Sam');
	});

	it('runs a delay check from request to stored delay', () => {
		const scoring = new LiveScoring();
		const peer = { role: 'guest' as const, deviceId: 'samphone1' };
		const asked = handleSocketText(playing(), JSON.stringify({ type: 'checkDelay', micId: 'phone-sam' }), peer, ctx(scoring));
		const check = asked.broadcast[0];
		if (check?.type !== 'delayCheck') throw new Error('expected a delay check');
		const heard = check.plan.times.map((t) => t + 0.15);
		const done = handleSocketText(playing(), JSON.stringify({ type: 'delayHeard', micId: 'phone-sam', heard }), peer, ctx(scoring, 25_000));
		expect(done.state?.mics.find((m) => m.id === 'phone-sam')?.delay).toBeCloseTo(0.15, 3);
		const failed = handleSocketText(
			playing(),
			JSON.stringify({ type: 'checkDelay', micId: 'phone-sam' }),
			peer,
			ctx(scoring, 30_000)
		);
		expect(failed.broadcast[0]?.type).toBe('delayCheck');
		const few = handleSocketText(playing(), JSON.stringify({ type: 'delayHeard', micId: 'phone-sam', heard: [] }), peer, ctx(scoring, 31_000));
		expect(few.reply).toMatchObject({ type: 'error' });
		expect(few.state).toBeUndefined();
	});

	it('scores the song when it ends and keeps the score in the room', () => {
		const scoring = new LiveScoring();
		scoring.setSong('e1', melody);
		const room = playing();
		for (const m of sung('mic1', 0, 6)) scoring.frames(room, m);
		const ended = handleSocketText(room, JSON.stringify({ type: 'next' }), { role: 'admin' }, ctx(scoring, 40_000));
		expect(ended.state?.scores[0]).toMatchObject({ entryId: 'e1', at: 40_000 });
		expect(ended.state?.nowPlaying).toBeNull();
	});
});
