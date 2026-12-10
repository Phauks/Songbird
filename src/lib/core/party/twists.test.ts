import { describe, expect, it } from 'vitest';
import { handleSocketText } from '../room/hub.ts';
import { advance, emptyRoom, type QueueEntry, type RoomState } from '../room/queue.ts';
import { applyMessage } from '../room/room.ts';
import { DEMO_SONGS } from '../songs/songs.ts';
import type { SongMap } from '../playback/trim.ts';
import { DEFAULT_PARTY, parsePartySettings, TWISTS } from './settings.ts';
import { recordSong, type SongTally } from './tally.ts';
import { awards } from './standings.ts';
import { crownNews, crownOf } from './king.ts';
import { spin } from './roulette.ts';
import { FASTER_RATE, TWIST_BONUS } from './twist-mix.ts';
import { playedMix } from './locks.ts';
import { askTwist, drawTwist, dropTwist, lyricsHidden, possibleTwists, vanishSpan, withoutTwist, withTwist } from './twists.ts';

/** The extras that used to start on: leaderboard, crowd vote and awards. */
const ALL_ON = { ...DEFAULT_PARTY, leaderboard: true, vote: true, awards: true };

const ctx = { now: 1000, newId: () => 'x' };
const entry = (id: string, singer: string, extra: Partial<QueueEntry> = {}): QueueEntry => ({ id, song: DEMO_SONGS[0], singer, round: 0, addedAt: 0, ...extra });
const line = (from: number, text: string) => ({ from, to: from + 5, text });
/** Verse, chorus, verse, chorus: the second chorus is the first repeat. */
const MAP: SongMap = {
	duration: 60,
	beats: [],
	downbeats: [],
	lines: [line(0, 'a verse'), line(5, 'one more'), line(10, 'sing it loud'), line(15, 'all night long'), line(20, 'b verse'), line(25, 'two more'), line(30, 'sing it loud'), line(35, 'all night long')]
};

function room(party: Partial<RoomState['party']> = {}): RoomState {
	return { ...emptyRoom('ABCD'), party: { ...ALL_ON, leaderboard: false, twists: true, ...party } };
}

