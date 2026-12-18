/**
 * Scoring during a song, in the room: one ScoreSession per singer on each mic, fed by the
 * mics' pitchFrames, with a few short updates a second for the stage and the singers' phones,
 * and a saved result when the song ends. Also keeps the beeps planned for each delay check.
 *
 * The room holds one LiveScoring and passes it to the hub (hub.ts). It knows nothing of
 * sockets or files: the server hands it each song's melody (melody.json from the GPU worker). Pure TypeScript.
 */
import type { Melody, MelodyNote } from './melody.ts';
import { delayFromReport, songFrames, type DelayCheckMessage, type DelayHeardMessage, type PitchFramesMessage } from './mic-protocol.ts';
import { planBeeps, type BeepPlan, type DelayResult } from './mic-sync.ts';
import type { QueueEntry, RoomState } from '../room/queue.ts';
import { phrases } from './lane.ts';
import { ScoreSession, STRICTNESS, type Strictness, type SungFrame } from './scoring.ts';

/**
 * The room's pitch and scoring settings (Admin, Pitch and scoring card). Every step that works on
 * sound can be turned off (Trevor, 2026-12-03: "all our processing of audio should be able to be
 * configured or enabled and disabled").
 */
export interface ScoringSettings {
	/** Find each song's tune from its vocal stem. The notes lane and scoring both need it. */
	tune: boolean;
	/** Score singing, and show a score on the TV after each song. */
	enabled: boolean;
	/** Let guests use their phones as scoring mics (pitch is found on the phone). */
	phoneMics: boolean;
	strictness: Strictness;
	/** Count singing an octave off, so anyone can sing any song. */
	octaveFree: boolean;
	/** The parts of the score beside pitch (scoring.ts ScoreParts). */
	timing: boolean;
	steadiness: boolean;
	bonus: boolean;
}

export const DEFAULT_SCORING_SETTINGS: ScoringSettings = {
	tune: true,
	enabled: true,
	phoneMics: true,
	strictness: 'normal',
	octaveFree: true,
	timing: true,
	steadiness: true,
	bonus: true
};

/** The on and off settings, for checking messages. */
export const SCORING_SWITCHES = ['tune', 'enabled', 'phoneMics', 'octaveFree', 'timing', 'steadiness', 'bonus'] as const;

/** Whether singing is scored at all: it needs the song's tune as well as scoring on. */
export function scoringOn(settings: ScoringSettings): boolean {
	return settings.tune && settings.enabled;
}

export const STRICTNESS_NAMES = Object.keys(STRICTNESS) as Strictness[];

/** One singer's running numbers, sent a few times a second while they sing. */
export interface LiveScore {
	micId: string;
	singer: string;
	/** Score so far over finished notes, 0 to 100. */
	total: number;
	/** Share of finished note time in tune, 0 to 1. */
	pitch: number;
	/** Mean seconds early (negative) or late of in-tune note starts, null before any. */
	onset: number | null;
	streak: number;
	/** New readings since the last update, flat: song seconds, MIDI x 100 (0 silent), 1 in tune, 0 off, -1 between notes. */
	frames: number[];
	/** Notes whose in-tune share changed since the last update: [note index, share]. */
	notes: [number, number][];
}

export interface ScoreMessage {
	type: 'score';
	entryId: string;
	scores: LiveScore[];
}

/** One singer's final numbers for a song, kept in the room for the score card. */
export interface SingerScore {
	singer: string;
	micId: string;
	total: number;
	pitch: number;
	timing: number;
	steadiness: number;
	bonus: number;
	/** Mean seconds early (negative) or late, null when no note was sung in tune. */
	onset: number | null;
	vibratoSeconds: number;
	longNotes: number;
	longNotesHeld: number;
	notesInTune: number;
	noteCount: number;
	/** Share sung in tune for each line of the song, in order, for the bars on the score card. */
	lines: number[];
}

