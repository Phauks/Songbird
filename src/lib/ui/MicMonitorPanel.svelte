<script lang="ts">
	// Mics through the speakers, inside the admin's Sound card. From the approved Sound controls
	// mockups (2026-12-03, https://claude.ai/artifact/SHYVtxKNYqwqQyFww1HLx8): the switch with its
	// first-time tip, where mics come out, the howl guard, the delay test, the warnings, and each
	// wired mic's effects. Phone mics are scored only. Every step can be switched off (Trevor, 2026-12-03).
	import { onDestroy } from 'svelte';
	import Mic from '@lucide/svelte/icons/mic';
	import Smartphone from '@lucide/svelte/icons/smartphone';
	import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import Copy from '@lucide/svelte/icons/copy';
	import type { RoomState, Mic as RoomMic } from '#lib/core/queue.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import type { MicMonitor } from '#lib/core/ports.ts';
	import {
		COMPRESSION,
		ECHO_SPEEDS,
		PRESETS,
		fineTuneChange,
		fxFor,
		micVolume,
		monitorPlan,
		newHowls,
		presetChange,
		type MicFx,
		type MicMonitorChange,
		type MonitorStatus
	} from '#lib/core/mic-fx.ts';
	import { micName as wordMic, micTitle } from '#lib/ui/mics.ts';
	import { pickMicMonitor } from '#lib/client/mic-monitor.ts';
	import { monitorDelayText, PRESET_LABELS, slowText } from '#lib/client/words.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live }: { room: RoomConnection | null; live: RoomState } = $props();

	const COMPRESSION_LABELS: Record<MicFx['compressor'], () => string> = {
		off: m.monitor_compression_off,
		light: m.monitor_compression_light,
		strong: m.monitor_compression_strong
	};
	const SPEED_LABELS: Record<MicFx['echoSpeed'], () => string> = {
		quick: m.monitor_speed_quick,
		medium: m.monitor_speed_medium,
		slow: m.monitor_speed_slow
	};

	/**
	 * Only the computer the wired mics plug into may play them: the desktop app's own engine, or a
	 * browser on that same computer (a localhost page). A phone opening the admin page never plays them.
	 */
	function chooseMonitor(): MicMonitor | null {
		if (typeof window === 'undefined') return null;
		const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
		const monitor = pickMicMonitor();
		return monitor && (monitor.id === 'native' || local) ? monitor : null;
	}

	const monitor = chooseMonitor();
	const settings = $derived(live.sound.mics);
	const wired = $derived(live.mics.filter((mic) => mic.kind === 'wired'));
	const phones = $derived(live.mics.filter((mic) => mic.kind === 'phone'));

	let tipOpen = $state(false);
	let outputs = $state<string[]>([]);
	let labels = $state<Record<string, string>>({});
	let status = $state<MonitorStatus | null>(null);
	let howling = $state<string[]>([]);
	let testing = $state(false);
	let measured = $state<number | null>(null);
	let problem = $state<string | null>(null);
	let open = $state<Record<string, boolean>>({});
	let outputSelect = $state<HTMLSelectElement | null>(null);

	function change(mics: MicMonitorChange) {
		room?.send({ type: 'sound', sound: { mics } });
	}

	function toggle() {
		if (settings.on) change({ on: false });
		else if (!settings.tipSeen) tipOpen = true;
		else change({ on: true });
	}

	function acceptTip() {
		tipOpen = false;
		change({ on: true, tipSeen: true });
	}

	function setFx(micId: string, partial: Partial<MicFx>) {
		change({ fx: { [micId]: partial } });
	}

	function fineTune(micId: string, partial: Partial<MicFx>) {
		setFx(micId, fineTuneChange(fxFor(settings, micId), partial));
	}

	function setVolume(mic: RoomMic, volume: number) {
		if (mic.id === 'mic1' || mic.id === 'mic2') room?.send({ type: 'mix', mix: { [mic.id]: volume } });
		else setFx(mic.id, { volume });
	}

	function copyToAll(micId: string) {
		const { volume: _volume, ...fx } = fxFor(settings, micId);
		change({ fx: Object.fromEntries(wired.filter((mic) => mic.id !== micId).map((mic) => [mic.id, fx])) });
	}

	/** The input each wired mic uses: the one picked under "Mics on this laptop", else the room's. */
	function chosenInput(mic: RoomMic): string | undefined {
		try {
			return localStorage.getItem(`songbird:input:${mic.id}`) || mic.deviceId;
		} catch {
			return mic.deviceId;
		}
	}

	async function readDevices() {
		if (!monitor) return;
		try {
			outputs = await monitor.outputs();
			const devices = (await navigator.mediaDevices?.enumerateDevices?.()) ?? [];
			labels = Object.fromEntries(devices.filter((d) => d.kind === 'audioinput' && d.label).map((d) => [d.deviceId, d.label]));
		} catch {
			// Device names are a nicety: without them the mics use the default input.
		}
	}

	// Keep the monitor in step with the room's settings, the mic list and the mixer faders.
	const plan = $derived(
		monitorPlan(
			live.mics.map((mic) => (mic.kind === 'wired' ? { ...mic, deviceId: chosenInput(mic) } : mic)),
			live.mix,
			settings,
			labels
		)
	);
	let applyTimer: ReturnType<typeof setTimeout> | null = null;
	$effect(() => {
		const next = $state.snapshot(plan);
		if (!monitor) return;
		if (applyTimer) clearTimeout(applyTimer);
		applyTimer = setTimeout(() => {
			monitor.apply(next).then(
				() => (problem = null),
				(error) => (problem = error instanceof Error ? error.message : String(error))
			);
		}, 80);
	});

	$effect(() => {
		if (settings.on) void readDevices();
	});

	const poll = setInterval(async () => {
		if (!monitor || !settings.on) {
			status = null;
			return;
		}
		try {
			const next = await monitor.status();
			const fresh = newHowls(status, next);
			if (fresh.length) howling = [...new Set([...howling, ...fresh])];
			status = next;
		} catch {
			// The next poll tries again.
		}
	}, 1000);

	onDestroy(() => {
		clearInterval(poll);
		if (applyTimer) clearTimeout(applyTimer);
		void monitor?.apply({ enabled: false, output: null, howlGuard: true, mics: [] });
	});

	async function testDelay() {
		if (!monitor) return;
		testing = true;
		try {
			measured = await monitor.testDelay();
			problem = null;
		} catch (error) {
			problem = error instanceof Error ? error.message : String(error);
		} finally {
			testing = false;
		}
	}

	const delay = $derived(measured ?? status?.latencyMs ?? null);
	const slow = $derived(slowText(delay));
	const micName = (id: string) => {
		const mic = live.mics.find((item) => item.id === id);
		return mic ? wordMic(mic) : id;
	};
