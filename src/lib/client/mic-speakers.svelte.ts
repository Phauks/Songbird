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
import { monitorPlan, newHowls, playsHere, type MicMonitorChange, type MonitorStatus } from '#lib/core/sound/mic-fx.ts';
import { pickMicMonitor } from '#lib/client/mic-monitor.ts';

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
	/** Mics the feedback guard turned down, until the host closes the warning. */
	howling = $state<string[]>([]);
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
				this.#labels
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
				const fresh = newHowls(this.status, next);
				if (fresh.length) this.howling = [...new Set([...this.howling, ...fresh])];
				this.status = next;
			} catch {
				// The next poll tries again.
			}
		}, 1000);

		onDestroy(() => {
			clearInterval(poll);
			if (applyTimer) clearTimeout(applyTimer);
			void this.monitor?.apply({ enabled: false, output: null, howlGuard: true, mics: [] });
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