export interface SongScore {
	entryId: string;
	title: string;
	artist: string;
	/** Server time (ms) the song ended. */
	at: number;
	singers: SingerScore[];
}

/** Scores kept for the night, newest first. */
export const MAX_SCORES = 50;

/** How a singer's timing went, from the mean onset in seconds. Our own thresholds. The screen words it. */
export type Timing = 'none' | 'early' | 'late' | 'on-beat';
export function timing(onset: number | null): Timing {
	if (onset === null) return 'none';
	if (onset < -0.06) return 'early';
	if (onset > 0.06) return 'late';
	return 'on-beat';
}

/** The best score tonight on any song, and a singer's best earlier tonight on one song. */
export function bestTonight(scores: readonly SongScore[]): number {
	return scores.reduce((best, s) => Math.max(best, ...s.singers.map((x) => x.total)), 0);
}

export function earlierBest(scores: readonly SongScore[], current: SongScore, singer: string, title: string): number | null {
	let best: number | null = null;
	for (const s of scores) {
		if (s === current || s.entryId === current.entryId || s.title !== title) continue;
		for (const x of s.singers) if (x.singer === singer) best = Math.max(best ?? 0, x.total);
	}
	return best;
}

interface Track {
	micId: string;
	singer: string;
	/** The notes this singer is scored on: the song's, or their own track where two sing at once. */
	melody: Melody;
	session: ScoreSession;
	/** In-tune frames per note, for the lane colours. */
	hits: Map<number, number>;
	frames: number[];
	changed: Set<number>;
	voiced: number;
	lastT: number;
}

interface Song {
	entryId: string;
	melody: Melody;
	hop: number;
}

/** How long a planned delay check waits for its report, in ms. */
const CHECK_TIMEOUT = 15_000;

/**
 * What one singer sang in a finished song, for learning their voice (suggest/singer-profile.ts
 * `addPerformance`). Kept until the room takes it.
 */
export interface SungPerformance {
	singer: string;
	melody: Melody;
	frames: SungFrame[];
	keyShift: number;
	strictness: Strictness;
	hop: number;
	upTo: number;
	/** In a duet or group, the stretches of the song this singer sang (parts.ts); all of it when missing. */
	ranges?: readonly (readonly [number, number])[];
	at: number;
}

/** The same notes, as the room asks for each singer's notes again on every change. */
function sameNotes(a: Melody, b: Melody): boolean {
	return a === b || (a.notes.length === b.notes.length && a.notes.every((n, i) => n.start === b.notes[i].start && n.end === b.notes[i].end && n.midi === b.notes[i].midi));
}

/** A note's number among the song's notes: the same note, or one cut short to make room for another. */
function songIndex(melody: Melody, note: MelodyNote): number {
	const same = melody.notes.indexOf(note);
	return same >= 0 ? same : melody.notes.findIndex((n) => n.start === note.start && n.midi === note.midi);
}

export class LiveScoring {
	private song: Song | null = null;
	private finished: SungPerformance[] = [];
	private tracks = new Map<string, Track>();
	private checks = new Map<string, { plan: BeepPlan; until: number }>();
	/** The stretches each singer is scored on, by name (song parts, parts.ts); undefined scores the whole song. */
	private ranges: (singer: string) => readonly [number, number][] | undefined = () => undefined;
	/** Each singer's own notes, where two sing at once (two-voices.ts); undefined scores the song's notes. */
	private melodies: (singer: string) => Melody | undefined = () => undefined;

	/** The song now on stage and its melody (null when it has none yet: nothing is scored). */
	setSong(entryId: string | null, melody: Melody | null): void {
		if (this.song?.entryId === entryId && this.song.melody === melody) return;
		this.tracks.clear();
		this.song = entryId && melody ? { entryId, melody, hop: 0.01 } : null;
	}

