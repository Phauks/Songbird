import { describe, expect, it } from 'vitest';
import { handleSocketText } from '../room/hub.ts';
import { emptyRoom, READY_SECONDS, type QueueEntry, type RoomState } from '../room/queue.ts';
import { applyMessage } from '../room/room.ts';
import { emptyLibrary, setFavorite, type Library } from '../songs/library.ts';
import { DEMO_SONGS } from '../songs/songs.ts';
import { DEFAULT_PARTY } from './settings.ts';
import { rouletteSongs } from './roulette-pool.ts';
import { autoSpin, hiddenTitle, MAX_VOLUNTEERS, passable, passesLeft, passSpin, spin, spinPool, volunteer, type PoolSong, type SpinInput } from './roulette.ts';

/** The extras that used to start on: leaderboard, crowd vote and awards. */
const ALL_ON = { ...DEFAULT_PARTY, leaderboard: true, vote: true, awards: true };

let n = 0;
const ctx = { now: 1000, newId: () => `id${++n}` };
const pool = (count = 3): PoolSong[] => DEMO_SONGS.slice(0, count).map((song) => ({ song, from: 'favorites', by: ['Ana'], ready: true }));
/** A random source that always gives `x`. */
const input = (x = 0, songs = pool(), present = ['Ana', 'Ben']): SpinInput => ({ songs, present, random: () => x });
const entry = (id: string, singer: string, song = DEMO_SONGS[4]): QueueEntry => ({ id, song, singer, round: 0, addedAt: 0 });

function room(party: Partial<RoomState['party']> = {}): RoomState {
	const state = emptyRoom('ABCD');
	return { ...state, party: { ...ALL_ON, roulette: true, ...party } };
}

describe('roulette song pool', () => {
	it('takes favorites and songs sung before, ready ones only unless allowed, without repeats', () => {
		let library: Library = emptyLibrary();
		library = setFavorite(library, DEMO_SONGS[0], 'Ana', true, 1);
		library = setFavorite(library, DEMO_SONGS[1], 'Ben', true, 2);
		library = { ...library, nights: [{ id: 'n', startedAt: 0, lastAt: 0, sung: [{ key: DEMO_SONGS[0].id, singers: ['Cy'], at: 0 }] }] };
		const ready = (song: { id: string }) => song.id === DEMO_SONGS[0].id;
		const songs = rouletteSongs(library, ready, { spinFavorites: true, spinSung: true, spinNotReady: false });
		expect(songs.map((s) => s.song.id)).toEqual([DEMO_SONGS[0].id]);
		expect(songs[0]).toMatchObject({ from: 'favorites', by: ['Ana'] });
		expect(rouletteSongs(library, ready, { spinFavorites: true, spinSung: true, spinNotReady: true })).toHaveLength(2);
		expect(rouletteSongs(library, ready, { spinFavorites: false, spinSung: true, spinNotReady: false })[0]).toMatchObject({ from: 'sung', by: ['Cy'] });
	});
});

