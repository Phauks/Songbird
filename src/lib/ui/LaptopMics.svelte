<script lang="ts">
	// "Mics on this laptop", from the approved WhoSings board (pitch and scoring mockups, 2026-12-03).
	// The host turns the laptop's mics on here; each one then shows its level, sends its pitch to
	// the room for scoring, and can run the beep delay check.
	import { onDestroy } from 'svelte';
	import { checkDelay, MicInput, streamPitch } from '#lib/client/mic-input.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import type { Mic } from '#lib/core/queue.ts';
	import { scoringOn } from '#lib/core/live-score.ts';
	import { delayText } from '#lib/ui/mics.ts';

	let { room, mics }: { room: RoomConnection; mics: readonly Mic[] } = $props();

	const BARS = 20;
	const available = MicInput.available();
	let listening = $state(false);
	let starting = $state(false);
	let error = $state<string | null>(null);
	let inputs = $state<MediaDeviceInfo[]>([]);
	/** The audio input chosen for each mic, remembered on this computer. */
	let chosen = $state<Record<string, string>>({});
	let levels = $state<Record<string, number[]>>({});
	let checking = $state<string | null>(null);
	let heard = $state<Record<string, string>>({});
	const running = new Map<string, { input: MicInput; stop: () => void }>();

	const wired = $derived(mics.filter((mic) => mic.kind === 'wired'));

	function remembered(micId: string): string {
		try {
			return localStorage.getItem(`songbird:input:${micId}`) ?? '';
		} catch {
			return '';
		}
	}

	function remember(micId: string, inputId: string) {
		chosen = { ...chosen, [micId]: inputId };
		try {
			localStorage.setItem(`songbird:input:${micId}`, inputId);
		} catch {
			// Storage blocked: the choice lasts for this visit.
		}
		if (listening) void restart(micId);
	}

	async function open(mic: Mic) {
		const input = new MicInput({
			micId: mic.id,
			inputId: chosen[mic.id] || undefined,
			channel: mic.channel,
			onLevel: (level) => (levels = { ...levels, [mic.id]: [...(levels[mic.id] ?? []).slice(-(BARS - 1)), level] })
		});
		input.pitchOn = pitchOn;
		const stop = await streamPitch(input, room);
		running.set(mic.id, { input, stop });
	}

	/** Pitch is only worked out while the room scores singing (Admin, Pitch and scoring). */
	const pitchOn = $derived(!!room.state && scoringOn(room.state.scoring));
	$effect(() => {
		for (const item of running.values()) item.input.pitchOn = pitchOn;
	});

	function close(micId: string) {
		const item = running.get(micId);
		if (!item) return;
		item.stop();
		item.input.stop();
		running.delete(micId);
		levels = { ...levels, [micId]: [] };
	}

	async function restart(micId: string) {
		const mic = wired.find((item) => item.id === micId);
		close(micId);
		if (mic) await open(mic).catch(() => (error = `${mic.label} could not be opened.`));
	}

	async function start() {
		starting = true;
		error = null;
		for (const mic of wired) chosen[mic.id] ??= remembered(mic.id);
		try {
			for (const mic of wired) await open(mic);
			listening = true;
			room.syncClock();
			// Input names are only shown once the browser has mic permission.
			inputs = await MicInput.inputs();
		} catch (cause) {
			for (const micId of [...running.keys()]) close(micId);
			error =
				cause instanceof DOMException && cause.name === 'NotAllowedError'
					? 'Songbird needs the mics to score singers. Allow them and try again.'
					: 'The mics could not be opened. Check they are plugged in.';
		} finally {
			starting = false;
		}
	}

	function stopAll() {
		for (const micId of [...running.keys()]) close(micId);
		listening = false;
	}

	async function runCheck(mic: Mic) {
		const item = running.get(mic.id);
		if (!item) return;
		checking = mic.id;
		heard = { ...heard, [mic.id]: 'Listening for the beeps…' };
		const count = await checkDelay(item.input, room);
		heard = { ...heard, [mic.id]: count ? `Heard ${count} beeps` : 'No beeps heard. Turn the TV up and try again.' };
		checking = null;
	}

	onDestroy(stopAll);