	/**
	 * Which stretches of the song each singer sings, for duets and groups: each singer is scored
	 * only on their own lines. Applies to singers already being scored too.
	 */
	setRanges(ranges: (singer: string) => readonly [number, number][] | undefined): void {
		this.ranges = ranges;
		for (const track of this.tracks.values()) track.session.setRanges(ranges(track.singer));
	}

	/**
	 * Each singer's own notes, where two singers sing different words at once (approved mockup "Two
	 * singers at once", 2026-12-06): the singer is scored on their own track. A singer already being
	 * scored on other notes starts again on theirs.
	 */
	setMelodies(melodies: (singer: string) => Melody | undefined): void {
		this.melodies = melodies;
		const song = this.song;
		if (!song) return;
		for (const [key, track] of this.tracks) if (!sameNotes(melodies(track.singer) ?? song.melody, track.melody)) this.tracks.delete(key);
	}

	/** The entry currently being scored, if any. */
	get entryId(): string | null {
		return this.song?.entryId ?? null;
	}

	/** Takes one pitchFrames message. The hub has already checked the sender owns the mic. */
	frames(state: RoomState, message: PitchFramesMessage): void {
		const song = this.song;
		const settings = state.scoring;
		if (!song || !scoringOn(settings) || state.nowPlaying?.id !== song.entryId || !state.playback) return;
		const mic = state.mics.find((m) => m.id === message.micId);
		if (!mic?.singer) return;
		const key = `${mic.id}\u0000${mic.singer}`;
		// Frames come `hop` real seconds apart, which is `hop * rate` seconds of song.
		const hop = (message.hop / 1000) * (state.playback.rate ?? 1);
		let track = this.tracks.get(key);
		if (!track) {
			const melody = this.melodies(mic.singer) ?? song.melody;
			track = {
				micId: mic.id,
				singer: mic.singer,
				melody,
				session: new ScoreSession(melody, {
					strictness: settings.strictness,
					octaveFree: settings.octaveFree,
					keyShift: state.mix.key,
					hop,
					parts: { timing: settings.timing, steadiness: settings.steadiness, bonus: settings.bonus },
					ranges: this.ranges(mic.singer)
				}),
				hits: new Map(),
				frames: [],
				changed: new Set(),
				voiced: 0,
				lastT: 0
			};
			this.tracks.set(key, track);
		}
		if (track.session.options.hop !== hop) track.session.setHop(hop);
		// A key change mid-song: the session judges against the key it started in, so sung pitch is
		// moved back by the difference (key-tempo.ts; the notes lane shifts by mix.key).
		const moved = state.mix.key - track.session.options.keyShift;
		let sung = songFrames(message, state.playback, mic.delay ?? 0);
		if (moved) sung = sung.map((f) => (f.midi === null ? f : { ...f, midi: f.midi - moved }));
		const judged = track.session.push(sung);
		for (const j of judged) {
			track.frames.push(Math.round(j.t * 100) / 100, j.midi === null ? 0 : Math.round(j.midi * 100), j.hit === null ? -1 : j.hit ? 1 : 0);
			if (j.midi !== null) track.voiced++;
			if (j.note !== null && j.hit) {
				track.hits.set(j.note, (track.hits.get(j.note) ?? 0) + 1);
				track.changed.add(j.note);
			}
			track.lastT = Math.max(track.lastT, j.t);
		}
	}

	/** The update to send everyone now, or null when nobody sang since the last one. */
	flush(): ScoreMessage | null {
		const song = this.song;
		if (!song) return null;
		const scores: LiveScore[] = [];
		for (const track of this.tracks.values()) {
			if (track.frames.length === 0 && track.changed.size === 0) continue;
			const r = track.session.result(track.lastT);
			// Note shares go to the lanes by the song's note numbers; notes of a singer's own track that
			// the song's notes lack (the second track) have none.
			const notes: [number, number][] = [...track.changed].flatMap((i): [number, number][] => {
				const n = track.melody.notes[i];
				const index = track.melody === song.melody ? i : songIndex(song.melody, n);
				if (index < 0) return [];
				const frames = Math.max(1, Math.round((n.end - n.start) / track.session.options.hop));
				return [[index, Math.min(1, Math.round(((track.hits.get(i) ?? 0) / frames) * 100) / 100)]];
			});
			scores.push({
				micId: track.micId,
				singer: track.singer,
				total: r.total,
				pitch: r.pitch,
				onset: meanOnset(r.notes),
				streak: track.session.streak(track.lastT),
				frames: track.frames,
				notes
			});
			track.frames = [];
			track.changed.clear();
		}
		return scores.length ? { type: 'score', entryId: song.entryId, scores } : null;
	}

