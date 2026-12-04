<script lang="ts">
	// "Ready to host?", from the mockup Trevor approved (2026-12-04,
	// https://claude.ai/artifact/Cnc3HW81NJ4zMgAhaxXDTp): sound from this device, a microphone, the
	// connection to the room and the rented GPU account. Opened from Help; covers it and closes
	// with Back or Escape. Rules in src/lib/core/checks/ready.ts.
	import { onDestroy, onMount } from 'svelte';
	import Field from '#lib/ui/kit/Field.svelte';
	import { READY_PARTS, readyCount, connectionResult, type ConnectionResult, type GpuResult, type ReadyPart, type ReadyState } from '#lib/core/checks/ready.ts';
	import { checkRentedGpu, MicListener, playTestSound, roomRoundTrips, type MicProblem } from '#lib/client/ready-check.svelte.ts';
	import { formatDollars } from '#lib/client/language.svelte.ts';
	import { ChevronLeft, CircleCheck, CircleDashed, CircleX, Cloud, LoaderCircle, Mic, Play, RefreshCw, Volume2, Wifi } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { hostKey, onclose, onopengpu }: { hostKey: string; onclose: () => void; onopengpu: () => void } = $props();

	let sound = $state<'waiting' | 'playing' | 'ready' | 'problem' | 'failed'>('waiting');
	let playing: { stop: () => void } | null = null;
	let mic = $state<'waiting' | 'checking' | 'listening' | 'ready' | 'problem' | MicProblem>('waiting');
	const listener = new MicListener();
	let connection = $state<ConnectionResult | null>(null);
	let gpu = $state<(GpuResult & { provider: string }) | null>(null);

	const states = $derived<Record<ReadyPart, ReadyState>>({
		sound: sound === 'ready' ? 'ready' : sound === 'problem' || sound === 'failed' ? 'problem' : 'waiting',
		mic: mic === 'ready' ? 'ready' : mic === 'none' ? 'not-set-up' : mic === 'problem' || mic === 'denied' || mic === 'failed' ? 'problem' : mic === 'checking' ? 'checking' : 'waiting',
		connection: connection ? connection.state : 'checking',
		gpu: gpu ? gpu.state : 'checking'
	});
	const checking = $derived(!connection || !gpu);

	const ICONS = { sound: Volume2, mic: Mic, connection: Wifi, gpu: Cloud } as const;
	const NAMES = { sound: m.ready_sound, mic: m.ready_mic, connection: m.ready_connection, gpu: m.ready_gpu } as const;
	const STATE_WORDS: Record<ReadyState, () => string> = {
		ready: m.ready_state_ready,
		waiting: m.ready_state_waiting,
		checking: m.ready_state_checking,
		problem: m.ready_state_problem,
		'not-set-up': m.ready_state_not_set_up
	};

	function pill(part: ReadyPart): string {
		if (part === 'sound' && sound === 'playing') return m.ready_state_playing();
		if (part === 'mic' && mic === 'listening') return m.ready_state_listening();
		return STATE_WORDS[states[part]]();
	}

	async function checkAgain() {
		connection = null;
		gpu = null;
		await Promise.all([
			roomRoundTrips(hostKey).then((tries) => (connection = connectionResult(tries))),
			checkRentedGpu(hostKey).then((result) => (gpu = result))
		]);
	}

	async function play() {
		playing?.stop();
		try {
			playing = await playTestSound();
			sound = 'playing';
		} catch {
			sound = 'failed';
		}
	}

	function heard(yes: boolean) {
		playing?.stop();
		playing = null;
		sound = yes ? 'ready' : 'problem';
	}

	async function listen(deviceId?: string) {
		mic = 'checking';
		mic = (await listener.start(deviceId)) ?? 'listening';
	}

	function moved(yes: boolean) {
		listener.stop();
		mic = yes ? 'ready' : 'problem';
	}

	const credit = (value: number | undefined) => (value === undefined ? '' : formatDollars(value));

	function gpuText(result: GpuResult & { provider: string }): string {
		const words = { provider: result.provider, credit: credit(result.credit) };
		switch (result.reason) {
			case 'ready':
				return result.credit === undefined ? m.ready_gpu_ready(words) : m.ready_gpu_ready_credit(words);
			case 'not-signed-in':
				return m.ready_gpu_not_signed_in(words);
			case 'key-refused':
				return m.ready_gpu_key_refused(words);
			case 'no-machines':
				return m.ready_gpu_no_machines();
			case 'no-answer':
				return m.ready_gpu_no_answer();
			case 'low-credit':
				return m.ready_gpu_low_credit(words);
		}
	}

	onMount(() => void checkAgain());
	onDestroy(() => {
		playing?.stop();
		listener.stop();
	});