</script>

<section class="card laptop" aria-labelledby="laptop-title">
	<div class="head">
		<h2 id="laptop-title">Mics on this laptop</h2>
		{#if available}
			{#if listening}
				<button class="btn ghost" onclick={stopAll}>Stop listening</button>
			{:else}
				<button class="btn primary" onclick={start} disabled={starting}>{starting ? 'Opening the mics…' : 'Listen to the mics'}</button>
			{/if}
		{/if}
	</div>
	{#if !available}
		<p class="note">This window cannot use mics. Open the host screen from the Songbird app on this computer.</p>
	{/if}
	{#if error}<p class="error" role="alert">{error}</p>{/if}
	<div class="micgrid">
		{#each wired as mic (mic.id)}
			{@const bars = levels[mic.id] ?? []}
			<div class="miccard">
				<div class="micname">
					<strong>{mic.label}</strong>
					{#if inputs.length}
						<label class="visually-hidden" for="input-{mic.id}">Input for {mic.label}</label>
						<select id="input-{mic.id}" value={chosen[mic.id] ?? ''} onchange={(event) => remember(mic.id, event.currentTarget.value)}>
							<option value="">Default input</option>
							{#each inputs as device (device.deviceId)}<option value={device.deviceId}>{device.label || 'Audio input'}</option>{/each}
						</select>
					{/if}
					<span>Input {(mic.channel ?? 0) + 1}</span>
				</div>
				<div class="meter" role="img" aria-label={listening ? `${mic.label} level` : 'Level meter, shown while listening'}>
					{#each { length: BARS } as _, bar (bar)}
						{@const level = bars[bars.length - BARS + bar] ?? 0}
						<span style:height="{Math.max(12, Math.round(level * 100))}%" class:on={level > 0.05}></span>
					{/each}
				</div>
				<div class="micfoot">
					<span role="status">{heard[mic.id] ?? delayText(mic)}</span>
					<button class="btn ghost" disabled={!listening || checking !== null} onclick={() => runCheck(mic)}>
						{checking === mic.id ? 'Checking…' : 'Check delay'}
					</button>
				</div>
			</div>
		{/each}
	</div>
	<p class="note">Phones can join as mics too, from the guest page. Each mic only listens for pitch; nothing is recorded or sent anywhere.</p>
</section>

<style>
	.laptop {
		display: flex;
		flex-direction: column;
		gap: 0.8rem;
	}
	.head {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: center;
		gap: 0.5rem;
	}
	h2 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 1.3rem;
	}
	.note {
		margin: 0;
		color: var(--muted);
		font-size: 0.9rem;
	}
	.error {
		margin: 0;
		color: var(--danger);
	}
	.micgrid {
		display: flex;
		flex-wrap: wrap;
		gap: 0.75rem;
	}
	.miccard {
		flex: 1 1 18rem;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
		padding: 0.85rem;
		border-radius: 1rem;
		background: var(--surface-3);
	}
	.micname,
	.micfoot {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: center;
		gap: 0.5rem;
	}
	.micname span,
	.micfoot span {
		color: var(--muted);
		font-size: 0.9rem;
	}
	.micname select {
		flex: 1 1 8rem;
		min-width: 0;
		min-height: var(--tap);
		border-radius: 0.6rem;
		border: 1px solid var(--border);
		background: var(--bg);
		color: var(--text);
	}
	.meter {
		display: flex;
		align-items: flex-end;
		gap: 3px;
		height: 20px;
	}
	.meter span {
		flex: 1;
		border-radius: 2px;
		background: var(--border-strong);
	}
	.meter span.on {
		background: #7bffb0;
	}
</style>