describe('roulette spins', () => {
	it('needs Roulette picked as the game', () => {
		expect(spin(room({ roulette: false }), input(), ctx)).toBe('roulette-off');
	});

	it('spins a singer and a song to the front of the queue, with the winner on the wheel', () => {
		const state = { ...room(), queue: [entry('q1', 'Cy')] };
		const spun = spin(state, input(0.99), ctx) as RoomState;
		expect(spun.queue).toHaveLength(2);
		const first = spun.queue[0];
		expect(first.roulette).toMatchObject({ what: 'both', from: 'favorites' });
		expect(first.roulette!.wheel).toContain(first.singer);
		expect(first.roulette!.landed).toBe(first.singer);
		expect(spun.queue[1].id).toBe('q1');
		expect(spin(room(), input(0, []), ctx)).toBe('no-songs');
		expect(spin(room({ spinSingers: 'volunteers' }), input(), ctx)).toBe('no-singers');
	});

	it('prefers songs not already queued', () => {
		const state = { ...room(), queue: [entry('q1', 'Cy', DEMO_SONGS[0])] };
		const spun = spin(state, input(0, pool(2)), ctx) as RoomState;
		expect(spun.queue[0].song.id).toBe(DEMO_SONGS[1].id);
	});

	it('picks whose queued song plays next, or a partner for the next song', () => {
		const state = { ...room({ spinWhat: 'singer' }), queue: [entry('q1', 'Cy'), entry('q2', 'Dee')] };
		const spun = spin(state, input(0.99), ctx) as RoomState;
		expect(spun.queue.map((e) => e.id)).toEqual(['q2', 'q1']);
		expect(spin({ ...state, queue: [] }, input(), ctx)).toBe('nothing-queued');
		const partner = spin({ ...state, party: { ...state.party, spinWhat: 'partner' } }, input(0), ctx) as RoomState;
		expect(partner.queue[0]).toMatchObject({ id: 'q1', partners: ['Ana'], roulette: { landed: 'Ana' } });
	});

	it('picks from volunteers, or the three who waited longest', () => {
		let state = { ...room({ spinSingers: 'volunteers' }) };
		state = volunteer(state, 'Dee', true) as RoomState;
		state = volunteer(state, 'Eve', true) as RoomState;
		state = volunteer(state, 'dee', false) as RoomState;
		expect(spinPool(state, ['Ana'])).toEqual(['Eve']);
		const history = [entry('h1', 'Ana'), entry('h2', 'Ben'), entry('h3', 'Cy')];
		const longest = { ...room({ spinSingers: 'longest' }), history };
		expect(spinPool(longest, ['Ana', 'Dee'])).toEqual(['Dee', 'Cy', 'Ben']);
	});

	it('takes no volunteers while Roulette is off, and no more than MAX_VOLUNTEERS', () => {
		const off = room({ spinSingers: 'volunteers' });
		expect(volunteer({ ...off, party: { ...off.party, roulette: false } }, 'Dee', true)).toBe('roulette-off');
		const full = { ...off, roulette: { ...off.roulette, volunteers: Array.from({ length: MAX_VOLUNTEERS }, (_, i) => `Guest ${i}`) } };
		expect(volunteer(full, 'Dee', true)).toBe('not-allowed');
		expect((volunteer(full, 'Guest 3', false) as RoomState).roulette.volunteers).toHaveLength(MAX_VOLUNTEERS - 1);
	});

	it('lets the spun singer pass while passes last, and starts the countdown again on stage', () => {
		let state = spin({ ...room(), queue: [] }, input(0), ctx) as RoomState;
		const singer = state.queue[0].singer;
		expect(passesLeft(state, singer)).toBe(1);
		expect(passable(state, 'Nobody', 0)).toBeNull();
		const passed = passSpin(state, singer, input(0), ctx) as RoomState;
		expect(passed.queue[0].song.id).not.toBe(state.queue[0].song.id);
		expect(passesLeft(passed, singer)).toBe(0);
		expect(passSpin(passed, singer, input(0), ctx)).toBe('no-passes');
		// On stage in the countdown, the new song gets a fresh countdown.
		state = { ...state, nowPlaying: state.queue[0], queue: [], playback: { startedAt: 5000, pausedAt: null } };
		const onStage = passSpin(state, singer, input(0), { now: 2000, newId: () => 'new' }) as RoomState;
		expect(onStage.nowPlaying).toMatchObject({ id: 'new' });
		expect(onStage.playback!.startedAt).toBe(2000 + READY_SECONDS * 1000);
		expect(passSpin(state, singer, input(0), { now: 6000, newId: () => 'x' })).toBe('cannot-pass');
	});

	it('spins by itself every song or every third song', () => {
		const every = room({ spinWhen: 'every' });
		expect(autoSpin(every, input(), ctx).queue).toHaveLength(1);
		const third = room({ spinWhen: 'third' });
		const one = autoSpin(third, input(), ctx);
		const two = autoSpin(one, input(), ctx);
		expect(two.queue).toHaveLength(0);
		expect(autoSpin(two, input(), ctx).queue).toHaveLength(1);
		expect(autoSpin(room(), input(), ctx).queue).toHaveLength(0);
	});

	it('hides a mystery title until the song plays', () => {
		const spun = spin(room({ mystery: true }), input(), ctx) as RoomState;
		expect(hiddenTitle(spun.queue[0], false)).toBe(true);
		expect(hiddenTitle(spun.queue[0], true)).toBe(false);
	});
});

describe('roulette in the room', () => {
	it('lets the host spin, and phones pass and volunteer', () => {
		const state = room();
		const out = applyMessage(state, { type: 'spin' }, 'admin', { ...ctx, roulette: () => input() });
		expect(out.kind).toBe('state');
		expect(applyMessage(state, { type: 'spin' }, 'guest', { ...ctx, roulette: () => input() }).kind).toBe('error');
		const spun = (out as { state: RoomState }).state;
		const singer = spun.queue[0].singer;
		const passed = applyMessage(spun, { type: 'pass' }, 'guest', { ...ctx, sender: singer, roulette: () => input() });
		expect(passed.kind).toBe('state');
		const joined = applyMessage(state, { type: 'volunteer', on: true }, 'guest', { ...ctx, sender: 'Fay' });
		expect(joined.kind === 'state' && joined.state.roulette.volunteers).toEqual(['Fay']);
	});

	it('spins before the next song when set to every song', () => {
		const state = { ...room({ spinWhen: 'every' }), queue: [entry('q1', 'Cy')] };
		const result = handleSocketText(state, JSON.stringify({ type: 'next' }), { role: 'admin' }, { now: 1000, newId: () => `h${++n}`, listeners: 0, roulette: () => input() });
		expect(result.state!.nowPlaying?.roulette).toBeDefined();
		expect(result.state!.queue.map((e) => e.id)).toEqual(['q1']);
	});
});
