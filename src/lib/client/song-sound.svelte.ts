// The song's sound on one device: a Soundstage, or a host screen the host turned on (Screens card,
// src/lib/core/screens/outputs.ts; Trevor, 2026-12-07: "should be able to decide what devices will
// output audio"). The room tells each device whether it plays (RoomConnection.sound). While it
// plays, this loads the stems, follows the room's clock, mix, key, tempo, tone and Lower music for
// speech, tells the room its speaker delay and holds its sound back to be heard with the slowest
// device (queue.ts largestStageDelay), and plays the delay check's beeps. While it is off it loads
// nothing, so a screen that only shows the words needs no memory for the song.
import { untrack } from 'svelte';
import { m } from '#lib/paraglide/messages.js';
import { playBeeps } from '#lib/client/beeps.ts';
import { positionOf, StemPlayer } from '#lib/client/stem-player.ts';
import type { RoomConnection } from '#lib/client/room.svelte.ts';
import { parseStageDelay, STAGE_DELAY_EVERY_MS, STAGE_DELAY_READINGS, stageDelayDue, stageHoldBack, steadyStageDelay } from '#lib/core/room/queue.ts';
import { songLevel } from '#lib/core/sound/sound.ts';
import { duckGain } from '#lib/core/sound/talk-over.ts';
import { listenDuck } from '#lib/core/songs/preview.ts';
import { preview } from '#lib/client/preview.svelte.ts';
import { fullSongs } from '#lib/client/full-song.svelte.ts';
import { playedMix } from '#lib/core/party/locks.ts';
import { peakDb, type SoundReport } from '#lib/core/sound/sound-report.ts';

/** How often a device that plays the song reports its sound while it is on, in ms: our own choice. */
const REPORT_EVERY_MS = 10_000;
/** How often the sound's level is looked at between reports, in ms. */
const PEAK_EVERY_MS = 250;
/** How long after a failed stem download the song is tried again, in ms: our own choice, long enough not to flood the room. */
const RETRY_LOAD_MS = 5_000;

export interface SongSoundOptions {
	/** The audio context the song plays in; a Soundstage shares its own with the beeps (beeps.ts stageAudio). */
	context: () => AudioContext;
	/** Close the context when the sound is turned off: true when this made its own. */
	ownContext: boolean;
	/** The speaker to play through, by its name (the host screen's mic speaker), or null for the default. */
	speaker?: () => string | null;
}

export class SongSound {
	player = $state<StemPlayer | null>(null);
	/** The browser keeps sound off until someone taps the page. */
	blocked = $state(false);
	error = $state<string | null>(null);
	/** Where the song's loading is, for the sound report: none, fetching, ready or failed. */
	#load = 'none';
	/** The last trouble the song engine had after the song loaded, for the sound report. */
	#trouble: string | null = null;
	/** The song whose stems last failed to load, by its stem addresses, and when. */
	#failed: { key: string; at: number; error: string } | null = null;
	/** Counts up after a failed load's pause, so the stems are asked for again. */
	#retries = $state(0);

