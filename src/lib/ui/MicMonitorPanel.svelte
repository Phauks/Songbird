<script lang="ts">
	// Mics through the speakers, inside the admin's Sound card. From the approved Sound controls
	// mockups (2026-12-03, https://claude.ai/artifact/SHYVtxKNYqwqQyFww1HLx8): the switch with its
	// first-time tip, where mics come out, the howl guard, the delay test and the warnings. Each wired
	// mic's level and effects are in the Mix card (approved mixer mockup, 2026-12-04). Phone mics
	// are scored only. Every step can be switched off (Trevor, 2026-12-03).
	import { onDestroy } from 'svelte';
	import SwitchRow from '#lib/ui/kit/SwitchRow.svelte';
	import Smartphone from '@lucide/svelte/icons/smartphone';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import type { RoomState, Mic as RoomMic } from '#lib/core/room/queue.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import type { MicMonitor } from '#lib/core/ports.ts';
	import { monitorPlan, newHowls, type MicMonitorChange, type MonitorStatus } from '#lib/core/sound/mic-fx.ts';
	import { micName as wordMic, micTitle } from '#lib/ui/mics.ts';
	import { pickMicMonitor } from '#lib/client/mic-monitor.ts';
	import { monitorDelayText, slowText } from '#lib/client/words.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live }: { room: RoomConnection | null; live: RoomState } = $props();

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
	const phones = $derived(live.mics.filter((mic) => mic.kind === 'phone'));

	let tipOpen = $state(false);
	let outputs = $state<string[]>([]);
	let labels = $state<Record<string, string>>({});
	let status = $state<MonitorStatus | null>(null);
	let howling = $state<string[]>([]);
	let testing = $state(false);
	let measured = $state<number | null>(null);
	let problem = $state<string | null>(null);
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
	<SwitchRow title={m.monitor_title()} note={m.monitor_note()} checked={settings.on} onclick={toggle} />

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

			<SwitchRow title={m.monitor_howl_guard()} note={m.monitor_howl_guard_note()} checked={settings.howlGuard} onclick={() => change({ howlGuard: !settings.howlGuard })} />

			<div class="row">
				<span class="text">{monitorDelayText(delay)}</span>
				<button class="button" disabled={testing} onclick={testDelay}>{testing ? m.monitor_testing() : m.monitor_test_delay()}</button>
			</div>
		{/if}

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
		font-size: var(--text-note);
	}
	.warn {
		color: var(--gold);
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
	.mic-head {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		flex-wrap: wrap;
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
</style>