describe('twists', () => {
	it('takes the list of twists the host allows, and nothing else', () => {
		expect(parsePartySettings({ twistKinds: ['keyUp', 'vanish'] })).toEqual({ twistKinds: ['keyUp', 'vanish'] });
		expect(parsePartySettings({ twistKinds: ['keyUp', 'keyUp'] })).toBeNull();
		expect(parsePartySettings({ twistKinds: ['moonwalk'] })).toBeNull();
		expect(parsePartySettings({ twistOften: 'choice', twistBonus: true })).toEqual({ twistOften: 'choice', twistBonus: true });
	});

	it('finds the chorus Lyrics vanish hides, and when lyrics are hidden', () => {
		expect(vanishSpan(MAP.lines)).toEqual({ from: 30, to: 40 });
		expect(vanishSpan(MAP.lines.slice(0, 4))).toBeNull();
		const span = vanishSpan(MAP.lines);
		expect(lyricsHidden({ twist: { kind: 'vanish', at: 0 } }, 32, span)).toBe(true);
		expect(lyricsHidden({ twist: { kind: 'vanish', at: 0 } }, 12, span)).toBe(false);
		expect(lyricsHidden({ twist: { kind: 'notesOnly', at: 0 } }, 12, null)).toBe(true);
		expect(lyricsHidden(null, 32, span)).toBe(false);
	});

	it('only come up when they would change the song', () => {
		expect(possibleTwists(room(), entry('a', 'Ana'), MAP)).toEqual([...TWISTS]);
		expect(possibleTwists(room(), entry('a', 'Ana'), null)).not.toContain('vanish');
		// The fairness lock already keeps the guide vocals out. The speed twists stay: Games holds no tempo.
		expect(possibleTwists(room({ leaderboard: true }), entry('a', 'Ana'), MAP)).toEqual(TWISTS.filter((kind) => kind !== 'noGuide'));
		// The key limit (12 semitones) leaves Key up out when the song is already at the top.
		expect(possibleTwists(room(), entry('a', 'Ana', { key: 11 }), MAP)).not.toContain('keyUp');
		expect(possibleTwists(room({ twistKinds: ['ballad'] }), entry('a', 'Ana'), MAP)).toEqual(['ballad']);
	});

	it('put Key up on the song and take it off again', () => {
		const up = withTwist(entry('a', 'Ana', { key: -1 }), 'keyUp', 5);
		expect(up).toMatchObject({ key: 1, twist: { kind: 'keyUp', keyFrom: -1 } });
		expect(withoutTwist(up)).toEqual(entry('a', 'Ana', { key: -1 }));
		expect(withoutTwist(withTwist(entry('a', 'Ana'), 'keyUp', 5)).key).toBeUndefined();
	});

	it('change the tempo and vocals while their song plays, then put them back', () => {
		const state = { ...room(), queue: [withTwist(entry('a', 'Ana'), 'faster', 0), withTwist(entry('b', 'Ben'), 'noGuide', 0), entry('c', 'Cy')] };
		const one = advance(state, 0);
		expect(one.mix.tempo).toBe(FASTER_RATE);
		expect(one.playback?.rate).toBe(FASTER_RATE);
		const two = advance(one, 0);
		expect(two.mix).toMatchObject({ tempo: 1, vocals: 0 });
		const three = advance(two, 0);
		expect(three.mix.vocals).toBe(state.mix.vocals);
	});

	it('come up sometimes, every song or by the singer asking, never on battles', () => {
		const state = { ...room({ twistOften: 'every' }), queue: [entry('a', 'Ana')] };
		expect(drawTwist(state, MAP, () => 0, 9).queue[0].twist).toMatchObject({ kind: 'keyUp', at: 9 });
		expect(drawTwist({ ...state, party: { ...state.party, twistOften: 'sometimes' } }, MAP, () => 0.5, 9).queue[0].twist).toBeUndefined();
		expect(drawTwist({ ...state, party: { ...state.party, twists: false } }, MAP, () => 0, 9).queue[0].twist).toBeUndefined();
		const battle = { ...state, queue: [entry('a', 'Ana', { battle: { id: 'b', singers: ['Ana', 'Ben'], format: 'side', judge: 'score', rounds: 1, round: 0, turn: 0 } })] };
		expect(drawTwist(battle, MAP, () => 0, 9).queue[0].twist).toBeUndefined();
		// Games run together (Trevor, 2026-12-10): with Battle on too, a song that is not a battle still gets its twist.
		const withBattle = { ...state, party: { ...state.party, battle: true } };
		expect(drawTwist(withBattle, MAP, () => 0, 9).queue[0].twist).toMatchObject({ kind: 'keyUp', at: 9 });
		expect(drawTwist({ ...battle, party: withBattle.party }, MAP, () => 0, 9).queue[0].twist).toBeUndefined();
		const choice = { ...room({ twistOften: 'choice' }), queue: [entry('a', 'Ana')] };
		expect(drawTwist(choice, MAP, () => 0, 9).queue[0].twist).toBeUndefined();
		const asked = askTwist(choice, 'ana', MAP, () => 0.99, 9) as RoomState;
		expect(asked.queue[0].twist?.kind).toBe('ballad');
		expect(askTwist(choice, 'Ben', MAP, () => 0, 9)).toBe('not-in-queue');
	});

	it('let the singer use a pass to drop one, putting the mix back if the song is counting in', () => {
		const twisted = withTwist(entry('a', 'Ana'), 'faster', 0);
		const queued = { ...room(), queue: [twisted] };
		const dropped = dropTwist(queued, 'Ana', 0) as RoomState;
		expect(dropped.queue[0].twist).toBeUndefined();
		expect(dropTwist(dropped, 'Ana', 0)).toBe('cannot-pass');
		expect(dropTwist({ ...queued, party: { ...queued.party, passes: 0 } }, 'Ana', 0)).toBe('no-passes');
		const onStage = advance(queued, 0, 8000);
		const back = dropTwist(onStage, 'Ana', 1000) as RoomState;
		expect(back.mix.tempo).toBe(1);
		expect(back.nowPlaying?.twist).toBeUndefined();
		expect(back.playback?.rate ?? 1).toBe(1);
	});

	it('come through the room: Next draws one, phones ask and drop', () => {
		const state = { ...room({ twistOften: 'every', twistKinds: ['notesOnly'] }), queue: [entry('a', 'Ana')] };
		const result = handleSocketText(state, JSON.stringify({ type: 'next' }), { role: 'admin' }, { now: 1000, newId: () => 'n', listeners: 0 });
		expect(result.state!.nowPlaying?.twist?.kind).toBe('notesOnly');
		const choice = { ...room({ twistOften: 'choice' }), queue: [entry('a', 'Ana')] };
		expect(applyMessage(choice, { type: 'askTwist' }, 'guest', { ...ctx, sender: 'Ana', random: () => 0 }).kind).toBe('state');
		expect(applyMessage(state, { type: 'askTwist' }, 'guest', { ...ctx, sender: 'Ana' })).toEqual({ kind: 'error', reason: 'not-allowed' });
		expect(applyMessage(room({ twists: false }), { type: 'dropTwist' }, 'guest', { ...ctx, sender: 'Ana' })).toEqual({ kind: 'error', reason: 'twists-off' });
	});

	it('can be what the Roulette spins', () => {
		const state = { ...room({ roulette: true, spinWhat: 'twist', twistKinds: ['keyUp', 'notesOnly'] }), queue: [entry('a', 'Ana')] };
		const spun = spin(state, { songs: [], present: [], random: () => 0.99 }, ctx) as RoomState;
		expect(spun.queue[0]).toMatchObject({ twist: { kind: 'notesOnly' }, roulette: { what: 'twist', landed: 'notesOnly', wheel: ['notesOnly', 'keyUp'] } });
		expect(spin({ ...state, queue: [] }, { songs: [], present: [], random: () => 0 }, ctx)).toBe('nothing-queued');
	});

	it('are recorded with the song, add the bonus when on, and make someone Bravest', () => {
		const sung = withTwist(entry('a', 'Ana'), 'vanish', 0);
		const score = { entryId: 'a', at: 0, singers: [{ singer: 'Ana', total: 80, pitch: 0.8, steadiness: 0, timing: 0, vibratoSeconds: 0 }] } as never;
		const plain = recordSong([], { ...ALL_ON }, sung, score, { cheers: 0 }, 0);
		expect(plain[0]).toMatchObject({ twist: 'vanish', singers: [{ score: 80, fair: 80 }] });
		const bonus = recordSong([], { ...ALL_ON, twistBonus: true }, sung, score, { cheers: 0 }, 0);
		expect(bonus[0].singers[0].fair).toBe(80 + TWIST_BONUS);
		const ben = recordSong(plain, { ...ALL_ON }, withTwist(entry('b', 'Ben'), 'keyUp', 0), null, { cheers: 0 }, 1);
		expect(awards(ben).find((a) => a.kind === 'bravest')?.name).toBe('Ana');
		const benAgain = recordSong(ben, { ...ALL_ON }, withTwist(entry('c', 'Ben'), 'keyUp', 0), null, { cheers: 0 }, 2);
		expect(awards(benAgain).find((a) => a.kind === 'bravest')?.name).toBe('Ben');
	});
});

