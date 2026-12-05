// Wired mics through the speakers, for the Mics part of the host's Mix card. From the approved
// Sound controls mockups (2026-12-03, https://claude.ai/artifact/SHYVtxKNYqwqQyFww1HLx8) and the
// approved "Sound with the mixer" mockup (2026-12-04, https://claude.ai/artifact/PnWSyhadNkXF3Eh83ddSro):
// the switch sits on the Mics heading, and where the mics come out, the feedback guard and the delay
// test sit in Mic setup. One of these runs for the whole host screen, so folding Mic setup away never
// stops the mics. Every step can be switched off (Trevor, 2026-12-03).
import { onDestroy } from 'svelte';
import type { RoomState, Mic as RoomMic } from '#lib/core/room/queue.ts';
import { deviceId, type RoomConnection } from '#lib/client/room.svelte.ts';
import type { MicMonitor } from '#lib/core/ports.ts';
import {
	CLIP_DB,
	CLIP_HOLD_MS,
	RAW_CLIP_DB,
	SET_LEVEL,
	monitorPlan,
	newHowls,
	playsHere,
	setLevelInput,
	type MicMeter,
	type MicMonitorChange,
	type MonitorStatus
} from '#lib/core/sound/mic-fx.ts';
import { pickMicMonitor } from '#lib/client/mic-monitor.ts';
import { FLAT_TONE, QUIET_TALK, talkStep, type TalkState } from '#lib/core/sound/talk-over.ts';
import { talkMic } from '#lib/core/sound/talk-mic.ts';

/**
 * Any host screen on a secure page (the relay's https page, or localhost) can play the mics
 * (Trevor, 2026-12-05). Only one does at a time: the screen that last turned them on
 * (`playsHere`), so a second host screen never opens its own mics.
 */
function chooseMonitor(): MicMonitor | null {
	if (typeof window === 'undefined') return null;
	return pickMicMonitor();
}

/** The input each wired mic uses: the one picked in Mic setup, else the room's. */
function chosenInput(mic: RoomMic): string | undefined {
	try {
		return localStorage.getItem(`songbird:input:${mic.id}`) || mic.deviceId;
	} catch {
		return mic.deviceId;
	}
}

export class MicSpeakers {
	readonly monitor = chooseMonitor();
	/** This screen's device id, which the room keeps as the player when the mics are turned on here. */
	readonly screen = typeof window === 'undefined' ? '' : deviceId();
	/** The first-time tip, shown before the mics are first turned on. */
	tipOpen = $state(false);
	outputs = $state<string[]>([]);
	status = $state<MonitorStatus | null>(null);
	/** Mics the feedback guard acted on, until the host closes the warning; `cut` when it cut a note. */
	howling = $state<{ id: string; cut: boolean }[]>([]);
	/** Each mic's sound now, read about 15 times a second while the mics play here. */
	meters = $state<Record<string, MicMeter>>({});
	/** When each mic last went too loud after Input level, and before it (the gain knob), in ms. */
	#clipAt = $state<Record<string, number>>({});
	#knobAt = $state<Record<string, number>>({});
	/** Clock for the clip lights, so they go out on time. */
	#now = $state(0);
	/** Set level listening to a mic: which one, and when it started. */
	listening = $state<{ id: string; started: number } | null>(null);
	/** Set level heard too little singing on this mic. */
	tooQuiet = $state<string | null>(null);
	#readings: number[] = [];
	/** Lower music for speech: whether someone talks into its mic now. */
	#talk: TalkState = QUIET_TALK;
	testing = $state(false);
	problem = $state<string | null>(null);
	#labels = $state<Record<string, string>>({});
	#measured = $state<number | null>(null);
	#room: () => RoomConnection | null;
	#live: () => RoomState;