</script>

<div class="mics">
	<div class="row">
		<div class="text">
			<strong id="mics-title">{m.monitor_title()}</strong>
			<span class="note">{m.monitor_note()}</span>
		</div>
		<button class="switch" role="switch" aria-checked={settings.on} aria-labelledby="mics-title" onclick={toggle}>
			<span></span>
		</button>
	</div>

	{#if tipOpen}
		<div class="tip" role="dialog" aria-labelledby="tip-title">
			<strong id="tip-title">{m.monitor_tip_title()}</strong>
			<ul>
				<li>{m.monitor_tip_placement()}</li>
				<li>{m.monitor_tip_mixer()}</li>
				<li>{m.monitor_tip_phones()}</li>
			</ul>
			<div class="actions">
				<button class="button" onclick={() => (tipOpen = false)}>{m.monitor_not_now()}</button>
				<button class="button primary" onclick={acceptTip}>{m.monitor_turn_on()}</button>
			</div>
		</div>
	{/if}

	{#if settings.on}
		{#if !monitor}
			<p class="note warn">{m.monitor_unavailable()}</p>
		{:else}
			{#if monitor.id !== 'native'}
				<p class="note">{m.monitor_browser()}</p>
			{/if}

			{#each howling as id (id)}
				<div class="banner" role="alert">
					<TriangleAlert size={20} aria-hidden="true" />
					<div class="text">
						<strong>{m.monitor_squeal({ mic: micName(id) })}</strong>
						<span class="note">{m.monitor_squeal_note()}</span>
					</div>
					<button class="button" onclick={() => (howling = howling.filter((x) => x !== id))}>{m.monitor_ok()}</button>
				</div>
			{/each}

			{#if slow}
				<div class="banner" role="status">
					<TriangleAlert size={20} aria-hidden="true" />
					<div class="text">
						<strong>{m.monitor_late()}</strong>
						<span class="note">{slow}</span>
					</div>
					<button class="button" onclick={() => outputSelect?.focus()}>{m.monitor_change()}</button>
				</div>
			{/if}

			{#if problem || status?.error}
				<p class="note warn" role="alert">{m.monitor_failed({ error: problem ?? status?.error ?? '' })}</p>
			{/if}

			<label class="choice">
				<span class="label">{m.monitor_output()}</span>
				<select
					bind:this={outputSelect}
					value={settings.output ?? ''}
					onchange={(event) => change({ output: event.currentTarget.value || null })}
				>
					<option value="">{m.monitor_same_as_music()}</option>
					{#each outputs as name (name)}
						<option value={name}>{name}</option>
					{/each}
					{#if settings.output && !outputs.includes(settings.output)}
						<option value={settings.output}>{m.monitor_output_missing({ name: settings.output })}</option>
					{/if}
				</select>
			</label>

			<div class="row">
				<div class="text">
					<strong id="howl-title">{m.monitor_howl_guard()}</strong>
					<span class="note">{m.monitor_howl_guard_note()}</span>
				</div>
				<button
					class="switch"
					role="switch"
					aria-checked={settings.howlGuard}
					aria-labelledby="howl-title"
					onclick={() => change({ howlGuard: !settings.howlGuard })}
				>
					<span></span>
				</button>
			</div>

			<div class="row">
				<span class="text">{monitorDelayText(delay)}</span>
				<button class="button" disabled={testing} onclick={testDelay}>{testing ? m.monitor_testing() : m.monitor_test_delay()}</button>
			</div>
		{/if}

		<h3><SlidersHorizontal size={20} aria-hidden="true" /> {m.monitor_effects()}</h3>
		{#each wired as mic (mic.id)}
			{@const fx = fxFor(settings, mic.id)}
			{@const level = status?.mics.find((item) => item.id === mic.id)?.levelDb ?? null}
			<div class="mic">
				<div class="mic-head">
					<Mic size={18} aria-hidden="true" />
					<strong>{micTitle(mic)}</strong>
					{#if mic.singer}<span dir="auto">{m.monitor_singer({ singer: mic.singer })}</span>{/if}
					{#if level !== null && level > -50}<span class="hearing">{m.mic_status_hearing()}</span>{/if}
				</div>
				<label class="slider">
					<span>{m.monitor_volume()}</span>
					<input
						type="range"
						min="0"
						max="100"
						value={micVolume(mic, live.mix, settings)}
						onchange={(event) => setVolume(mic, Number(event.currentTarget.value))}
					/>
					<span class="value">{micVolume(mic, live.mix, settings)}</span>
				</label>
				<div class="choice">
					<span class="label" id="effect-{mic.id}">{m.monitor_effect()}</span>
					<div class="chips" role="group" aria-labelledby="effect-{mic.id}">
						{#each PRESETS as preset (preset)}
							<button
								class="chip"
								class:selected={fx.preset === preset}
								aria-pressed={fx.preset === preset}
								onclick={() => setFx(mic.id, presetChange(preset))}>{PRESET_LABELS[preset]()}</button
							>
						{/each}
					</div>
				</div>
				<button
					class="more"
					aria-expanded={!!open[mic.id]}
					onclick={() => (open = { ...open, [mic.id]: !open[mic.id] })}
				>
					{m.monitor_fine_tune()} <ChevronDown size={18} aria-hidden="true" />
				</button>
				{#if open[mic.id]}
					<div class="fine">
						<label class="slider">
							<span>{m.monitor_reverb()}</span>
							<input
								type="range"
								min="0"
								max="100"
								value={fx.reverb}
								onchange={(event) => fineTune(mic.id, { reverb: Number(event.currentTarget.value) })}
							/>
							<span class="value">{fx.reverb}</span>
						</label>
						<label class="slider">
							<span>{m.monitor_echo()}</span>
							<input
								type="range"
								min="0"
								max="100"
								value={fx.echo}
								onchange={(event) => fineTune(mic.id, { echo: Number(event.currentTarget.value) })}
							/>
							<span class="value">{fx.echo}</span>
						</label>
						<div class="choice">
							<span class="label" id="speed-{mic.id}">{m.monitor_echo_speed()}</span>
							<div class="chips" role="group" aria-labelledby="speed-{mic.id}">
								{#each ECHO_SPEEDS as speed (speed)}
									<button
										class="chip"
										class:selected={fx.echoSpeed === speed}
										aria-pressed={fx.echoSpeed === speed}
										onclick={() => fineTune(mic.id, { echoSpeed: speed })}>{SPEED_LABELS[speed]()}</button
									>
								{/each}
							</div>
						</div>
						<div class="choice">
							<span class="label" id="comp-{mic.id}">{m.monitor_evening_out()}</span>
							<div class="chips" role="group" aria-labelledby="comp-{mic.id}">
								{#each COMPRESSION as level (level)}
									<button
										class="chip"
										class:selected={fx.compressor === level}
										aria-pressed={fx.compressor === level}
										onclick={() => setFx(mic.id, { compressor: level })}>{COMPRESSION_LABELS[level]()}</button
									>
								{/each}
							</div>
						</div>
						<div class="row">
							<div class="text">
								<strong id="rumble-{mic.id}">{m.monitor_cut_rumble()}</strong>
								<span class="note">{m.monitor_cut_rumble_note()}</span>
							</div>
							<button
								class="switch"
								role="switch"
								aria-checked={fx.lowCut}
								aria-labelledby="rumble-{mic.id}"
								onclick={() => setFx(mic.id, { lowCut: !fx.lowCut })}
							>
								<span></span>
							</button>
						</div>
						<div class="row">
							<div class="text">
								<strong id="presence-{mic.id}">{m.monitor_clearer()}</strong>
								<span class="note">{m.monitor_clearer_note()}</span>
							</div>
							<button
								class="switch"
								role="switch"
								aria-checked={fx.presence}
								aria-labelledby="presence-{mic.id}"
								onclick={() => setFx(mic.id, { presence: !fx.presence })}
							>
								<span></span>
							</button>
						</div>
						{#if wired.length > 1}
							<button class="button" onclick={() => copyToAll(mic.id)}>
								<Copy size={18} aria-hidden="true" /> {m.monitor_copy_all()}
							</button>
						{/if}
					</div>
				{/if}
			</div>
		{:else}
			<p class="note">{m.monitor_no_wired()}</p>
		{/each}
		{#each phones as mic (mic.id)}
			<div class="mic phone">
				<div class="mic-head">
					<Smartphone size={18} aria-hidden="true" />
					<strong>{micTitle(mic)}</strong>
					{#if mic.singer}<span dir="auto">{m.monitor_singer({ singer: mic.singer })}</span>{/if}
				</div>
				<p class="note">{m.monitor_phone_note()}</p>
			</div>
		{/each}
	{/if}
</div>

<style>
	.mics {
		display: flex;
		flex-direction: column;
		gap: 0.9rem;
		padding-block-start: 0.9rem;
		border-block-start: 1px solid var(--border);
	}
	h3 {
		display: flex;
		align-items: center;
		gap: 0.45rem;
		margin: 0.3rem 0 0;
		font-size: 1rem;
	}
	.row {
		display: flex;
		align-items: center;
		gap: 0.75rem;
	}
	.text {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
	}
	.note {
		margin: 0;
		color: var(--muted);
		font-size: 0.9rem;
	}
	.warn {
		color: var(--gold);
	}
	.switch {
		flex: none;
		position: relative;
		width: 56px;
		height: 32px;
		min-height: var(--tap);
		border: none;
		background: transparent;
		padding: 0;
	}
	.switch::before {
		content: '';
		position: absolute;
		inset: 6px 0;
		border-radius: 16px;
		background: var(--surface-3);
		border: 1px solid var(--border-strong);
	}
	.switch span {
		position: absolute;
		top: 50%;
		inset-inline-start: 4px;
		width: 24px;
		height: 24px;
		margin-top: -12px;
		border-radius: 50%;
		background: var(--faint);
		transition: inset-inline-start 0.15s;
	}
	.switch[aria-checked='true']::before {
		background: var(--accent);
		border-color: var(--accent);
	}
	.switch[aria-checked='true'] span {
		inset-inline-start: 28px;
		background: var(--accent-ink);
	}
	.button {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 0.4rem;
		min-height: var(--tap);
		padding: 0 1rem;
		border-radius: var(--radius);
		border: 1px solid var(--border-strong);
		background: var(--surface-2);
	}
	.button.primary {
		background: var(--accent);
		border-color: var(--accent);
		color: var(--accent-ink);
		font-weight: 700;
	}
	.tip,
	.banner {
		display: flex;
		gap: 0.6rem;
		padding: 0.75rem 0.9rem;
		border-radius: var(--radius);
		background: var(--surface-2);
		border: 1px solid var(--border-strong);
	}
	.tip {
		flex-direction: column;
	}
	.tip ul {
		margin: 0;
		padding-inline-start: 1.2rem;
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
	}
	.actions {
		display: flex;
		justify-content: flex-end;
		gap: 0.5rem;
	}
	.banner {
		align-items: center;
		border-color: var(--gold);
	}
	.banner :global(svg) {
		color: var(--gold);
		flex: none;
	}
	.choice {
		display: flex;
		flex-direction: column;
		gap: 0.45rem;
	}
	.label {
		font-weight: 700;
		color: var(--text-soft);
		font-size: 0.9rem;
	}
	select {
		min-height: var(--tap);
		border-radius: var(--radius);
		border: 1px solid var(--border-strong);
		background: var(--surface-2);
		color: inherit;
		padding: 0 0.6rem;
	}
	.mic {
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
		padding: 0.75rem 0.9rem;
		border-radius: var(--radius);
		border: 1px solid var(--border);
		background: var(--surface-2);
	}
	.mic-head {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		flex-wrap: wrap;
	}
	.hearing {
		margin-inline-start: auto;
		font-size: 0.8rem;
		color: #7bffb0;
	}
	.slider {
		display: grid;
		grid-template-columns: 5.5rem 1fr 2.5rem;
		align-items: center;
		gap: 0.6rem;
		min-height: var(--tap);
	}
	.slider input {
		width: 100%;
		accent-color: var(--accent);
	}
	.value {
		text-align: end;
		font-variant-numeric: tabular-nums;
		color: var(--text-soft);
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
	}
	.chip {
		min-height: var(--tap);
		padding: 0 0.9rem;
		border-radius: 999px;
		border: 1px solid var(--border);
		background: var(--surface-3);
	}
	.chip.selected {
		border: 2px solid var(--accent);
		background: var(--accent-soft);
	}
	.more {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		align-self: flex-start;
		min-height: var(--tap);
		padding: 0;
		border: none;
		background: transparent;
		color: var(--text-soft);
		font-weight: 700;
	}
	.more[aria-expanded='true'] :global(svg) {
		transform: rotate(180deg);
	}
	.fine {
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
	}
</style>