</script>

<svelte:window onkeydown={(event) => event.key === 'Escape' && onclose()} />

<div class="ready-check" role="dialog" aria-modal="true" aria-labelledby="ready-title">
	<div class="wrap">
		<header>
			<button class="btn ghost icon" aria-label={m.ready_back()} onclick={onclose}><ChevronLeft size={20} aria-hidden="true" /></button>
			<h1 id="ready-title">{m.ready_title()}</h1>
		</header>
		<p class="sub">{m.ready_sub()}</p>
		<div class="summary">
			<strong role="status">{m.ready_count({ count: readyCount(states), total: READY_PARTS.length })}</strong>
			<button class="btn" disabled={checking} onclick={() => void checkAgain()}><RefreshCw size={18} aria-hidden="true" />{m.ready_again()}</button>
		</div>

		<ul class="parts">
			{#each READY_PARTS as part (part)}
				{@const Icon = ICONS[part]}
				<li class="part {states[part]}">
					<div class="head">
						<span class="mark" aria-hidden="true">
							{#if states[part] === 'ready'}<CircleCheck size={22} />
							{:else if states[part] === 'checking'}<LoaderCircle size={22} class="spin" />
							{:else if states[part] === 'problem'}<CircleX size={22} />
							{:else}<CircleDashed size={22} />{/if}
						</span>
						<Icon size={20} aria-hidden="true" />
						<h2>{NAMES[part]()}</h2>
						<span class="pill">{pill(part)}</span>
					</div>

					{#if part === 'sound'}
						{#if sound === 'waiting'}
							<p>{m.ready_sound_start()}</p>
							<div class="actions"><button class="btn primary" onclick={() => void play()}><Play size={18} aria-hidden="true" />{m.ready_sound_play()}</button></div>
						{:else if sound === 'playing'}
							<p>{m.ready_sound_playing()}</p>
							<div class="actions">
								<button class="btn primary" onclick={() => heard(true)}>{m.ready_sound_heard()}</button>
								<button class="btn" onclick={() => heard(false)}>{m.ready_sound_silent()}</button>
							</div>
						{:else}
							<p>{sound === 'ready' ? m.ready_sound_ready() : sound === 'failed' ? m.ready_sound_failed() : m.ready_sound_problem()}</p>
							<div class="actions"><button class="btn ghost" onclick={() => void play()}><Play size={18} aria-hidden="true" />{m.ready_sound_again()}</button></div>
						{/if}
					{:else if part === 'mic'}
						{#if mic === 'waiting' || mic === 'checking'}
							<p>{m.ready_mic_start()}</p>
							<div class="actions"><button class="btn primary" disabled={mic === 'checking'} onclick={() => void listen()}><Mic size={18} aria-hidden="true" />{m.ready_mic_allow()}</button></div>
						{:else if mic === 'listening'}
							<Field label={m.ready_mic_input()}>
								<select value={listener.input?.id ?? ''} onchange={(event) => void listen(event.currentTarget.value || undefined)}>
									{#each listener.inputs as input (input.id)}<option value={input.id}>{input.label || m.ready_mic_input_default()}</option>{/each}
								</select>
							</Field>
							<div class="level-row">
								<span class="level-label">{m.ready_mic_level()}</span>
								<div class="level" role="meter" aria-label={m.ready_mic_level()} aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.round(listener.level * 100)}>
									<span style:width={`${Math.round(listener.level * 100)}%`}></span>
								</div>
							</div>
							<p>{m.ready_mic_listening()}</p>
							<div class="actions">
								<button class="btn primary" onclick={() => moved(true)}>{m.ready_mic_moves()}</button>
								<button class="btn" onclick={() => moved(false)}>{m.ready_mic_still()}</button>
							</div>
						{:else if mic === 'ready'}
							<p>{m.ready_mic_ready({ name: listener.input?.label || m.ready_mic_input_default() })}</p>
							<div class="actions"><button class="btn ghost" onclick={() => void listen(listener.input?.id || undefined)}>{m.ready_mic_try()}</button></div>
						{:else}
							<p>{mic === 'denied' ? m.ready_mic_denied() : mic === 'none' ? m.ready_mic_none() : m.ready_mic_problem()}</p>
							<div class="actions"><button class="btn" onclick={() => void listen()}>{m.ready_mic_try()}</button></div>
						{/if}
					{:else if part === 'connection'}
						{#if connection?.state === 'ready'}
							<p>{connection.slow ? m.ready_connection_slow({ ms: connection.ms }) : m.ready_connection_ready({ ms: connection.ms })}</p>
						{:else if connection}
							<p>{m.ready_connection_problem()}</p>
						{/if}
					{:else if gpu}
						<p>{gpuText(gpu)}</p>
						{#if gpu.reason !== 'ready' && gpu.reason !== 'no-answer'}
							<div class="actions"><button class="btn primary" onclick={onopengpu}>{m.ready_gpu_open()}</button></div>
						{/if}
					{/if}
				</li>
			{/each}
		</ul>
	</div>
</div>

<style>
	.ready-check {
		position: fixed;
		inset: 0;
		z-index: 60;
		overflow-y: auto;
		background: var(--bg);
		padding: 1.5rem;
	}
	.wrap {
		max-width: 760px;
		margin: 0 auto;
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}
	header {
		display: flex;
		align-items: center;
		gap: 0.75rem;
	}
	h1 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 1.6rem;
	}
	.sub {
		margin: 0;
		color: var(--muted);
	}
	.summary {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		flex-wrap: wrap;
	}
	.summary .btn,
	.actions .btn {
		min-height: var(--tap);
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
	}
	.parts {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}
	.part {
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
		padding: 1rem;
		border-radius: var(--radius-card);
		background: var(--surface);
		border: 1px solid var(--border);
	}
	.part.problem {
		border-color: var(--bad-border);
	}
	.head {
		display: flex;
		align-items: center;
		gap: 0.6rem;
	}
	.mark {
		display: inline-flex;
		color: var(--faint);
	}
	.part.ready .mark {
		color: var(--good);
	}
	.part.problem .mark {
		color: var(--danger);
	}
	h2 {
		margin: 0;
		font-size: 1.05rem;
		flex: 1;
	}
	.pill {
		padding: 2px 10px;
		border-radius: var(--radius-pill);
		background: var(--surface-3);
		color: var(--muted);
		font-size: var(--text-small);
		font-weight: 700;
		white-space: nowrap;
	}
	.part.ready .pill {
		background: var(--good-bg);
		color: var(--good-text);
	}
	.part.problem .pill {
		background: var(--bad-bg);
		color: var(--bad-text);
	}
	p {
		margin: 0;
		color: var(--text-soft);
		line-height: 1.4;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.level-row {
		display: flex;
		align-items: center;
		gap: 0.75rem;
	}
	.level-label {
		color: var(--muted);
		font-size: var(--text-note);
		white-space: nowrap;
	}
	.level {
		flex: 1;
		height: 14px;
		border-radius: var(--radius-pill);
		background: var(--surface-3);
		overflow: hidden;
	}
	.level span {
		display: block;
		height: 100%;
		background: linear-gradient(90deg, var(--good), var(--gold), var(--accent));
	}
	.mark :global(.spin) {
		animation: spin 1s linear infinite;
	}
	@media (prefers-reduced-motion: reduce) {
		.mark :global(.spin) {
			animation: none;
		}
	}
	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
	@media (max-width: 600px) {
		.ready-check {
			padding: 1rem;
		}
	}
</style>