	constructor(
		private readonly room: () => RoomConnection | null,
		private readonly options: SongSoundOptions
	) {
		// On and off, as the room says.
		$effect(() => {
			const connection = this.room();
			if (!connection || connection.sound !== true) return;
			// Only the two above turn the sound on and off. What the set-up reads (the report reads the
			// room's state) must not: each change in the room would load the whole song again, heard as
			// about half a second of silence.
			return untrack(() => this.#turnOn(connection));
		});

		// The stems of the song on stage.
		$effect(() => {
			const player = this.player;
			const connection = this.room();
			if (!player || !connection) return;
			const entry = connection.state?.nowPlaying;
			const prep = entry ? connection.prep[entry.song.id] : undefined;
			const audio = prep?.playable ? prep.audio : undefined;
			this.error = null;
			if (!audio) {
				this.#load = 'none';
				return player.unload();
			}
			const key = JSON.stringify(audio.stems);
			if (player.loaded === key) return;
			// After a failed load the error stays up, and the same song is tried again after a pause.
			void this.#retries;
			const failed = this.#failed;
			if (failed?.key === key) {
				this.error = failed.error;
				if (Date.now() < failed.at + RETRY_LOAD_MS) return;
			}
			this.#load = 'fetching';
			this.#trouble = null;
			player.load(audio).then(
				() => {
					if (!player.loaded) return;
					this.#failed = null;
					this.error = null;
					this.#load = 'ready';
					this.#report(connection, player, 'song loaded');
				},
				(error) => {
					const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
					this.#load = 'failed';
					this.error = m.stage_song_failed_play({ error: error instanceof Error ? error.message : String(error) });
					this.#failed = { key, at: Date.now(), error: this.error };
					setTimeout(() => this.#retries++, RETRY_LOAD_MS);
					this.#report(connection, player, `song failed: ${text}`);
				}
			);
		});
		$effect(() => {
			const connection = this.room();
			// Runs on every clock tick too, so drift from the room's clock gets corrected.
			void connection?.now;
			this.player?.follow(positionOf(connection?.state?.playback ?? null));
		});
		$effect(() => {
			const live = this.room()?.state;
			if (!live || !this.player) return;
			// What Games holds (lead vocals, tempo) is applied here; the room keeps the host's own mix.
			this.player.setMix(playedMix(live));
			// The key; the tempo comes with the playback (positionOf).
			this.player.setKey(live.mix.key);
			this.player.setTone(live.sound.speakerTone);
		});
		// Even volume: one gain for the whole song from its measured loudness (sound.ts), under the faders.
		$effect(() => {
			const connection = this.room();
			const entry = connection?.state?.nowPlaying;
			if (!connection || !this.player) return;
			this.player.setSongLevel(songLevel((entry && connection.prep[entry.song.id]?.loudness) ?? null).gain);
		});
		// Lower music for speech (talk-over.ts): a host screen says when someone talks. A preview or
		// Full song playing on this device lowers the song here too (preview.ts listenDuck); the lower wins.
		$effect(() => {
			const connection = this.room();
			const live = connection?.state;
			if (!connection || !live) return;
			const listening = preview.playing !== null || fullSongs.listening;
			this.player?.setDuck(Math.min(duckGain(live.sound.mics.duck, connection.talkUntil, connection.now), listenDuck(listening)));
		});
		// The speaker the host screen's mics play through, so the song and the mics come out together.
		// Derived, so the speaker is set when its name changes, not on every change in the room.
		const speaker = $derived(this.options.speaker?.());
		$effect(() => {
			if (!this.player || speaker === undefined) return;
			void playThrough(this.player.context, speaker);
		});

		// The delay goes to the room, and the room keeps the slowest playing device's; this one holds
		// its sound back by the difference, so all are heard together (queue.ts largestStageDelay).
		// The difference is taken from the delay this device sent, not from each new reading: a lone
		// device then never holds back from itself, and a reading that wobbles moves no song.
		// What is sent is the steady value of the latest readings (queue.ts steadyStageDelay).
		// On a timer, not the frame loop: a Soundstage in a background tab draws no frames but still
		// plays (https://developer.mozilla.org/docs/Web/API/Window/requestAnimationFrame).
		$effect(() => {
			const player = this.player;
			const connection = this.room();
			if (!player || !connection) return;
			let sentAt = -Infinity;
			let sent: number | null = null;
			let wasConnected = false;
			const readings: number[] = [];
			const report = setInterval(() => {
				if (connection.connected !== wasConnected) {
					wasConnected = connection.connected;
					sent = null;
				}
				readings.push(player.outputDelay());
				if (readings.length > STAGE_DELAY_READINGS) readings.shift();
				const delay = steadyStageDelay(readings);
				const roomDelay = connection.state?.stageDelay;
				if (roomDelay === undefined) return;
				player.holdBack(stageHoldBack(roomDelay, parseStageDelay(sent ?? delay) ?? 0));
				if (!connection.connected || !stageDelayDue(delay, sent, roomDelay, sentAt, performance.now())) return;
				sentAt = performance.now();
				sent = delay;
				connection.send({ type: 'stageDelay', seconds: delay });
			}, STAGE_DELAY_EVERY_MS / 2);
			// Delay checks: the devices that play the song play the beeps the mics listen for.
			const stopBeeps = connection.onDelayCheck((check) => playBeeps(check.plan, () => connection.serverNow() - player.heldBack * 1000, player.context));
			return () => {
				clearInterval(report);
				stopBeeps();
			};
		});
	}

	/** Makes the player and follows its context; returns what turns the sound off again. */
	#turnOn(connection: RoomConnection): () => void {
		const player = new StemPlayer(() => connection.serverNow(), this.options.context());
		const blocked = () => (this.blocked = player.blocked);
		blocked();
		player.context.addEventListener('statechange', blocked);
		// A tap anywhere on the page lets the sound start (browser autoplay rules).
		const wake = () => {
			if (player.blocked) void player.resume();
		};
		document.addEventListener('pointerdown', wake);
		document.addEventListener('keydown', wake);
		this.player = player;
		// The sound report (core/sound/sound-report.ts): on each change of the sound and every
		// REPORT_EVERY_MS while it is on, so a screen with no way to show trouble can be checked.
		const report = (why: string) => this.#report(connection, player, why);
		const changed = () => report(`state ${player.context.state}`);
		player.context.addEventListener('statechange', changed);
		player.onTrouble = (message) => {
			this.#trouble = message;
			report('trouble');
		};
		const peeks = setInterval(() => player.notePeak(), PEAK_EVERY_MS);
		const reports = setInterval(() => report('every 10 s'), REPORT_EVERY_MS);
		report('sound on');
		return () => {
			clearInterval(peeks);
			clearInterval(reports);
			player.context.removeEventListener('statechange', changed);
			player.onTrouble = null;
			this.#load = 'none';
			this.#trouble = null;
			document.removeEventListener('pointerdown', wake);
			document.removeEventListener('keydown', wake);
			player.context.removeEventListener('statechange', blocked);
			player.close();
			if (this.options.ownContext) void player.context.close();
			this.player = null;
			this.blocked = false;
			this.error = null;
		};
	}

	/**
	 * Seconds from the room's clock to what people hear, for drawing the words and notes: this
	 * device's own while it plays, else the room's (the slowest playing device's).
	 */
	heardDelay(): number {
		return this.player?.heardDelay() ?? this.room()?.state?.stageDelay ?? 0;
	}

	resume(): void {
		void this.player?.resume();
	}

	/**
	 * Sends what this device knows about its sound to the room's log (core/sound/sound-report.ts):
	 * the audio context, how the song is decoded and played, where it is against the room's clock,
	 * and the loudest sound sent to the speakers since the last report.
	 */
	#report(connection: RoomConnection, player: StemPlayer, why: string): void {
		const context = player.context as AudioContext & { outputLatency?: number; baseLatency?: number };
		const playback = connection.state?.playback ?? null;
		const position = positionOf(playback);
		const expected = position.playing ? ((connection.serverNow() - position.startedAt) / 1000) * position.rate : null;
		const report: SoundReport = {
			why,
			state: context.state,
			rate: context.sampleRate,
			base: context.baseLatency ?? null,
			output: context.outputLatency ?? null,
			worklet: typeof AudioWorkletNode !== 'undefined',
			decoder: typeof AudioDecoder !== 'undefined',
			load: this.#load,
			streamed: player.loaded ? player.streamed : null,
			engine: player.loaded ? player.engine : null,
			keyTempo: player.fallback,
			songTime: player.songTime(),
			expected,
			heldBack: player.heldBack,
			peakDb: peakDb(player.takePeak()),
			trouble: this.#trouble,
			error: this.error,
			agent: navigator.userAgent
		};
		connection.send({ type: 'soundReport', report });
	}
}

/** Sends the context to the speaker with this name, where the browser can (AudioContext.setSinkId, Chrome 110+). */
async function playThrough(context: AudioContext, label: string | null): Promise<void> {
	const settable = context as AudioContext & { setSinkId?: (id: string) => Promise<void> };
	if (!settable.setSinkId) return;
	try {
		const devices = await navigator.mediaDevices.enumerateDevices();
		const sink = label ? devices.find((d) => d.kind === 'audiooutput' && d.label === label) : undefined;
		await settable.setSinkId(sink?.deviceId ?? '');
	} catch {
		// A speaker that went away: the song stays on the default one.
	}
}
