import { flushSync } from 'svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { applyMessage } from '#lib/core/room/room.ts';
import type { ClientMessage } from '#lib/core/room/protocol.ts';
import { emptyRoom, type RoomState } from '#lib/core/room/queue.ts';
import { DEMO_SONGS } from '#lib/core/songs/songs.ts';
import type { RoomConnection } from './room.svelte.ts';
import { SongSound } from './song-sound.svelte.ts';

/** An audio context good enough for StemPlayer's own nodes, counting the speakers it is set to. */
function fakeContext(sinks: string[]) {
	const param = () => ({ value: 1, setTargetAtTime() {} });
	const node = () => ({ connect() {}, disconnect() {}, gain: param(), frequency: param() });
	return {
		currentTime: 0,
		sampleRate: 48000,
		state: 'running',
		destination: node(),
		addEventListener() {},
		removeEventListener() {},
		close: async () => {},
		setSinkId: async (id: string) => void sinks.push(id),
		createGain: node,
		createBiquadFilter: node,
		createDynamicsCompressor: () => ({ ...node(), threshold: {}, knee: {}, ratio: {}, attack: {}, release: {} }),
		createAnalyser: () => ({ ...node(), fftSize: 0, getFloatTimeDomainData() {} })
	};
}

function playing(): RoomState {
	let state = emptyRoom('ABCDEF');
	for (const message of [{ type: 'enqueue', song: DEMO_SONGS[0], singer: 'Ana' }, { type: 'next' }] as ClientMessage[]) state = change(state, message);
	return state;
}

let ids = 0;
function change(state: RoomState, message: ClientMessage): RoomState {
	const out = applyMessage(state, message, 'admin', { now: 0, newId: () => `id${++ids}` });
	if (out.kind !== 'state') throw new Error(`expected state, got ${out.kind}`);
	return out.state;
}

beforeEach(() => {
	vi.useFakeTimers();
	vi.stubGlobal('document', { addEventListener() {}, removeEventListener() {} });
	vi.stubGlobal('navigator', { userAgent: 'test', mediaDevices: { enumerateDevices: async () => [] } });
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

it('keeps the same player through every change in the room, and stops only when the sound is turned off', async () => {
	const live = $state({ state: playing(), sound: true });
	const connection = {
		get state() {
			return live.state;
		},
		get sound() {
			return live.sound;
		},
		connected: true,
		prep: {},
		now: 0,
		talkUntil: 0,
		serverNow: () => 0,
		send() {},
		onDelayCheck: () => () => {}
	} as unknown as RoomConnection;
	let contexts = 0;
	const sinks: string[] = [];
	let song: SongSound | null = null;
	const stop = $effect.root(() => {
		song = new SongSound(() => connection, {
			context: () => (contexts++, fakeContext(sinks) as never),
			ownContext: true,
			speaker: () => live.state.sound.mics.output
		});
	});
	flushSync();
	const player = song!.player;
	expect(player).not.toBeNull();
	const changes: ClientMessage[] = [
		{ type: 'mix', mix: { vocals: 20 } },
		{ type: 'mix', mix: { key: 2 } },
		{ type: 'mix', mix: { tempo: 0.9 } },
		{ type: 'endEarly', mode: 'now' },
		{ type: 'pause' }
	];
	for (const message of changes) {
		live.state = change(live.state, message);
		flushSync();
		expect(song!.player, message.type).toBe(player);
	}
	await vi.advanceTimersByTimeAsync(0);
	expect(contexts).toBe(1);
	expect(sinks).toEqual(['']);
	live.sound = false;
	flushSync();
	expect(song!.player).toBeNull();
	stop();
});
