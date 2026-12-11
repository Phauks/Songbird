// The song's sound on one device: a Soundstage, or a host screen the host turned on (Screens card,
// src/lib/core/screens/outputs.ts; Trevor, 2026-12-07: "should be able to decide what devices will
// output audio"). The room tells each device whether it plays (RoomConnection.sound). While it
// plays, this loads the stems, follows the room's clock, mix, key, tempo, tone and Lower music for
// speech, tells the room its speaker delay and holds its sound back to be heard with the slowest
// device (queue.ts largestStageDelay), and plays the delay check's beeps. While it is off it loads
// nothing, so a screen that only shows the words needs no memory for the song.
import { m } from '#lib/paraglide/messages.js';
import { playBeeps } from '#lib/client/beeps.ts';
import { positionOf, StemPlayer } from '#lib/client/stem-player.ts';
import type { RoomConnection } from '#lib/client/room.svelte.ts';
import { parseStageDelay, STAGE_DELAY_EVERY_MS, STAGE_DELAY_READINGS, stageDelayDue, stageHoldBack, steadyStageDelay } from '#lib/core/room/queue.ts';
import { songLevel } from '#lib/core/sound/sound.ts';
import { duckGain } from '#lib/core/sound/talk-over.ts';
import { playedMix } from '#lib/core/party/locks.ts';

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

	constructor(
		private readonly room: () => RoomConnection | null,
		private readonly options: SongSoundOptions
	) {
		// On and off, as the room says.
		$effect(() => {
			const connection = this.room();
			if (!connection || connection.sound !== true) return;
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
			return () => {
				document.removeEventListener('pointerdown', wake);
				document.removeEventListener('keydown', wake);
				player.context.removeEventListener('statechange', blocked);
				player.close();
				if (this.options.ownContext) void player.context.close();
				this.player = null;
				this.blocked = false;
				this.error = null;
			};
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
			if (!audio) return player.unload();
			player.load(audio).catch((error) => (this.error = m.stage_song_failed_play({ error: error instanceof Error ? error.message : String(error) })));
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
		// Lower music for speech (talk-over.ts): a host screen says when someone talks.
		$effect(() => {
			const connection = this.room();
			const live = connection?.state;
			if (!connection || !live) return;
			this.player?.setDuck(duckGain(live.sound.mics.duck, connection.talkUntil, connection.now));
		});
		// The speaker the host screen's mics play through, so the song and the mics come out together.
		$effect(() => {
			const player = this.player;
			if (!player || !this.options.speaker) return;
			const label = this.options.speaker();
			void playThrough(player.context, label);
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