describe('king of the stage', () => {
	const song = (id: string, name: string, fair: number | null, score = fair): SongTally => ({
		entryId: id,
		songId: 's',
		title: `T${id}`,
		artist: 'A',
		at: 0,
		round: 0,
		singers: [{ name, score, fair }],
		cheers: 0,
		votes: {},
		voteStyle: 'stars',
		voteUntil: 0
	});
	const party = { score: 'fair' as const };

	it('crowns the first scored singer, and passes the crown only to a higher score', () => {
		expect(crownOf([], party)).toBeNull();
		const tally = [song('4', 'Cy', 85), song('3', 'Ben', 90), song('2', 'Ana', 90), song('1', 'Ana', 80)];
		// Newest first: Ana 80, Ana 90, Ben 90 (a tie keeps it), Cy 85.
		expect(crownOf(tally, party)).toMatchObject({ name: 'Ana', value: 90, held: 2, song: { title: 'T2' } });
		expect(crownOf([song('5', 'Dee', 95), ...tally], party)).toMatchObject({ name: 'Dee', held: 0 });
		expect(crownOf([song('5', 'Dee', 70, 99), ...tally], { score: 'plain' })?.name).toBe('Dee');
	});

	it('says what the last song did to the crown', () => {
		const one = [song('1', 'Ana', 80)];
		expect(crownNews(one, party)).toEqual({ kind: 'first' });
		expect(crownNews([song('2', 'Ben', 85), ...one], party)).toEqual({ kind: 'taken', from: 'Ana' });
		expect(crownNews([song('2', 'Ana', 70), ...one], party)).toEqual({ kind: 'kept' });
		expect(crownNews([song('2', 'Ben', 70), ...one], party)).toBeNull();
	});

	it('takes the fairness lock, like other contests', () => {
		const state = { ...emptyRoom('ABCD'), party: { ...ALL_ON, leaderboard: false, king: true } };
		const out = applyMessage(state, { type: 'mix', mix: { tempo: 1.1, vocals: 50 } }, 'admin', ctx);
		// The host's own mix is kept; the lock decides what plays of the lead vocals (locks.ts).
		expect(out.kind === 'state' && out.state.mix).toMatchObject({ tempo: 1.1, vocals: 50 });
		expect(out.kind === 'state' && playedMix(out.state)).toMatchObject({ tempo: 1.1, vocals: 0 });
	});
});