	/** Call while a component starts: it follows the room until that component goes away. */
	constructor(room: () => RoomConnection | null, live: () => RoomState) {
		this.#room = room;
		this.#live = live;

		// Keep the monitor in step with the room's settings, the mic list and the mixer faders.
		const plan = $derived.by(() => {
			const state = this.#live();
			return monitorPlan(
				state.mics.map((mic) => (mic.kind === 'wired' ? { ...mic, deviceId: chosenInput(mic) } : mic)),
				state.mix,
				state.sound.mics,
				this.#labels,
				state.sound.speakerTone
			);
		});
		let applyTimer: ReturnType<typeof setTimeout> | null = null;
		$effect(() => {
			// Another host screen playing the mics stops them here.
			const next = { ...$state.snapshot(plan), enabled: plan.enabled && this.here };
			const monitor = this.monitor;
			if (!monitor) return;
			if (applyTimer) clearTimeout(applyTimer);
			applyTimer = setTimeout(() => {
				monitor.apply(next).then(
					() => (this.problem = null),
					(error) => (this.problem = error instanceof Error ? error.message : String(error))
				);
			}, 80);
		});

		$effect(() => {
			if (this.here) void this.#readDevices();
		});

		const poll = setInterval(async () => {
			if (!this.monitor || !this.here) {
				this.status = null;
				return;
			}
			try {
				const next = await this.monitor.status();
				const fresh = newHowls(this.status, next).filter((id) => !this.howling.some((item) => item.id === id));
				const cutsBefore = (id: string) => this.status?.mics.find((mic) => mic.id === id)?.cuts ?? 0;
				if (fresh.length)
					this.howling = [
						...this.howling,
						...fresh.map((id) => ({ id, cut: (next.mics.find((mic) => mic.id === id)?.cuts ?? 0) > cutsBefore(id) }))
					];
				this.status = next;
			} catch {
				// The next poll tries again.
			}
		}, 1000);

		// The meters and clip lights, and Set level's readings.
		const meterPoll = setInterval(() => {
			if (!this.monitor || !this.here) {
				if (Object.keys(this.meters).length) this.meters = {};
				this.#hearTalk(-Infinity, Date.now(), false);
				return;
			}
			const now = Date.now();
			this.#now = now;
			const next: Record<string, MicMeter> = {};
			for (const meter of this.monitor.meters()) {
				next[meter.id] = meter;
				if (meter.peakDb >= CLIP_DB) this.#clipAt[meter.id] = now;
				if (meter.rawPeakDb >= RAW_CLIP_DB) this.#knobAt[meter.id] = now;
			}
			this.meters = next;
			this.#listen(now, next);
			// Lower music for speech listens to its mic, unless someone singing now has that mic.
			const mic = talkMic(this.#live());
			this.#hearTalk(mic ? (next[mic.id]?.levelDb ?? -Infinity) : -Infinity, now, !!mic);
		}, 66);

		onDestroy(() => {
			clearInterval(poll);
			clearInterval(meterPoll);
			if (applyTimer) clearTimeout(applyTimer);
			if (this.#talk.talking) this.#room()?.send({ type: 'talk', on: false });
			void this.monitor?.apply({ enabled: false, output: null, howlGuard: true, limiter: true, tone: FLAT_TONE, mics: [] });
		});
	}

	get settings() {
		return this.#live().sound.mics;
	}

	/** True when the mics are on and this screen plays them. */
	get here(): boolean {
		return !!this.monitor && playsHere(this.settings, this.screen);
	}

	/** The delay from the last test, else the one the engine reports. */
	get delay(): number | null {
		return this.#measured ?? this.status?.latencyMs ?? null;
	}

	change(mics: MicMonitorChange) {
		this.#room()?.send({ type: 'sound', sound: { mics } });
	}

	/** The switch on the Mics heading. The first time, the tip comes first. */
	toggle() {
		if (this.settings.on) this.change({ on: false });
		else if (!this.settings.tipSeen) this.tipOpen = true;
		else this.change({ on: true, player: this.screen });
	}

	acceptTip() {
		this.tipOpen = false;
		this.change({ on: true, tipSeen: true, player: this.screen });
	}

	async testDelay() {
		if (!this.monitor || !this.here) return;
		this.testing = true;
		try {
			this.#measured = await this.monitor.testDelay();
			this.problem = null;
		} catch (error) {
			this.problem = error instanceof Error ? error.message : String(error);
		} finally {
			this.testing = false;
		}
	}

	/** The clip light: this mic went too loud in the last CLIP_HOLD_MS. */
	clipping(id: string): boolean {
		return this.#now - (this.#clipAt[id] ?? -Infinity) < CLIP_HOLD_MS;
	}

	/** The sound was already too loud before it reached Songbird: only the gain knob can fix it. */
	tooLoudBefore(id: string): boolean {
		return this.#now - (this.#knobAt[id] ?? -Infinity) < CLIP_HOLD_MS;
	}

	/** Set level: listens to the mic for SET_LEVEL.seconds, then sets its Input level. */
	setLevel(id: string) {
		if (!this.here) return;
		this.#readings = [];
		this.tooQuiet = null;
		this.listening = { id, started: Date.now() };
	}

	cancelSetLevel() {
		this.listening = null;
		this.#readings = [];
	}

	/** Takes away the feedback guard's cuts on every mic. */
	clearCuts() {
		this.monitor?.clearCuts();
		if (this.status) this.status = { ...this.status, mics: this.status.mics.map((mic) => ({ ...mic, cuts: 0 })) };
	}

	#listen(now: number, meters: Record<string, MicMeter>) {
		const listening = this.listening;
		if (!listening) return;
		const meter = meters[listening.id];
		if (meter) this.#readings.push(meter.rawPeakDb);
		if (now - listening.started < SET_LEVEL.seconds * 1000) return;
		const input = setLevelInput(this.#readings);
		this.listening = null;
		this.#readings = [];
		if (input === null) this.tooQuiet = listening.id;
		else this.change({ fx: { [listening.id]: { input } } });
	}

	/** Tells the room when someone starts or stops talking into the Lower music for speech mic. */
	#hearTalk(levelDb: number, now: number, allowed: boolean) {
		const step = talkStep(this.#talk, levelDb, now, allowed);
		this.#talk = step.state;
		if (step.send !== null) this.#room()?.send({ type: 'talk', on: step.send });
	}

	async #readDevices() {
		if (!this.monitor) return;
		try {
			this.outputs = await this.monitor.outputs();
			const devices = (await navigator.mediaDevices?.enumerateDevices?.()) ?? [];
			this.#labels = Object.fromEntries(devices.filter((d) => d.kind === 'audioinput' && d.label).map((d) => [d.deviceId, d.label]));
		} catch {
			// Device names are a nicety: without them the mics use the default input.
		}
	}
}

/**
 * The host screen's one MicSpeakers, made by the mixer's Mics part, which stays mounted while the
 * host is on another place. Mic setup in Settings uses it, so the mics never restart when it opens.
 */
export const sharedSpeakers = $state<{ current: MicSpeakers | null }>({ current: null });

/** The mic Settings shows under Each mic, when another part (a lit clip light) picks it. */
export const micPick = $state<{ id: string | null }>({ id: null });