	/**
	 * The final score for the song on stage, when it ends. Only notes finished by `upTo` (song
	 * seconds, when the host ends a song early) count. Singers who barely sang (under a second of
	 * voice) are left out. Clears the song's sessions.
	 */
	finish(entry: QueueEntry, now: number, upTo = Infinity): SongScore | null {
		const song = this.song;
		if (!song || song.entryId !== entry.id) return null;
		const lines = phrases(song.melody).filter((p) => p.end <= upTo);
		const singers: SingerScore[] = [];
		for (const track of this.tracks.values()) {
			if (track.voiced * track.session.options.hop < 1) continue;
			const r = track.session.result(upTo);
			if (r.notes.length === 0) continue;
			const { keyShift, strictness, hop, ranges } = track.session.options;
			this.finished.push({
				singer: track.singer,
				melody: track.melody,
				frames: track.session.sungFrames(),
				keyShift,
				strictness,
				hop,
				upTo,
				...(ranges ? { ranges } : {}),
				at: now
			});
			singers.push({
				singer: track.singer,
				micId: track.micId,
				total: r.total,
				pitch: r.pitch,
				timing: r.timing,
				steadiness: r.steadiness,
				bonus: r.bonus,
				onset: meanOnset(r.notes),
				vibratoSeconds: Math.round(r.vibratoSeconds * 10) / 10,
				longNotes: r.longNotes,
				longNotesHeld: r.longNotesHeld,
				notesInTune: r.notesInTune,
				noteCount: r.notes.length,
				lines: lines.map((p) => Math.round(track.session.shareBetween(p.start, p.end + 0.001) * 100) / 100)
			});
		}
		this.tracks.clear();
		this.song = null;
		if (!singers.length) return null;
		singers.sort((a, b) => b.total - a.total);
		return { entryId: entry.id, title: entry.song.title, artist: entry.song.artist, at: now, singers };
	}

	/** The performances of songs finished since the last call, oldest first. */
	takePerformances(): SungPerformance[] {
		const out = this.finished;
		this.finished = [];
		return out;
	}

	/** Plans a delay check for a mic: beeps a moment from now, which the stage plays. */
	planCheck(micId: string, now: number): DelayCheckMessage {
		const plan = planBeeps(now / 1000);
		this.checks.set(micId, { plan, until: now + CHECK_TIMEOUT });
		return { type: 'delayCheck', micId, plan };
	}

	/** The delay from a mic's report against the beeps planned for it, or null when none were. */
	heard(report: DelayHeardMessage, now: number): DelayResult | null {
		const check = this.checks.get(report.micId);
		if (!check || now > check.until) return null;
		this.checks.delete(report.micId);
		return delayFromReport(check.plan, report);
	}
}

function meanOnset(notes: readonly { onset: number | null }[]): number | null {
	const on = notes.filter((n) => n.onset !== null).map((n) => n.onset as number);
	return on.length ? Math.round((on.reduce((a, b) => a + b, 0) / on.length) * 1000) / 1000 : null;
}

/** The score a finished queue entry got (its best singer's, the one the score card shows big), if scored. */
export function finalScore(scores: readonly SongScore[], entryId: string): number | undefined {
	return scores.find((s) => s.entryId === entryId)?.singers[0]?.total;
}
